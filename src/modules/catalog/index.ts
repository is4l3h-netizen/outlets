import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { createHash, randomUUID } from "node:crypto";
import { withStore, type Tx } from "@/db/client";
import {
  digitalAsset,
  inventoryReservation,
  product,
  productImage,
  productVariant,
  type I18nText,
} from "@/db/schema";
import { AppError, notFound } from "@/lib/errors";
import { enqueue, QUEUES } from "@/lib/queue";
import { assertPermission, type DashboardContext } from "../auth";
import { audit } from "../tenancy";
import { storage, storeKey } from "../storage";

export type Actor = Pick<DashboardContext, "storeId" | "accountId" | "role">;

const i18n = z.object({ ar: z.string().min(1), en: z.string().optional() });

export const productInput = z.object({
  type: z.enum(["physical", "digital"]),
  slug: z.string().regex(/^[a-z0-9-]+$/),
  title: i18n,
  description: z.object({ ar: z.string(), en: z.string().optional() }).default({ ar: "" }),
  status: z.enum(["draft", "active", "archived"]).default("draft"),
  options: z.array(i18n).max(3).default([]),
  seo: z
    .object({ title: z.string().max(120).optional(), description: z.string().max(300).optional(), keywords: z.string().max(300).optional() })
    .default({}),
  variants: z
    .array(
      z.object({
        sku: z.string().min(1),
        optionValues: z.array(z.string()).default([]),
        priceHalalas: z.number().int().nonnegative(),
        compareAtHalalas: z.number().int().positive().optional(),
        stockOnHand: z.number().int().nonnegative().default(0),
        weightGrams: z.number().int().positive().optional(),
      }),
    )
    .min(1),
});
export type ProductInput = z.input<typeof productInput>;

export async function createProduct(actor: Actor, raw: ProductInput) {
  assertPermission(actor, "catalog.write");
  const input = productInput.parse(raw);
  for (const v of input.variants) {
    if (v.optionValues.length !== input.options.length) {
      throw new AppError("bad_variant", "عدد قيم الخيارات في المتغير لا يطابق خيارات المنتج");
    }
  }
  return withStore(actor.storeId, async (tx) => {
    const [p] = await tx
      .insert(product)
      .values({
        storeId: actor.storeId,
        type: input.type,
        slug: input.slug,
        title: input.title,
        description: input.description,
        status: input.status,
        options: input.options,
        seo: input.seo,
      })
      .returning();
    const variants = await tx
      .insert(productVariant)
      .values(
        input.variants.map((v) => ({
          storeId: actor.storeId,
          productId: p!.id,
          sku: v.sku,
          optionValues: v.optionValues,
          priceHalalas: v.priceHalalas,
          compareAtHalalas: v.compareAtHalalas,
          trackInventory: input.type === "physical",
          stockOnHand: input.type === "physical" ? v.stockOnHand : 0,
          weightGrams: v.weightGrams,
        })),
      )
      .returning();
    await audit(tx, actor.storeId, actor.accountId, "product.created", p!.id);
    return { ...p!, variants };
  });
}

// ───────────────────────────── editing ─────────────────────────────

/** PostgreSQL error code, whether raw or wrapped by Drizzle. */
const pgCode = (e: unknown) => {
  const x = e as { code?: string; cause?: { code?: string } };
  return x?.cause?.code ?? x?.code;
};

export const productPatch = z.object({
  title: i18n.optional(),
  description: z.object({ ar: z.string(), en: z.string().optional() }).optional(),
  slug: z.string().regex(/^[a-z0-9-]+$/).optional(),
  options: z.array(i18n).max(3).optional(),
});
export type ProductPatch = z.input<typeof productPatch>;

/** Edits a product's text, link or option names. Search fields have their own form (modules/seo). */
export async function updateProduct(actor: Actor, productId: string, raw: ProductPatch) {
  assertPermission(actor, "catalog.write");
  const patch = productPatch.parse(raw);
  try {
    return await withStore(actor.storeId, async (tx) => {
      const [p] = await tx.select().from(product).where(eq(product.id, productId)).for("update");
      if (!p) throw notFound("المنتج");
      if (patch.options && patch.options.length !== p.options.length) {
        throw new AppError("bad_options", "لا يمكن تغيير عدد الخيارات بعد إنشاء المنتج، عدّل أسماءها فقط");
      }
      const [row] = await tx
        .update(product)
        .set({ ...patch, updatedAt: new Date() })
        .where(eq(product.id, productId))
        .returning();
      await audit(tx, actor.storeId, actor.accountId, "product.updated", productId, { fields: Object.keys(patch) });
      return row!;
    });
  } catch (e) {
    if (pgCode(e) === "23505") throw new AppError("slug_taken", "رابط المنتج مستخدم لمنتج آخر");
    throw e;
  }
}

