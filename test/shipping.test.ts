/** Shipping: rates, one label per order, manual fallback, forward-only tracking, webhooks, polling, isolation. */
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { withStore } from "@/db/client";
import { order, stateTransition } from "@/db/schema";
import { createOrder } from "@/modules/checkout";
import { handleWebhook, sandbox, startPayment } from "@/modules/payments";
import {
  applyTracking,
  createManualShipment,
  createShipment,
  handleShippingWebhook,
  listShipments,
  pollShipments,
  saveShippingConnection,
  shippingRates,
} from "@/modules/shipping";
import { checkoutBase, makeDigital, makeMember, makePhysical, makeStore, uid, WEBHOOK_SECRET } from "./helpers";

const SHIP_SECRET = "ship_secret_1";

async function paidOrder(opts: { connect?: boolean; city?: string; digitalOnly?: boolean } = {}) {
  const S = await makeStore();
  if (opts.connect !== false) {
    await saveShippingConnection(S.actor, { provider: "sandbox", mode: "test", webhookSecret: SHIP_SECRET, pickup: { name: "مستودع", phone: "0550000000", city: "الرياض" } });
  }
  const v = opts.digitalOnly ? (await makeDigital(S.actor)).variants[0]! : (await makePhysical(S.actor)).variants[0]!;
  const o = await createOrder(S.store.id, { ...checkoutBase, address: { city: opts.city ?? "الرياض" }, cart: [{ variantId: v.id, quantity: 2 }] }, `k-${uid()}`);
  const pay = await startPayment(S.store.id, o.orderId, { successUrl: "http://x", backUrl: "http://x" });
  const inv = pay.redirectUrl.split("/").pop()!;
  await sandbox.pay(inv, "paid");
  await handleWebhook(S.store.id, "moyasar", await sandbox.webhookBody(inv, { secretToken: WEBHOOK_SECRET }), new Headers());
  return { ...S, o };
}

const fulfillment = async (storeId: string, id: string) =>
  (await withStore(storeId, (tx) => tx.select().from(order).where(eq(order.id, id))))[0]!.fulfillmentStatus;

describe("shipping", () => {
  it("quotes carrier rates by distance and weight", async () => {
    const local = await paidOrder({ city: "الرياض" });
    const far = await paidOrder({ city: "جدة" });
    const a = await shippingRates(local.actor, local.o.orderId);
    const b = await shippingRates(far.actor, far.o.orderId);
    expect(a.rates).toHaveLength(2);
    expect(b.rates[0]!.priceHalalas).toBeGreaterThan(a.rates[0]!.priceHalalas);
  });

  it("creates one label per order and moves fulfillment to label_created", async () => {
    const { actor, store, o } = await paidOrder();
    const { rates } = await shippingRates(actor, o.orderId);
    const results = await Promise.allSettled([createShipment(actor, o.orderId, rates[0]!.rateId), createShipment(actor, o.orderId, rates[0]!.rateId)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await listShipments(store.id, o.orderId)).toHaveLength(1);
    expect(await fulfillment(store.id, o.orderId)).toBe("label_created");
  });

  it("without a carrier connection, staff record a manual shipment", async () => {
    const { actor, store, o } = await paidOrder({ connect: false });
    expect((await shippingRates(actor, o.orderId)).rates).toEqual([]);
    await expect(createShipment(actor, o.orderId, "x")).rejects.toThrow(/الشحن اليدوي/);
    const s = await createManualShipment(actor, o.orderId, { carrier: "سمسا", trackingNumber: "290012345" });
    expect(s.provider).toBe("manual");
    expect(await fulfillment(store.id, o.orderId)).toBe("label_created");
  });

  it("refuses unpaid orders, digital-only orders, and roles without fulfillment", async () => {
    const S = await makeStore();
    const p = await makePhysical(S.actor);
    const unpaid = await createOrder(S.store.id, { ...checkoutBase, cart: [{ variantId: p.variants[0]!.id, quantity: 1 }] }, `k-${uid()}`);
    await expect(createManualShipment(S.actor, unpaid.orderId, { carrier: "x", trackingNumber: "1" })).rejects.toThrow(/غير مدفوع/);
    const dig = await paidOrder({ digitalOnly: true });
    await expect(createManualShipment(dig.actor, dig.o.orderId, { carrier: "x", trackingNumber: "1" })).rejects.toThrow(/عينية/);
    const paid = await paidOrder();
    const mk = await makeMember(paid.store.id, "marketer");
    await expect(createManualShipment(mk.actor, paid.o.orderId, { carrier: "x", trackingNumber: "1" })).rejects.toThrow(/صلاحية/);
  });

  it("tracking only moves forward and records the in_transit step on a jump to delivered", async () => {
    const { actor, store, o } = await paidOrder();
    const s = await createManualShipment(actor, o.orderId, { carrier: "x", trackingNumber: `T${uid()}` });
    expect(await applyTracking(store.id, s.id, "delivered", "webhook")).toBe("delivered");
    expect(await applyTracking(store.id, s.id, "in_transit", "webhook")).toBe("noop");
    expect(await fulfillment(store.id, o.orderId)).toBe("delivered");
    const t = await withStore(store.id, (tx) => tx.select().from(stateTransition).where(eq(stateTransition.entityId, o.orderId)));
    expect(t.filter((x) => x.machine === "fulfillment").map((x) => x.toState)).toEqual(["label_created", "in_transit", "delivered"]);
  });

  it("verifies tracking webhooks and ignores another store's tracking numbers", async () => {
    const { actor, store, o } = await paidOrder();
    const { rates } = await shippingRates(actor, o.orderId);
    const s = await createShipment(actor, o.orderId, rates[0]!.rateId);
    const body = JSON.stringify({ event_id: `e-${uid()}`, tracking_number: s.trackingNumber, status: "in_transit" });
    expect((await handleShippingWebhook(store.id, "sandbox", body, new Headers({ "x-webhook-secret": "wrong" }))).status).toBe(401);
    expect((await handleShippingWebhook(store.id, "sandbox", body, new Headers({ "x-webhook-secret": SHIP_SECRET }))).outcome).toBe("in_transit");
    const other = await paidOrder();
    expect((await handleShippingWebhook(other.store.id, "sandbox", body, new Headers({ "x-webhook-secret": SHIP_SECRET }))).outcome).toBe("unmatched");
  });

  it("the worker polls open shipments and advances them", async () => {
    const { actor, store, o } = await paidOrder();
    const { rates } = await shippingRates(actor, o.orderId);
    await createShipment(actor, o.orderId, rates[0]!.rateId);
    await pollShipments(Date.now() + 25 * 3600_000);
    expect(await fulfillment(store.id, o.orderId)).toBe("delivered");
  });
});
