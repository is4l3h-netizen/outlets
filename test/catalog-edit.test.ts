/** Editing products after creation: text, link, prices, stock (respecting reservations), variants, images. */
import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { eq } from "drizzle-orm";
import { withStore } from "@/db/client";
import { auditLog } from "@/db/schema";
import {
  addProductImage,
  adjustStock,
  deleteVariant,
  getProductForEdit,
  removeProductImage,
  reorderProductImages,
  updateProduct,
  upsertVariant,
} from "@/modules/catalog";
import { createOrder } from "@/modules/checkout";
import { storage } from "@/modules/storage";
import { checkoutBase, makeMember, makePhysical, makeStore, uid } from "./helpers";

describe("product editing", () => {
  it("updates title, description and link; a taken link is refused", async () => {
    const { actor, store } = await makeStore();
    const a = await makePhysical(actor);
    const b = await makePhysical(actor);
    const before = a.updatedAt;
    const p = await updateProduct(actor, a.id, { title: { ar: "قميص قطن" }, description: { ar: "قطن 100%" }, slug: `cotton-${uid()}` });
    expect(p.title.ar).toBe("قميص قطن");
    expect(p.updatedAt.getTime()).toBeGreaterThan(before.getTime());
    await expect(updateProduct(actor, a.id, { slug: b.slug })).rejects.toMatchObject({ code: "slug_taken" });
    await expect(updateProduct(actor, a.id, { options: [] })).rejects.toMatchObject({ code: "bad_options" });
    const logs = await withStore(store.id, (tx) => tx.select().from(auditLog).where(eq(auditLog.action, "product.updated")));
    expect(logs).toHaveLength(1);
  });

  it("only catalog writers can edit", async () => {
    const { actor, store } = await makeStore();
    const p = await makePhysical(actor);
    const { actor: orders } = await makeMember(store.id, "orders");
    await expect(updateProduct(orders, p.id, { title: { ar: "x" } })).rejects.toThrow();
    await expect(adjustStock(orders, p.variants[0]!.id, 1)).rejects.toThrow();
  });

  it("price, sale price and weight; sale price must be above the price", async () => {
    const { actor } = await makeStore();
    const p = await makePhysical(actor, 5, 10000);
    const v0 = p.variants[0]!;
    const v = await upsertVariant(actor, p.id, { id: v0.id, sku: v0.sku, optionValues: ["M"], priceHalalas: 8000, compareAtHalalas: 10000, weightGrams: 400 });
    expect([v.priceHalalas, v.compareAtHalalas, v.weightGrams, v.stockOnHand]).toEqual([8000, 10000, 400, 5]);
    await expect(upsertVariant(actor, p.id, { id: v0.id, sku: v0.sku, optionValues: ["M"], priceHalalas: 8000, compareAtHalalas: 7000 })).rejects.toMatchObject({ code: "bad_compare_at" });
    const cleared = await upsertVariant(actor, p.id, { id: v0.id, sku: v0.sku, optionValues: ["M"], priceHalalas: 8000, compareAtHalalas: null });
    expect(cleared.compareAtHalalas).toBeNull();
    await expect(upsertVariant(actor, p.id, { id: v0.id, sku: p.variants[1]!.sku, optionValues: ["M"], priceHalalas: 1 })).rejects.toMatchObject({ code: "sku_taken" });
  });

  it("stock cannot drop below what open orders hold", async () => {
    const { actor, store } = await makeStore();
    const p = await makePhysical(actor, 5);
    const v0 = p.variants[0]!;
    await createOrder(store.id, { ...checkoutBase, cart: [{ variantId: v0.id, quantity: 3 }] }, `k-${uid()}`);
    expect((await adjustStock(actor, v0.id, 10, "شحنة جديدة")).stockOnHand).toBe(15);
    await expect(adjustStock(actor, v0.id, -13)).rejects.toMatchObject({ code: "below_reserved" });
    expect((await adjustStock(actor, v0.id, -12)).stockOnHand).toBe(3);
    await expect(upsertVariant(actor, p.id, { id: v0.id, sku: v0.sku, optionValues: ["M"], priceHalalas: 1, stockOnHand: 2 })).rejects.toMatchObject({ code: "below_reserved" });
  });

  it("variants: add, delete unused, keep ones in orders and the last one", async () => {
    const { actor, store } = await makeStore();
    const p = await makePhysical(actor, 5);
    const xl = await upsertVariant(actor, p.id, { sku: `XL-${uid()}`, optionValues: ["XL"], priceHalalas: 12000, stockOnHand: 2 });
    await expect(upsertVariant(actor, p.id, { sku: `X-${uid()}`, optionValues: [], priceHalalas: 1 })).rejects.toMatchObject({ code: "bad_variant" });
    await deleteVariant(actor, xl.id);
    await createOrder(store.id, { ...checkoutBase, cart: [{ variantId: p.variants[0]!.id, quantity: 1 }] }, `k-${uid()}`);
    await expect(deleteVariant(actor, p.variants[0]!.id)).rejects.toMatchObject({ code: "variant_in_orders" });
    await deleteVariant(actor, p.variants[1]!.id);
    await expect(deleteVariant(actor, p.variants[0]!.id)).rejects.toMatchObject({ code: "last_variant" });
    expect((await getProductForEdit(store.id, p.id))!.variants).toHaveLength(1);
  });

  it("images: reorder and remove (files deleted too)", async () => {
    const { actor, store } = await makeStore();
    const p = await makePhysical(actor);
    const png = await sharp({ create: { width: 20, height: 20, channels: 3, background: "#f00" } }).png().toBuffer();
    const a = await addProductImage(actor, p.id, png, "image/png");
    const b = await addProductImage(actor, p.id, png, "image/png");
    await reorderProductImages(actor, p.id, [b.id, a.id]);
    expect((await getProductForEdit(store.id, p.id))!.images.map((i) => i.id)).toEqual([b.id, a.id]);
    await expect(reorderProductImages(actor, p.id, [a.id])).rejects.toMatchObject({ code: "bad_order" });
    await removeProductImage(actor, b.id);
    expect(await storage().exists("public", b.originalKey)).toBe(false);
    expect((await getProductForEdit(store.id, p.id))!.images.map((i) => i.id)).toEqual([a.id]);
  });

  it("another store's product is not found", async () => {
    const A = await makeStore();
    const B = await makeStore();
    const p = await makePhysical(A.actor);
    await expect(updateProduct(B.actor, p.id, { title: { ar: "x" } })).rejects.toMatchObject({ code: "not_found" });
    expect(await getProductForEdit(B.store.id, p.id)).toBeNull();
  });
});