/** One product with everything the edit page needs (any status). */
export async function getProductForEdit(storeId: string, productId: string) {
  return withStore(storeId, async (tx) => {
    const [p] = await tx.select().from(product).where(eq(product.id, productId));
    if (!p) return null;
    const variants = await tx.select().from(productVariant).where(eq(productVariant.productId, p.id)).orderBy(asc(productVariant.createdAt));
    const images = await tx.select().from(productImage).where(eq(productImage.productId, p.id)).orderBy(asc(productImage.position));
    const files = await tx
      .select({ id: digitalAsset.id, filename: digitalAsset.filename, sizeBytes: digitalAsset.sizeBytes })
      .from(digitalAsset)
      .where(eq(digitalAsset.productId, p.id));
    return { ...p, variants, images, files };
  });
}

/**
 * Adds to (or takes from) a variant's stock atomically, e.g. +10 for a delivery,
 * -1 for a damaged item. Stock already held by open orders cannot be removed.
 */
export async function adjustStock(actor: Actor, variantId: string, delta: number, reason = "") {
  assertPermission(actor, "catalog.write");
  if (!Number.isInteger(delta) || delta === 0) throw new AppError("bad_delta", "أدخل عددًا صحيحًا غير صفري");
  return withStore(actor.storeId, async (tx) => {
    const [v] = await tx.select().from(productVariant).where(eq(productVariant.id, variantId)).for("update");
    if (!v) throw notFound("المتغير");
    if (!v.trackInventory) throw new AppError("not_tracked", "هذا المنتج لا يتتبع المخزون");
    const next = v.stockOnHand + delta;
    if (next < v.stockReserved) {
      throw new AppError("below_reserved", `لا يمكن أن يقل المخزون عن ${v.stockReserved} محجوزة لطلبات مفتوحة`);
    }
    const [row] = await tx.update(productVariant).set({ stockOnHand: next }).where(eq(productVariant.id, v.id)).returning();
    await audit(tx, actor.storeId, actor.accountId, "stock.adjusted", v.id, { delta, from: v.stockOnHand, to: next, reason });
    return row!;
  });
}

/** Removes a variant that no order refers to; one with orders must stay (archive the product instead). */
export async function deleteVariant(actor: Actor, variantId: string) {
  assertPermission(actor, "catalog.write");
  try {
    return await withStore(actor.storeId, async (tx) => {
      const [v] = await tx.select().from(productVariant).where(eq(productVariant.id, variantId)).for("update");
      if (!v) throw notFound("المتغير");
      const siblings = await tx.select({ id: productVariant.id }).from(productVariant).where(eq(productVariant.productId, v.productId));
      if (siblings.length <= 1) throw new AppError("last_variant", "للمنتج متغير واحد على الأقل");
      await tx.delete(productVariant).where(eq(productVariant.id, v.id));
      await audit(tx, actor.storeId, actor.accountId, "variant.deleted", v.id, { sku: v.sku });
    });
  } catch (e) {
    if (pgCode(e) === "23503") throw new AppError("variant_in_orders", "هذا المتغير في طلبات سابقة فلا يُحذف؛ اجعل مخزونه صفرًا أو أرشف المنتج");
    throw e;
  }
}

/** Removes an image and its files. */
export async function removeProductImage(actor: Actor, imageId: string) {
  assertPermission(actor, "catalog.write");
  const img = await withStore(actor.storeId, async (tx) => {
    const [img] = await tx.delete(productImage).where(eq(productImage.id, imageId)).returning();
    if (!img) throw notFound("الصورة");
    await tx.update(product).set({ updatedAt: new Date() }).where(eq(product.id, img.productId));
    await audit(tx, actor.storeId, actor.accountId, "image.removed", img.productId, { imageId });
    return img;
  });
  for (const key of [img.originalKey, ...Object.values(img.renditions)]) {
    await storage().delete("public", key).catch(() => {});
  }
}

