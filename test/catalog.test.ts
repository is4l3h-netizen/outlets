/** Task 5 acceptance: physical product with two variants, digital product with a file, a campaign; file isolation. */
import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { addProductImage, createProduct, getProductBySlug, listProducts, processImage, setProductStatus, upsertVariant } from "@/modules/catalog";
import { createCampaign } from "@/modules/donations";
import { download, signDownload } from "@/modules/fulfillment";
import { createOrder } from "@/modules/checkout";
import { handleWebhook, sandbox, startPayment } from "@/modules/payments";
import { deliverDigital, listEntitlements } from "@/modules/fulfillment";
import { checkoutBase, makeDigital, makeMember, makePhysical, makeStore, uid, WEBHOOK_SECRET } from "./helpers";

describe("catalog", () => {
  it("creates a physical product with two variants and stock per variant, in two languages", async () => {
    const { actor, store } = await makeStore();
    const p = await createProduct(actor, {
      type: "physical",
      slug: `abaya-${uid()}`,
      title: { ar: "عباية", en: "Abaya" },
      description: { ar: "قماش كريب", en: "Crepe fabric" },
      status: "active",
      options: [{ ar: "المقاس", en: "Size" }],
      variants: [
        { sku: `AB-S-${uid()}`, optionValues: ["S"], priceHalalas: 25000, stockOnHand: 3 },
        { sku: `AB-M-${uid()}`, optionValues: ["M"], priceHalalas: 26000, stockOnHand: 7 },
      ],
    });
    expect(p.variants).toHaveLength(2);
    expect(p.variants.map((v) => v.stockOnHand).sort()).toEqual([3, 7]);
    const fetched = await getProductBySlug(store.id, p.slug);
    expect(fetched?.title.en).toBe("Abaya");
    const v = await upsertVariant(actor, p.id, { id: p.variants[0]!.id, sku: p.variants[0]!.sku, optionValues: ["S"], priceHalalas: 24000, stockOnHand: 4 });
    expect(v.stockOnHand).toBe(4);
  });

  it("rejects variants whose option values do not match the product options", async () => {
    const { actor } = await makeStore();
    await expect(
      createProduct(actor, { type: "physical", slug: `x-${uid()}`, title: { ar: "x" }, options: [{ ar: "اللون" }], variants: [{ sku: `x-${uid()}`, priceHalalas: 100 }] }),
    ).rejects.toThrow(/الخيارات/);
  });

  it("a digital product cannot be published without its file", async () => {
    const { actor } = await makeStore();
    const p = await createProduct(actor, { type: "digital", slug: `d-${uid()}`, title: { ar: "دورة" }, variants: [{ sku: `d-${uid()}`, priceHalalas: 9900 }] });
    await expect(setProductStatus(actor, p.id, "active")).rejects.toThrow(/ملف/);
    const withFile = await makeDigital(actor);
    expect(withFile.variants[0]!.trackInventory).toBe(false);
  });

  it("marketers cannot edit the catalog", async () => {
    const { store } = await makeStore();
    const { actor } = await makeMember(store.id, "marketer");
    await expect(makePhysical(actor)).rejects.toThrow(/صلاحية/);
  });

  it("creates a donation campaign only in a charity store", async () => {
    const c = await makeStore("charity");
    const campaign = await createCampaign(c.actor, {
      slug: `water-${uid()}`,
      title: { ar: "سقيا الماء" },
      purpose: "حفر آبار",
      beneficiaries: "قرى محتاجة",
      goalHalalas: 10_000_000,
      suggestedAmounts: [5000, 10000, 50000],
      startsAt: new Date(Date.now() - 86400_000),
      endsAt: new Date(Date.now() + 30 * 86400_000),
    });
    expect(campaign.status).toBe("sandbox_only");
    const shop = await makeStore();
    await expect(
      createCampaign(shop.actor, { slug: "x", title: { ar: "x" }, purpose: "xxx", beneficiaries: "xxx", goalHalalas: 1, suggestedAmounts: [1], startsAt: new Date(), endsAt: new Date(Date.now() + 1000) }),
    ).rejects.toThrow(/الجمعيات/);
  });

  it("creates AVIF and WebP renditions for product images", async () => {
    const { actor, store } = await makeStore();
    const p = await makePhysical(actor);
    const png = await sharp({ create: { width: 1400, height: 1000, channels: 3, background: "#0f766e" } }).png().toBuffer();
    const img = await addProductImage(actor, p.id, png, "image/png", { ar: "صورة" });
    const r = await processImage(store.id, img.id);
    expect(Object.keys(r!).sort()).toEqual(["w1080.avif", "w1080.webp", "w320.avif", "w320.webp", "w640.avif", "w640.webp"]);
    const listed = await listProducts(store.id);
    expect(listed.find((x) => x.id === p.id)!.images[0]!.renditions["w640.webp"]).toBeDefined();
    await expect(addProductImage(actor, p.id, Buffer.from("x"), "text/html")).rejects.toThrow();
  });

  it("file isolation: a signed link for store A's file is refused on store B", async () => {
    const A = await makeStore();
    const B = await makeStore();
    const d = await makeDigital(A.actor);
    const o = await createOrder(A.store.id, { ...checkoutBase, cart: [{ variantId: d.variants[0]!.id, quantity: 1 }] }, `k-${uid()}`);
    const p = await startPayment(A.store.id, o.orderId, { successUrl: "http://x", backUrl: "http://x" });
    const inv = p.redirectUrl.split("/").pop()!;
    await sandbox.pay(inv, "paid");
    await handleWebhook(A.store.id, "moyasar", await sandbox.webhookBody(inv, { secretToken: WEBHOOK_SECRET }), new Headers());
    await deliverDigital(A.store.id, o.orderId);
    const [ent] = await listEntitlements(A.store.id, o.orderId);
    const link = signDownload(A.store.id, ent!.e.id);
    expect((await download(link, B.store.id)).ok).toBe(false);
    expect(await download(link, B.store.id)).toEqual({ ok: false, reason: "wrong_store" });
    // An entitlement id of A used with a link minted for B's store is not found under B's RLS.
    const forged = signDownload(B.store.id, ent!.e.id);
    expect(await download(forged, B.store.id)).toEqual({ ok: false, reason: "invalid" });
    expect((await download(link, A.store.id)).ok).toBe(true);
  });
});
