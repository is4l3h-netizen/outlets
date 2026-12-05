/** Task 9 acceptance: delivery once despite duplicates, 15-minute links, 5 downloads, log, revoke on refund. */
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { readdir } from "node:fs/promises";
import { withStore } from "@/db/client";
import { downloadLog, order, outboundMessage } from "@/db/schema";
import { createOrder } from "@/modules/checkout";
import { deliverDigital, download, listEntitlements, signDownload, DOWNLOAD_LINK_TTL_MS, readOrderAccessToken, orderAccessToken } from "@/modules/fulfillment";
import { deliverMessage } from "@/modules/messaging";
import { handleWebhook, refundOrder, sandbox, startPayment } from "@/modules/payments";
import { checkoutBase, makeDigital, makePhysical, makeStore, uid, WEBHOOK_SECRET } from "./helpers";

async function paidDigitalOrder(withPhysical = false) {
  const S = await makeStore();
  const d = await makeDigital(S.actor);
  const cart = [{ variantId: d.variants[0]!.id, quantity: 1 }];
  if (withPhysical) cart.push({ variantId: (await makePhysical(S.actor)).variants[0]!.id, quantity: 1 });
  const o = await createOrder(S.store.id, { ...checkoutBase, cart }, `k-${uid()}`);
  const pay = await startPayment(S.store.id, o.orderId, { successUrl: "http://x", backUrl: "http://x" });
  const inv = pay.redirectUrl.split("/").pop()!;
  await sandbox.pay(inv, "paid");
  const body = await sandbox.webhookBody(inv, { secretToken: WEBHOOK_SECRET });
  return { ...S, d, o, inv, body };
}

describe("digital delivery", () => {
  it("3 duplicate notifications + worker restarts → one entitlement and one email", async () => {
    const { store, o, body } = await paidDigitalOrder();
    for (let i = 0; i < 3; i++) await handleWebhook(store.id, "moyasar", body, new Headers());
    // The worker may run the delivery job more than once (retry/restart).
    const runs = [await deliverDigital(store.id, o.orderId), await deliverDigital(store.id, o.orderId), await deliverDigital(store.id, o.orderId)];
    expect(runs.map((r) => r.granted)).toEqual([1, 0, 0]);
    expect(runs.map((r) => r.emailed)).toEqual([true, false, false]);
    expect(await listEntitlements(store.id, o.orderId)).toHaveLength(1);
    const msgs = await withStore(store.id, (tx) => tx.select().from(outboundMessage).where(eq(outboundMessage.storeId, store.id)));
    expect(msgs).toHaveLength(1);
    expect(await deliverMessage(store.id, msgs[0]!.id)).toBe(true);
    expect(await deliverMessage(store.id, msgs[0]!.id)).toBe(false);
    const ord = await withStore(store.id, async (tx) => (await tx.select().from(order).where(eq(order.id, o.orderId)))[0]!);
    expect(ord.fulfillmentStatus).toBe("digital_delivered");
  });

  it("the email links to the order's downloads page", async () => {
    const { store, o, body } = await paidDigitalOrder();
    await handleWebhook(store.id, "moyasar", body, new Headers());
    await deliverDigital(store.id, o.orderId);
    const [m] = await withStore(store.id, (tx) => tx.select().from(outboundMessage).where(eq(outboundMessage.storeId, store.id)));
    const url = String(m!.vars.downloadsUrl);
    const token = url.split("/orders/")[1]!;
    expect(readOrderAccessToken(token)).toEqual({ storeId: store.id, orderId: o.orderId });
    expect(readOrderAccessToken(orderAccessToken(store.id, o.orderId) + "x")).toBeNull();
    const files = await readdir("./.storage-test").catch(() => []);
    void files;
  });

  it("mixed cart: digital delivered at payment, physical stays unfulfilled", async () => {
    const { store, o, body } = await paidDigitalOrder(true);
    await handleWebhook(store.id, "moyasar", body, new Headers());
    await deliverDigital(store.id, o.orderId);
    const ord = await withStore(store.id, async (tx) => (await tx.select().from(order).where(eq(order.id, o.orderId)))[0]!);
    expect(ord.fulfillmentStatus).toBe("unfulfilled");
    expect(await listEntitlements(store.id, o.orderId)).toHaveLength(1);
  });

  it("links expire after 15 minutes; 5 downloads max; every attempt is logged", async () => {
    const { store, o, body } = await paidDigitalOrder();
    await handleWebhook(store.id, "moyasar", body, new Headers());
    await deliverDigital(store.id, o.orderId);
    const [ent] = await listEntitlements(store.id, o.orderId);
    const old = signDownload(store.id, ent!.e.id, Date.now() - DOWNLOAD_LINK_TTL_MS - 1000);
    expect(await download(old, store.id)).toEqual({ ok: false, reason: "expired" });
    const link = signDownload(store.id, ent!.e.id);
    for (let i = 0; i < 5; i++) {
      const r = await download(link, store.id, { ip: "1.2.3.4" });
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.data.toString()).toContain("%PDF");
    }
    expect(await download(link, store.id)).toEqual({ ok: false, reason: "exhausted" });
    // Every altered last character is refused, including ones that decode to the same MAC bytes.
    for (const c of "xyzAB0-_") if (!link.endsWith(c)) expect(await download(link.slice(0, -1) + c, store.id)).toEqual({ ok: false, reason: "invalid" });
    const logs = await withStore(store.id, (tx) => tx.select().from(downloadLog).where(eq(downloadLog.entitlementId, ent!.e.id)));
    expect(logs.map((l) => l.outcome).sort()).toEqual(["exhausted", "expired", "served", "served", "served", "served", "served"]);
  });

  it("a full refund revokes the entitlement", async () => {
    const { store, actor, o, body } = await paidDigitalOrder();
    await handleWebhook(store.id, "moyasar", body, new Headers());
    await deliverDigital(store.id, o.orderId);
    const [ent] = await listEntitlements(store.id, o.orderId);
    await refundOrder(actor, o.orderId, { amountHalalas: o.totalHalalas, idempotencyKey: `r-${uid()}` });
    expect(await download(signDownload(store.id, ent!.e.id), store.id)).toEqual({ ok: false, reason: "revoked" });
  });

  it("no entitlement before payment", async () => {
    const S = await makeStore();
    const d = await makeDigital(S.actor);
    const o = await createOrder(S.store.id, { ...checkoutBase, cart: [{ variantId: d.variants[0]!.id, quantity: 1 }] }, `k-${uid()}`);
    expect(await deliverDigital(S.store.id, o.orderId)).toEqual({ granted: 0, emailed: false });
  });
});
