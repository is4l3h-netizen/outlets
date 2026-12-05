/** Per-store WhatsApp, Taqnyat and Google Maps keys: save, verify, hide, resolve, use. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { eq } from "drizzle-orm";
import { withStore } from "@/db/client";
import { otpChallenge, storeIntegration } from "@/db/schema";
import {
  listIntegrations,
  mapsKey,
  removeIntegration,
  saveIntegration,
  setIntegrationFetcher,
  taqnyatCreds,
  whatsappCreds,
} from "@/modules/integrations";
import { geoConfigForStore } from "@/modules/geo";
import { devChannels, sendOtp, setOtpChannels, type OtpChannels } from "@/modules/otp";
import { GET as waVerify, POST as waStatus } from "@/app/api/webhooks/whatsapp/[storeId]/route";
import { makeMember, makeStore } from "./helpers";

let calls: string[] = [];
let reply: (url: string) => Response | Promise<Response> = () => Response.json({});
beforeEach(() => {
  calls = [];
  reply = () => Response.json({ status: "OK" });
  setIntegrationFetcher(async (url) => {
    calls.push(url);
    return reply(url);
  });
});
afterEach(() => {
  setIntegrationFetcher();
  setOtpChannels(devChannels);
});

const WA = { phoneNumberId: "1234567890", token: "EAAGtoken-abcdWXYZ", appSecret: "app-secret-1234" };

describe("store integrations", () => {
  it("saves sealed keys, shows only hints, and keeps saved secrets when fields are blank", async () => {
    const { actor, store } = await makeStore();
    await saveIntegration(actor, "whatsapp", WA);
    const [row] = await withStore(store.id, (tx) => tx.select().from(storeIntegration).where(eq(storeIntegration.storeId, store.id)));
    expect(row!.secretEnc).not.toContain("EAAG");
    expect(row!.config.verifyToken).toMatch(/^[\w-]{20,}$/);
    expect(calls[0]).toContain("graph.facebook.com/v25.0/1234567890");

    const list = await listIntegrations(store.id);
    const wa = list.find((x) => x.kind === "whatsapp")!;
    expect(wa).toMatchObject({ source: "store", keyHint: "WXYZ", hasAppSecret: true, config: { phoneNumberId: "1234567890", template: "verification_code", lang: "ar" } });
    expect(JSON.stringify(list)).not.toContain("EAAG");
    expect(list.find((x) => x.kind === "taqnyat")!.source).toBe("none");

    // Change only the template: token and app secret stay, verify token stays.
    await saveIntegration(actor, "whatsapp", { phoneNumberId: WA.phoneNumberId, token: "", appSecret: "", template: "otp_ar" });
    const c = await whatsappCreds(store.id);
    expect(c).toMatchObject({ token: WA.token, appSecret: WA.appSecret, template: "otp_ar", verifyToken: row!.config.verifyToken });
  });

  it("requires a key the first time and validates fields", async () => {
    const { actor } = await makeStore();
    await expect(saveIntegration(actor, "google_maps", { apiKey: "" })).rejects.toMatchObject({ code: "key_required" });
    await expect(saveIntegration(actor, "taqnyat", { token: "tq-12345678", sender: "اسم عربي" })).rejects.toThrow();
    await expect(saveIntegration(actor, "whatsapp", { ...WA, phoneNumberId: "abc" })).rejects.toThrow();
  });

  it("blocks keys the provider rejects, but saves when the provider is unreachable", async () => {
    const { actor, store } = await makeStore();
    reply = () => Response.json({ status: "REQUEST_DENIED" });
    await expect(saveIntegration(actor, "google_maps", { apiKey: "AIza-bad-key-123" })).rejects.toMatchObject({ code: "key_rejected" });
    reply = () => new Response(null, { status: 401 });
    await expect(saveIntegration(actor, "taqnyat", { token: "tq-bad-12345", sender: "MyStore" })).rejects.toMatchObject({ code: "key_rejected" });
    reply = () => {
      throw new Error("network down");
    };
    await saveIntegration(actor, "taqnyat", { token: "tq-good-12345", sender: "MyStore" });
    expect(await taqnyatCreds(store.id)).toEqual({ token: "tq-good-12345", sender: "MyStore" });
  });

  it("only the owner manages keys, and stores never see each other's", async () => {
    const a = await makeStore();
    const b = await makeStore();
    const { actor: manager } = await makeMember(a.store.id, "manager");
    await expect(saveIntegration(manager, "google_maps", { apiKey: "AIza-12345678" })).rejects.toMatchObject({ code: "forbidden" });
    await saveIntegration(a.actor, "google_maps", { apiKey: "AIza-store-a-key" });
    expect(await mapsKey(a.store.id)).toBe("AIza-store-a-key");
    expect(await mapsKey(b.store.id)).toBeUndefined();
    expect((await geoConfigForStore(a.store.id)).googleKey).toBe("AIza-store-a-key");
    await removeIntegration(a.actor, "google_maps");
    expect(await mapsKey(a.store.id)).toBeUndefined();
  });

  it("sends customer codes with the store's own WhatsApp and SMS accounts", async () => {
    const { actor, store } = await makeStore();
    await saveIntegration(actor, "whatsapp", WA);
    await saveIntegration(actor, "taqnyat", { token: "tq-store-12345", sender: "MyStore" });
    const used: unknown[] = [];
    const fake: OtpChannels = {
      async whatsapp(_to, _code, creds) {
        used.push(creds);
        throw new Error("meta down");
      },
      async sms(_to, _text, creds) {
        used.push(creds);
      },
    };
    setOtpChannels(fake);
    const r = await sendOtp(store.id, "0551112233");
    expect(r.channel).toBe("sms");
    expect(used[0]).toMatchObject({ phoneNumberId: WA.phoneNumberId, token: WA.token });
    expect(used[1]).toEqual({ token: "tq-store-12345", sender: "MyStore" });

    // Another store without keys falls back to the dev outbox (no platform keys in tests).
    const other = await makeStore();
    expect(await whatsappCreds(other.store.id)).toBeNull();
  });

  it("verifies the store's WhatsApp webhook with its own verify token and app secret", async () => {
    const { actor, store } = await makeStore();
    await saveIntegration(actor, "whatsapp", WA);
    const c = await whatsappCreds(store.id);
    const params = { params: Promise.resolve({ storeId: store.id }) };

    const ok = await waVerify(new Request(`http://x/api?hub.mode=subscribe&hub.verify_token=${c!.verifyToken}&hub.challenge=42`), params);
    expect(await ok.text()).toBe("42");
    expect((await waVerify(new Request("http://x/api?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=42"), params)).status).toBe(403);

    setOtpChannels({ whatsapp: async () => ({ messageId: "wamid.store.1" }), sms: async () => {} });
    const r = await sendOtp(store.id, "0551112244");
    const body = JSON.stringify({ entry: [{ changes: [{ value: { statuses: [{ id: "wamid.store.1", status: "delivered" }] } }] }] });
    const sig = (secret: string) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
    expect((await waStatus(new Request("http://x", { method: "POST", body, headers: { "x-hub-signature-256": sig("wrong") } }), params)).status).toBe(401);

    // Another store's webhook cannot mark this store's message.
    const other = await makeStore();
    await saveIntegration(other.actor, "whatsapp", { ...WA, appSecret: "other-secret-99" });
    const otherRes = await waStatus(new Request("http://x", { method: "POST", body, headers: { "x-hub-signature-256": sig("other-secret-99") } }), { params: Promise.resolve({ storeId: other.store.id }) });
    expect(await otherRes.json()).toEqual({ marked: 0 });

    const res = await waStatus(new Request("http://x", { method: "POST", body, headers: { "x-hub-signature-256": sig(WA.appSecret) } }), params);
    expect(await res.json()).toEqual({ marked: 1 });
    const [row] = await withStore(store.id, (tx) => tx.select().from(otpChallenge).where(eq(otpChallenge.id, r.challengeId)));
    expect(row!.deliveredAt).not.toBeNull();
  });
});