/** Sets the image order; the first image is the main one. */
export async function reorderProductImages(actor: Actor, productId: string, imageIds: string[]) {
  assertPermission(actor, "catalog.write");
  return withStore(actor.storeId, async (tx) => {
    const imgs = await tx.select({ id: productImage.id }).from(productImage).where(eq(productImage.productId, productId));
    const have = new Set(imgs.map((i) => i.id));
    if (imageIds.length !== have.size || !imageIds.every((id) => have.has(id))) throw new AppError("bad_order", "قائمة الصور لا تطابق صور المنتج");
    for (const [i, id] of imageIds.entries()) await tx.update(productImage).set({ position: i }).where(eq(productImage.id, id));
    await tx.update(product).set({ updatedAt: new Date() }).where(eq(product.id, productId));
  });
}

export async function upsertVariant(
  actor: Actor,
  productId: string,
  v: {
    id?: string;
    sku: string;
    optionValues?: string[];
    priceHalalas: number;
    /** "Was" price shown struck through; null clears it. */
    compareAtHalalas?: number | null;
    stockOnHand?: number;
    weightGrams?: number | null;
  },
) {
  assertPermission(actor, "catalog.write");
  if (!Number.isInteger(v.priceHalalas) || v.priceHalalas < 0) throw new AppError("bad_price", "السعر غير صحيح");
  if (v.compareAtHalalas != null && v.compareAtHalalas <= v.priceHalalas) {
    throw new AppError("bad_compare_at", "السعر قبل الخصم يجب أن يكون أعلى من السعر الحالي");
  }
  if (v.stockOnHand != null && (!Number.isInteger(v.stockOnHand) || v.stockOnHand < 0)) throw new AppError("bad_stock", "المخزون غير صحيح");
  try {
    return await withStore(actor.storeId, async (tx) => {
      const [p] = await tx.select().from(product).where(eq(product.id, productId));
      if (!p) throw notFound("المنتج");
      if ((v.optionValues ?? []).length !== p.options.length) {
        throw new AppError("bad_variant", "عدد قيم الخيارات في المتغير لا يطابق خيارات المنتج");
      }
      const extra = {
        ...(v.compareAtHalalas !== undefined ? { compareAtHalalas: v.compareAtHalalas } : {}),
        ...(v.weightGrams !== undefined ? { weightGrams: v.weightGrams } : {}),
      };
      let row;
      if (v.id) {
        const [cur] = await tx
          .select()
          .from(productVariant)
          .where(and(eq(productVariant.id, v.id), eq(productVariant.productId, productId)))
          .for("update");
        if (!cur) throw notFound("المتغير");
        if (v.stockOnHand != null && cur.trackInventory && v.stockOnHand < cur.stockReserved) {
          throw new AppError("below_reserved", `لا يمكن أن يقل المخزون عن ${cur.stockReserved} محجوزة لطلبات مفتوحة`);
        }
        [row] = await tx
          .update(productVariant)
          .set({ sku: v.sku, priceHalalas: v.priceHalalas, optionValues: v.optionValues ?? [], ...extra, ...(v.stockOnHand != null && cur.trackInventory ? { stockOnHand: v.stockOnHand } : {}) })
          .where(eq(productVariant.id, v.id))
          .returning();
        await audit(tx, actor.storeId, actor.accountId, "variant.updated", v.id, {
          price: [cur.priceHalalas, v.priceHalalas],
          ...(v.stockOnHand != null ? { stock: [cur.stockOnHand, v.stockOnHand] } : {}),
        });
      } else {
        [row] = await tx
          .insert(productVariant)
          .values({
            storeId: actor.storeId,
            productId,
            sku: v.sku,
            optionValues: v.optionValues ?? [],
            priceHalalas: v.priceHalalas,
            ...extra,
            trackInventory: p.type === "physical",
            stockOnHand: p.type === "physical" ? (v.stockOnHand ?? 0) : 0,
          })
          .returning();
        await audit(tx, actor.storeId, actor.accountId, "variant.created", row!.id, { sku: v.sku });
      }
      await tx.update(product).set({ updatedAt: new Date() }).where(eq(product.id, productId));
      return row!;
    });
  } catch (e) {
    if (pgCode(e) === "23505") throw new AppError("sku_taken", "رمز المنتج (SKU) مستخدم لمتغير آخر");
    throw e;
  }
}

