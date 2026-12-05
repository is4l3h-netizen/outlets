/** OTP sign-in: WhatsApp first, SMS fallback, limits, expiry, sessions per store. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { appDb, withStore } from "@/db/client";
import { otpChallenge } from "@/db/schema";
import { createOrder } from "@/modules/checkout";
import {
  customerFromSession,
  customerOrders,
  devChannels,
  endSession,
  markWhatsappStatus,
  OTP_TTL_MS,
  sendOtp,
  setOtpChannels,
  verifyMetaSignature,
  verifyOtp,
  type OtpChannels,
} from "@/modules/otp";
import { handlers } from "@/worker/jobs";
import { checkoutBase, makePhysical, makeStore, uid } from "./helpers";

type Sent = { channel: "whatsapp" | "sms"; to: string; code: string; id?: string };
let sent: Sent[] = [];
let failWhatsapp = false;

const fake: OtpChannels = {
  async whatsapp(to, code) {
    if (failWhatsapp) throw new Error("meta down");
    const id = `wamid.${uid()}`;
    sent.push({ channel: "whatsapp", to, code, id });
    return { messageId: id };
  },
  async sms(to, text) {
    sent.push({ channel: "sms", to, code: text.match(/\d{6}/)![0] });
  },
};

const phone = () => `05${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
const e164 = (p: string) => `+966${p.slice(1)}`;

beforeEach(() => {
  sent = [];
  failWhatsapp = false;
  setOtpChannels(fake);
});
afterEach(() => setOtpChannels(devChannels));

describe("otp sign-in", () => {
  it("sends the code by WhatsApp and schedules the SMS fallback", async () => {
    const { store } = await makeStore();
    const p = phone();
    const r = await sendOtp(store.id, p);
    expect(r.channel).toBe("whatsapp");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ channel: "whatsapp", to: e164(p) });
    expect(sent[0]!.code).toMatch(/^\d{6}$/);
    const jobs = await appDb().execute<{ n: number }>(sql`select count(*)::int n from pgboss.job where name = 'otp-fallback' and data->>'challengeId' = ${r.challengeId}`);
    expect(jobs[0]!.n).toBe(1);
    // the code is never stored in clear
    const [c] = await withStore(store.id, (tx) => tx.select().from(otpChallenge).where(eq(otpChallenge.id, r.challengeId)));
    expect(c!.codeHash).not.toContain(sent[0]!.code);
    expect(c!.codeSealed).not.toContain(sent[0]!.code);
  });

  it("falls back to SMS with the same code when WhatsApp did not deliver", async () => {
    const { store } = await makeStore();
    const p = phone();
    const r = await sendOtp(store.id, p);
    await handlers["otp-fallback"]({ storeId: store.id, challengeId: r.challengeId });
    expect(sent.map((s) => s.channel)).toEqual(["whatsapp", "sms"]);
    expect(sent[1]!.code).toBe(sent[0]!.code);
    // the fallback runs at most once
    await handlers["otp-fallback"]({ storeId: store.id, challengeId: r.challengeId });
    expect(sent).toHaveLength(2);
  });

  it("skips the SMS when WhatsApp reports delivered", async () => {
    const { store } = await makeStore();
    const r = await sendOtp(store.id, phone());
    expect(await markWhatsappStatus(sent[0]!.id!, "sent")).toBe(false);
    expect(await markWhatsappStatus(sent[0]!.id!, "delivered")).toBe(true);
    await handlers["otp-fallback"]({ storeId: store.id, challengeId: r.challengeId });
    expect(sent).toHaveLength(1);
  });

  it("skips the SMS once the code was used", async () => {
    const { store } = await makeStore();
    const p = phone();
    const r = await sendOtp(store.id, p);
    await verifyOtp(store.id, p, sent[0]!.code);
    await handlers["otp-fallback"]({ storeId: store.id, challengeId: r.challengeId });
    expect(sent).toHaveLength(1);
  });

  it("sends SMS immediately when WhatsApp fails", async () => {
    const { store } = await makeStore();
    failWhatsapp = true;
    const p = phone();
    const r = await sendOtp(store.id, p);
    expect(r.channel).toBe("sms");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.channel).toBe("sms");
    const s = await verifyOtp(store.id, p, sent[0]!.code);
    expect(s.token).toBeTruthy();
  });

  it("rejects bad phones and limits sends to 3 per phone per 10 minutes", async () => {
    const { store } = await makeStore();
    await expect(sendOtp(store.id, "0412345678")).rejects.toThrow(/رقم الجوال/);
    const p = phone();
    for (let i = 0; i < 3; i++) await sendOtp(store.id, p);
    await expect(sendOtp(store.id, p)).rejects.toMatchObject({ code: "rate_limited" });
    // the limit is per store
    const other = await makeStore();
    await expect(sendOtp(other.store.id, p)).resolves.toBeTruthy();
    // and expires after the window
    await expect(sendOtp(store.id, p, { now: new Date(Date.now() + 11 * 60_000) })).resolves.toBeTruthy();
  });

  it("limits sends per IP", async () => {
    const { store } = await makeStore();
    const ip = `10.0.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
    for (let i = 0; i < 10; i++) await sendOtp(store.id, phone(), { ip });
    await expect(sendOtp(store.id, phone(), { ip })).rejects.toMatchObject({ code: "rate_limited" });
  });

  it("a new code replaces the previous one", async () => {
    const { store } = await makeStore();
    const p = phone();
    await sendOtp(store.id, p, { code: "111111" });
    await sendOtp(store.id, p, { code: "222222" });
    await expect(verifyOtp(store.id, p, "111111")).rejects.toMatchObject({ code: "otp_wrong" });
    await expect(verifyOtp(store.id, p, "222222")).resolves.toBeTruthy();
  });

  it("expires codes after 5 minutes", async () => {
    const { store } = await makeStore();
    const p = phone();
    await sendOtp(store.id, p, { code: "123456" });
    await expect(verifyOtp(store.id, p, "123456", new Date(Date.now() + OTP_TTL_MS + 1000))).rejects.toMatchObject({ code: "otp_expired" });
  });

  it("locks the code after 5 wrong tries", async () => {
    const { store } = await makeStore();
    const p = phone();
    await sendOtp(store.id, p, { code: "123456" });
    for (let i = 0; i < 4; i++) await expect(verifyOtp(store.id, p, "000000")).rejects.toMatchObject({ code: "otp_wrong" });
    await expect(verifyOtp(store.id, p, "000000")).rejects.toMatchObject({ code: "otp_locked" });
    await expect(verifyOtp(store.id, p, "123456")).rejects.toMatchObject({ code: "otp_locked" });
  });

  it("a code is single use", async () => {
    const { store } = await makeStore();
    const p = phone();
    await sendOtp(store.id, p, { code: "123456" });
    await verifyOtp(store.id, p, "123456");
    await expect(verifyOtp(store.id, p, "123456")).rejects.toMatchObject({ code: "otp_expired" });
  });

  it("opens a session that shows only this customer's orders in this store", async () => {
    const A = await makeStore();
    const B = await makeStore();
    const p = phone();
    const v = (await makePhysical(A.actor, 5)).variants[0]!;
    const mine = await createOrder(A.store.id, { ...checkoutBase, phone: p, cart: [{ variantId: v.id, quantity: 1 }] }, `k-${uid()}`);
    await createOrder(A.store.id, { ...checkoutBase, phone: phone(), cart: [{ variantId: v.id, quantity: 1 }] }, `k-${uid()}`);

    await sendOtp(A.store.id, p, { code: "654321" });
    const { token } = await verifyOtp(A.store.id, p, "654321");
    const me = await customerFromSession(A.store.id, token);
    expect(me?.phone).toBe(e164(p));
    const orders = await customerOrders(A.store.id, me!.id);
    expect(orders.map((o) => o.id)).toEqual([mine.orderId]);
    expect(orders[0]!.accessToken).toBeTruthy();

    // the token means nothing in another store
    expect(await customerFromSession(B.store.id, token)).toBeNull();
    // and stops working after logout
    await endSession(A.store.id, token);
    expect(await customerFromSession(A.store.id, token)).toBeNull();
  });

  it("verifies Meta webhook signatures", () => {
    const body = JSON.stringify({ entry: [] });
    const good = "sha256=" + createHmac("sha256", "app_secret").update(body).digest("hex");
    expect(verifyMetaSignature(body, good, "app_secret")).toBe(true);
    expect(verifyMetaSignature(body + " ", good, "app_secret")).toBe(false);
    expect(verifyMetaSignature(body, null, "app_secret")).toBe(false);
    expect(verifyMetaSignature(body, "sha256=00", "app_secret")).toBe(false);
  });
});
