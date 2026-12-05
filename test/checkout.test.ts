/** Task 6 acceptance: quote totals, idempotent orders, 15-minute holds, last-unit race. */
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { withStore } from "@/db/client";
import { inventoryReservation, order, productVariant } from "@/db/schema";
import { createOrder, expireOrder, quote, resumeOrder } from "@/modules/checkout";
import { checkoutBase, makeDigital, makePhysical, makeStore, uid } from "./helpers";

const variant = (storeId: string, id: string) =>
  withStore(storeId, async (tx) => (await tx.select().from(productVariant).where(eq(productVariant.id, id)))[0]!);

describe("quote", () => {
  it("total includes VAT (15%, inclusive) and shipping before payment", async () => {
    const { actor, store } = await makeStore();
    const p = await makePhysical(actor, 5, 11500);
    const q = await quote(store.id, [{ variantId: p.variants[0]!.id, quantity: 2 }]);
    expect(q.subtotalHalalas).toBe(23000);
    expect(q.shippingHalalas).toBe(2500);
    expect(q.totalHalalas).toBe(25500);
    expect(q.vatHalalas).toBe(Math.round((25500 * 1500) / 11500)); // 3326
    expect(q.paymentMethods).toEqual(["mada", "card", "applepay", "bnpl"]); // cash on delivery is off until the store turns it on
  });

  it("a cart with a digital product hides BNPL, and has no shipping if all digital", async () => {
    const { actor, store } = await makeStore();
    const d = await makeDigital(actor);
    const p = await makePhysical(actor);
    const mixed = await quote(store.id, [{ variantId: d.variants[0]!.id, quantity: 1 }, { variantId: p.variants[0]!.id, quantity: 1 }]);
    expect(mixed.paymentMethods).toEqual(["mada", "card", "applepay"]);
    expect(mixed.shippingHalalas).toBe(2500);
    const digitalOnly = await quote(store.id, [{ variantId: d.variants[0]!.id, quantity: 1 }]);
    expect(digitalOnly.shippingHalalas).toBe(0);
  });

  it("a charity store has no cart", async () => {
    const c = await makeStore("charity");
    await expect(quote(c.store.id, [{ variantId: crypto.randomUUID(), quantity: 1 }])).rejects.toThrow(/الجمعية/);
  });

  it("variants of another store are unavailable", async () => {
    const A = await makeStore();
    const B = await makeStore();
    const p = await makePhysical(A.actor);
    await expect(quote(B.store.id, [{ variantId: p.variants[0]!.id, quantity: 1 }])).rejects.toThrow(/متاحًا/);
  });
});

describe("createOrder", () => {
  it("reserves stock for 15 minutes and returns the same order for the same key", async () => {
    const { actor, store } = await makeStore();
    const p = await makePhysical(actor, 3);
    const key = `k-${uid()}`;
    const input = { ...checkoutBase, cart: [{ variantId: p.variants[0]!.id, quantity: 2 }] };
    const a = await createOrder(store.id, input, key);
    const b = await createOrder(store.id, input, key);
    expect(b.orderId).toBe(a.orderId);
    expect(b.existing).toBe(true);
    const v = await variant(store.id, p.variants[0]!.id);
    expect(v.stockReserved).toBe(2);
    const o = await withStore(store.id, async (tx) => (await tx.select().from(order).where(eq(order.id, a.orderId)))[0]!);
    const holdMin = (o.reservationExpiresAt!.getTime() - o.createdAt.getTime()) / 60_000;
    expect(holdMin).toBeGreaterThan(14.9);
    expect(holdMin).toBeLessThan(15.1);
  });

  it("concurrent requests with one idempotency key create one order", async () => {
    const { actor, store } = await makeStore();
    const p = await makePhysical(actor, 10);
    const key = `k-${uid()}`;
    const input = { ...checkoutBase, cart: [{ variantId: p.variants[0]!.id, quantity: 1 }] };
    const results = await Promise.all(Array.from({ length: 10 }, () => createOrder(store.id, input, key)));
    expect(new Set(results.map((r) => r.orderId)).size).toBe(1);
    expect((await variant(store.id, p.variants[0]!.id)).stockReserved).toBe(1);
  });

  it("requires an address for physical items and an email for digital items", async () => {
    const { actor, store } = await makeStore();
    const p = await makePhysical(actor);
    const d = await makeDigital(actor);
    await expect(createOrder(store.id, { phone: "0551234567", cart: [{ variantId: p.variants[0]!.id, quantity: 1 }] }, `k-${uid()}`)).rejects.toThrow(/عنوان/);
    await expect(createOrder(store.id, { phone: "0551234567", cart: [{ variantId: d.variants[0]!.id, quantity: 1 }] }, `k-${uid()}`)).rejects.toThrow(/البريد/);
  });

  it("last unit, 50 parallel checkouts: exactly one wins, stock never goes negative", async () => {
    for (let run = 0; run < 3; run++) {
      const { actor, store } = await makeStore();
      const p = await makePhysical(actor, 1);
      const vId = p.variants[0]!.id;
      const results = await Promise.allSettled(
        Array.from({ length: 50 }, () => createOrder(store.id, { ...checkoutBase, cart: [{ variantId: vId, quantity: 1 }] }, `k-${uid()}`)),
      );
      const ok = results.filter((r) => r.status === "fulfilled");
      const failed = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
      expect(ok).toHaveLength(1);
      expect(failed.every((f) => /نفدت الكمية/.test(String(f.reason?.userMessage ?? f.reason)))).toBe(true);
      const v = await variant(store.id, vId);
      expect(v.stockOnHand - v.stockReserved).toBe(0);
      expect(v.stockReserved).toBe(1);
    }
  });

  it("expiry after 15 minutes releases the hold; before that it does nothing", async () => {
    const { actor, store } = await makeStore();
    const p = await makePhysical(actor, 1);
    const o = await createOrder(store.id, { ...checkoutBase, cart: [{ variantId: p.variants[0]!.id, quantity: 1 }] }, `k-${uid()}`);
    expect(await expireOrder(store.id, o.orderId)).toBe("not_due");
    expect(await expireOrder(store.id, o.orderId, new Date(Date.now() + 16 * 60_000))).toBe("expired");
    expect(await expireOrder(store.id, o.orderId, new Date(Date.now() + 16 * 60_000))).toBe("skipped");
    const v = await variant(store.id, p.variants[0]!.id);
    expect(v.stockReserved).toBe(0);
    const res = await withStore(store.id, (tx) => tx.select().from(inventoryReservation).where(eq(inventoryReservation.orderId, o.orderId)));
    expect(res.map((r) => r.status)).toEqual(["released"]);
    // The unit is buyable again.
    await createOrder(store.id, { ...checkoutBase, cart: [{ variantId: p.variants[0]!.id, quantity: 1 }] }, `k-${uid()}`);
  });

  it("resume link finds the order for 24 hours", async () => {
    const { actor, store } = await makeStore();
    const p = await makePhysical(actor);
    const o = await createOrder(store.id, { ...checkoutBase, cart: [{ variantId: p.variants[0]!.id, quantity: 1 }] }, `k-${uid()}`);
    const r = await resumeOrder(store.id, o.resumeToken!);
    expect(r?.order.id).toBe(o.orderId);
    expect(await resumeOrder(store.id, "bogus")).toBeNull();
  });
});