export async function setProductStatus(actor: Actor, productId: string, status: "draft" | "active" | "archived") {
  assertPermission(actor, "catalog.write");
  return withStore(actor.storeId, async (tx) => {
    if (status === "active") {
      const [p] = await tx.select().from(product).where(eq(product.id, productId));
      if (!p) throw notFound("المنتج");
      if (p.type === "digital") {
        const files = await tx.select({ id: digitalAsset.id }).from(digitalAsset).where(eq(digitalAsset.productId, productId));
        if (files.length === 0) throw new AppError("no_file", "أضف ملف المنتج الرقمي قبل النشر");
      }
    }
    await tx.update(product).set({ status }).where(eq(product.id, productId));
    await audit(tx, actor.storeId, actor.accountId, "product.status", productId, { status });
  });
}

export async function listProducts(storeId: string, opts: { activeOnly?: boolean } = {}) {
  return withStore(storeId, async (tx) => {
    const products = await tx
      .select()
      .from(product)
      .where(opts.activeOnly ? eq(product.status, "active") : undefined)
      .orderBy(asc(product.createdAt));
    if (products.length === 0) return [];
    const ids = products.map((p) => p.id);
    const variants = await tx.select().from(productVariant).where(inArray(productVariant.productId, ids));
    const images = await tx.select().from(productImage).where(inArray(productImage.productId, ids)).orderBy(asc(productImage.position));
    return products.map((p) => ({
      ...p,
      variants: variants.filter((v) => v.productId === p.id),
      images: images.filter((i) => i.productId === p.id),
    }));
  });
}

export async function getProductBySlug(storeId: string, slug: string, opts: { activeOnly?: boolean } = { activeOnly: true }) {
  const all = await withStore(storeId, async (tx) => {
    const [p] = await tx.select().from(product).where(and(eq(product.slug, slug), opts.activeOnly ? eq(product.status, "active") : undefined));
    if (!p) return null;
    const variants = await tx.select().from(productVariant).where(eq(productVariant.productId, p.id)).orderBy(asc(productVariant.createdAt));
    const images = await tx.select().from(productImage).where(eq(productImage.productId, p.id)).orderBy(asc(productImage.position));
    const files = await tx
      .select({ filename: digitalAsset.filename, sizeBytes: digitalAsset.sizeBytes })
      .from(digitalAsset)
      .where(eq(digitalAsset.productId, p.id));
    return { ...p, variants, images, files };
  });
  return all;
}

export const availableQty = (v: { trackInventory: boolean; stockOnHand: number; stockReserved: number }) =>
  v.trackInventory ? v.stockOnHand - v.stockReserved : Number.POSITIVE_INFINITY;

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/avif"];

/** Stores the original; the worker creates AVIF/WebP renditions. */
export async function addProductImage(actor: Actor, productId: string, data: Buffer, contentType: string, alt?: I18nText) {
  assertPermission(actor, "catalog.write");
  if (!IMAGE_TYPES.includes(contentType)) throw new AppError("bad_image", "نوع الصورة غير مدعوم");
  if (data.length > 10 * 1024 * 1024) throw new AppError("too_large", "حجم الصورة أكبر من 10 ميغابايت");
  const key = storeKey(actor.storeId, "products", productId, `${randomUUID()}.orig`);
  await storage().put("public", key, data, contentType);
  return withStore(actor.storeId, async (tx) => {
    const [p] = await tx.select({ id: product.id }).from(product).where(eq(product.id, productId));
    if (!p) throw notFound("المنتج");
    const [img] = await tx
      .insert(productImage)
      .values({ storeId: actor.storeId, productId, originalKey: key, alt: alt ?? { ar: "" } })
      .returning();
    await enqueue(tx, QUEUES.processImage, { storeId: actor.storeId, imageId: img!.id });
    return img!;
  });
}

