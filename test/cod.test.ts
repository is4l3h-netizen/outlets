/** Cash on delivery: store setting, availability rules, phone check, stock, collection and cancellation. */
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { withStore } from "@/db/client";
import { order, productVariant } from "@/db/schema";
import { createOrder, quote } from "@/modules/checkout";
import { cancelCodOrder, getCodSettings, markCodCollected, saveCodSettings } from "@/modules/cod";
import { checkoutBase, makeDigital, makeMember, makePhysical, makeStore, uid } from "./helpers";

const VERIFIED = "+966551234567"; // checkoutBase.phone in E.164

async function codStore(fee = 1500, max = 200000) {
  const s = await makeStore();
  await saveCodSettings(s.actor, { enabled: true, feeHalalas: fee, maxHalalas: max });
  const p = await makePhysical(s.actor, 5, 10000);
  return { ...s, p, cart: [{ variantId: p.variants[0]!.id, quantity: 1 }] };
}
const stock = (storeId: string, id: string) =>
  withStore(storeId, async (tx) => (await tx.select().from(productVariant).where(eq(productVariant.id, id)))[0]!.stockOnHand);
const orderRow = (storeId: string, id: string) => withStore(storeId, async (tx) => (await tx.select().from(order).where(eq(order.id, id)))[0]!);

describe("cash on delivery", () => {
  it("is off by default and only managers and owners can change it", async () => {
    const { store, actor } = await makeStore();
    expect((await getCodSettings(store.id)).enabled).toBe(false);
    const { actor: staff } = await makeMember(store.id, "orders");
    await expect(saveCodSettings(staff, { enabled: true, feeHalalas: 0, maxHalalas: 100000 })).rejects.toThrow();
    await expect(saveCodSettings(actor, { enabled: true, feeHalalas: 20_000, maxHalalas: 100000 })).rejects.toThrow();
    await saveCodSettings(actor, { enabled: true, feeHalalas: 0, maxHalalas: 100000 });
    expect((await getCodSettings(store.id)).enabled).toBe(true);
  });

  it("is offered only for physical carts under the store cap, with its fee", async () => {
    const { store, actor, cart } = await codStore(1500, 15000);
    const q = await quote(store.id, cart);
    expect(q.paymentMethods).toContain("cod");
    expect(q.cod).toEqual({ available: true, feeHalalas: 1500, totalHalalas: q.totalHalalas + 1500 });
    const big = await quote(store.id, [{ variantId: cart[0]!.variantId, quantity: 2 }]);
    expect(big.cod.available).toBe(false);
    const d = await makeDigital(actor);
    const mixed = await quote(store.id, [...cart, { variantId: d.variants[0]!.id, quantity: 1 }]);
    expect(mixed.cod.available).toBe(false);
    expect(mixed.paymentMethods).not.toContain("cod");
  });

  it("needs the phone verified, and refuses when not offered", async () => {
    const { store, cart } = await codStore();
    const input = { ...checkoutBase, cart, paymentMethod: "cod" as const };
    await expect(createOrder(store.id, input, uid())).rejects.toMatchObject({ code: "cod_verify" });
    await expect(createOrder(store.id, input, uid(), { verifiedPhone: "+966559999999" })).rejects.toMatchObject({ code: "cod_verify" });
    const off = await makeStore();
    const p = await makePhysical(off.actor);
    await expect(
      createOrder(off.store.id, { ...checkoutBase, cart: [{ variantId: p.variants[0]!.id, quantity: 1 }], paymentMethod: "cod" }, uid(), { verifiedPhone: VERIFIED }),
    ).rejects.toMatchObject({ code: "cod_unavailable" });
  });

  it("confirms the order at once with the fee in the total and takes the stock", async () => {
    const { store, cart } = await codStore(1500);
    const before = await stock(store.id, cart[0]!.variantId);
    const o = await createOrder(store.id, { ...checkoutBase, cart, paymentMethod: "cod" }, uid(), { verifiedPhone: VERIFIED });
    expect(o.paymentMethod).toBe("cod");
    const row = await orderRow(store.id, o.orderId);
    expect(row.status).toBe("awaiting_cod");
    expect(row.codFeeHalalas).toBe(1500);
    expect(row.totalHalalas).toBe(row.subtotalHalalas + row.shippingHalalas + 1500);
    expect(row.vatHalalas).toBe(Math.round((row.totalHalalas * 1500) / 11500));
    expect(await stock(store.id, cart[0]!.variantId)).toBe(before - 1);
  });

  it("becomes paid when the store records the cash", async () => {
    const { store, actor, cart } = await codStore();
    const o = await createOrder(store.id, { ...checkoutBase, cart, paymentMethod: "cod" }, uid(), { verifiedPhone: VERIFIED });
    const { actor: marketer } = await makeMember(store.id, "marketer");
    await expect(markCodCollected(marketer, o.orderId)).rejects.toThrow();
    await markCodCollected(actor, o.orderId);
    const row = await orderRow(store.id, o.orderId);
    expect(row.status).toBe("paid");
    expect(row.paidAt).not.toBeNull();
    await expect(markCodCollected(actor, o.orderId)).rejects.toMatchObject({ code: "not_cod" });
  });

  it("a cancelled order returns its stock", async () => {
    const { store, actor, cart } = await codStore();
    const before = await stock(store.id, cart[0]!.variantId);
    const o = await createOrder(store.id, { ...checkoutBase, cart, paymentMethod: "cod" }, uid(), { verifiedPhone: VERIFIED });
    await cancelCodOrder(actor, o.orderId, "رفض الاستلام");
    expect((await orderRow(store.id, o.orderId)).status).toBe("cancelled");
    expect(await stock(store.id, cart[0]!.variantId)).toBe(before);
    await expect(cancelCodOrder(actor, o.orderId, "again")).rejects.toMatchObject({ code: "not_cod" });
  });
});