export async function attachDigitalFile(
  actor: Actor,
  productId: string,
  file: { filename: string; contentType: string; data: Buffer },
) {
  assertPermission(actor, "catalog.write");
  if (file.data.length > 500 * 1024 * 1024) throw new AppError("too_large", "حجم الملف أكبر من 500 ميغابايت");
  const key = storeKey(actor.storeId, "digital", productId, randomUUID());
  await storage().put("private", key, file.data, file.contentType);
  return withStore(actor.storeId, async (tx) => {
    const [p] = await tx.select().from(product).where(eq(product.id, productId));
    if (!p) throw notFound("المنتج");
    if (p.type !== "digital") throw new AppError("not_digital", "المنتج ليس رقميًا");
    const [a] = await tx
      .insert(digitalAsset)
      .values({
        storeId: actor.storeId,
        productId,
        storageKey: key,
        filename: file.filename,
        contentType: file.contentType,
        sizeBytes: file.data.length,
        sha256: createHash("sha256").update(file.data).digest("hex"),
      })
      .returning();
    await audit(tx, actor.storeId, actor.accountId, "digital_asset.added", a!.id);
    return a!;
  });
}

// ───────────── inventory reservations (called inside checkout transactions) ─────────────

export const RESERVATION_MINUTES = 15;

/**
 * Locks the variant row (SELECT … FOR UPDATE) and reserves `qty`. Two
 * concurrent checkouts for the last unit serialize on the lock: one succeeds,
 * the other sees the reserved stock and fails before payment.
 */
export async function reserveStock(tx: Tx, storeId: string, variantId: string, qty: number, orderId: string, expiresAt: Date) {
  const rows = await tx.execute<{ id: string; track_inventory: boolean; stock_on_hand: number; stock_reserved: number }>(
    sql`select id, track_inventory, stock_on_hand, stock_reserved from product_variant where id = ${variantId} for update`,
  );
  const v = rows[0];
  if (!v) throw notFound("المنتج");
  if (!v.track_inventory) return;
  if (v.stock_on_hand - v.stock_reserved < qty) {
    throw new AppError("out_of_stock", "نفدت الكمية المطلوبة", 409);
  }
  await tx
    .update(productVariant)
    .set({ stockReserved: sql`${productVariant.stockReserved} + ${qty}` })
    .where(eq(productVariant.id, variantId));
  await tx.insert(inventoryReservation).values({ storeId, orderId, variantId, quantity: qty, expiresAt });
}

async function settleReservations(tx: Tx, orderId: string, to: "released" | "committed") {
  const active = await tx
    .select()
    .from(inventoryReservation)
    .where(and(eq(inventoryReservation.orderId, orderId), eq(inventoryReservation.status, "active")))
    .for("update");
  for (const r of active) {
    await tx
      .update(productVariant)
      .set(
        to === "released"
          ? { stockReserved: sql`${productVariant.stockReserved} - ${r.quantity}` }
          : {
              stockReserved: sql`${productVariant.stockReserved} - ${r.quantity}`,
              stockOnHand: sql`${productVariant.stockOnHand} - ${r.quantity}`,
            },
      )
      .where(eq(productVariant.id, r.variantId));
    await tx.update(inventoryReservation).set({ status: to }).where(eq(inventoryReservation.id, r.id));
  }
  return active.length;
}

export const releaseReservation = (tx: Tx, orderId: string) => settleReservations(tx, orderId, "released");
export const commitReservation = (tx: Tx, orderId: string) => settleReservations(tx, orderId, "committed");

// ───────────── image renditions (worker) ─────────────

export const IMAGE_WIDTHS = [320, 640, 1080] as const;

/** Creates AVIF and WebP renditions at several widths for fast mobile pages (LCP). */
export async function processImage(storeId: string, imageId: string) {
  const sharp = (await import("sharp")).default;
  const img = await withStore(storeId, async (tx) => (await tx.select().from(productImage).where(eq(productImage.id, imageId)))[0]);
  if (!img) return null;
  const original = await storage().get("public", img.originalKey);
  const renditions: Record<string, string> = {};
  const base = img.originalKey.replace(/\.orig$/, "");
  for (const w of IMAGE_WIDTHS) {
    for (const fmt of ["avif", "webp"] as const) {
      const out = await sharp(original).rotate().resize({ width: w, withoutEnlargement: true })[fmt]({ quality: fmt === "avif" ? 50 : 75 }).toBuffer();
      const key = `${base}.w${w}.${fmt}`;
      await storage().put("public", key, out, `image/${fmt}`);
      renditions[`w${w}.${fmt}`] = key;
    }
  }
  await withStore(storeId, (tx) => tx.update(productImage).set({ renditions }).where(eq(productImage.id, imageId)));
  return renditions;
}
