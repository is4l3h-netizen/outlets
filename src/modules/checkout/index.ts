/**
 * Guest checkout: quote → createOrder (idempotent, reserves stock for 15
 * minutes) → payment (payments module) → resume link valid 24 hours.
 */
import { enqueueOrderEvent } from "../messaging/order-events";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { withStore, type Tx } from "@/db/client";
import { customer, order, orderLine, product, productVariant, store, type Address, type ConsentState } from "@/db/schema";
import { AppError, notFound } from "@/lib/errors";
import { randomToken, sha256 } from "@/lib/crypto";
import { vatIncluded } from "@/lib/money";
import { enqueue, QUEUES } from "@/lib/queue";
import { recordTransition } from "@/lib/state";
import { availableQty, commitReservation, releaseReservation, reserveStock, RESERVATION_MINUTES } from "../catalog";

export const cartSchema = z
  .array(z.object({ variantId: z.string().uuid(), quantity: z.number().int().min(1).max(20) }))
  .min(1)
  .max(30);
export type Cart = z.infer<typeof cartSchema>;

export type PaymentMethod = "mada" | "card" | "applepay" | "bnpl" | "cod";

export type Quote = {
  lines: {
    variantId: string;
    productType: "physical" | "digital";
    title: { ar: string; en?: string };
    sku: string;
    unitPriceHalalas: number;
    quantity: number;
    lineTotalHalalas: number;
    available: number;
  }[];
  subtotalHalalas: number;
  shippingHalalas: number;
  vatHalalas: number;
  totalHalalas: number;
  requiresShipping: boolean;
  hasDigital: boolean;
  /** BNPL and cash on delivery are never offered when the cart holds a digital product. */
  paymentMethods: PaymentMethod[];
  /** Cash on delivery for this cart: the store allows it, the cart is physical only and under the cap. */
  cod: { available: boolean; feeHalalas: number; totalHalalas: number };
};

/** Merges duplicate lines so a variant appears once. */
function normalizeCart(cart: Cart): Cart {
  const m = new Map<string, number>();
  for (const l of cart) m.set(l.variantId, (m.get(l.variantId) ?? 0) + l.quantity);
  return [...m].map(([variantId, quantity]) => ({ variantId, quantity }));
}

export async function quoteTx(tx: Tx, storeId: string, rawCart: Cart): Promise<Quote> {
  const cart = normalizeCart(cartSchema.parse(rawCart));
  const [s] = await tx.select().from(store).where(eq(store.id, storeId));
  if (!s) throw notFound("المتجر");
  if (s.kind === "charity") throw new AppError("no_cart", "متجر الجمعية لا يقبل سلة شراء");
  const rows = await tx
    .select({ v: productVariant, p: product })
    .from(productVariant)
    .innerJoin(product, eq(product.id, productVariant.productId))
    .where(and(inArray(productVariant.id, cart.map((c) => c.variantId)), eq(product.status, "active")));
  const lines = cart.map((c) => {
    const row = rows.find((r) => r.v.id === c.variantId);
    if (!row) throw new AppError("unavailable", "أحد المنتجات لم يعد متاحًا", 409);
    const suffix = row.v.optionValues.length ? ` (${row.v.optionValues.join(" / ")})` : "";
    return {
      variantId: row.v.id,
      productType: row.p.type,
      title: { ar: row.p.title.ar + suffix, en: row.p.title.en ? row.p.title.en + suffix : undefined },
      sku: row.v.sku,
      unitPriceHalalas: row.v.priceHalalas,
      quantity: c.quantity,
      lineTotalHalalas: row.v.priceHalalas * c.quantity,
      available: availableQty(row.v),
    };
  });
  const subtotal = lines.reduce((a, l) => a + l.lineTotalHalalas, 0);
  const requiresShipping = lines.some((l) => l.productType === "physical");
  const hasDigital = lines.some((l) => l.productType === "digital");
  const shipping = requiresShipping ? s.flatShippingHalalas : 0;
  const total = subtotal + shipping;
  const methods: PaymentMethod[] = ["mada", "card", "applepay"];
  const codFee = s.cod?.feeHalalas ?? 0;
  const codAvailable = Boolean(s.cod?.enabled) && requiresShipping && !hasDigital && total + codFee <= (s.cod?.maxHalalas ?? 0);
  if (!hasDigital) methods.push("bnpl");
  if (codAvailable) methods.push("cod");
  return {
    lines,
    subtotalHalalas: subtotal,
    shippingHalalas: shipping,
    vatHalalas: vatIncluded(total, s.vatRateBp),
    totalHalalas: total,
    requiresShipping,
    hasDigital,
    paymentMethods: methods,
    cod: { available: codAvailable, feeHalalas: codFee, totalHalalas: total + codFee },
  };
}

export const quote = (storeId: string, cart: Cart) => withStore(storeId, (tx) => quoteTx(tx, storeId, cart));

export const checkoutSchema = z.object({
  cart: cartSchema,
  phone: z.string().regex(/^(?:\+?966|0)?5\d{8}$/, "رقم الجوال غير صحيح"),
  name: z.string().min(2).max(100).optional(),
  email: z.string().email().optional(),
  address: z
    .object({
      shortAddress: z.string().regex(/^[A-Z]{4}\d{4}$/).optional(),
      city: z.string().min(2),
      district: z.string().optional(),
      street: z.string().optional(),
      details: z.string().optional(),
      buildingNumber: z.string().regex(/^\d{4}$/).optional(),
      postCode: z.string().regex(/^\d{5}$/).optional(),
      lat: z.number().min(16).max(32.3).optional(),
      lng: z.number().min(34.4).max(55.7).optional(),
    })
    .refine((a) => (a.lat == null) === (a.lng == null), "lat and lng go together")
    .optional(),
  consent: z.object({ analytics: z.boolean(), ads: z.boolean() }).default({ analytics: false, ads: false }),
  paymentMethod: z.enum(["online", "cod"]).default("online"),
});
export type CheckoutInput = z.input<typeof checkoutSchema>;

export function normalizePhone(p: string) {
  const digits = p.replace(/\D/g, "");
  const local = digits.replace(/^(966|0)/, "");
  return `+966${local}`;
}

export async function nextOrderNumber(tx: Tx, storeId: string) {
  const rows = await tx.execute<{ order_seq: number }>(
    sql`update store set order_seq = order_seq + 1 where id = ${storeId} returning order_seq`,
  );
  return rows[0]!.order_seq;
}

export async function upsertCustomer(tx: Tx, storeId: string, c: { phone: string; email?: string; name?: string }) {
  const [row] = await tx
    .insert(customer)
    .values({ storeId, phone: c.phone, email: c.email, name: c.name })
    .onConflictDoUpdate({
      target: [customer.storeId, customer.phone],
      set: { email: sql`coalesce(excluded.email, ${customer.email})`, name: sql`coalesce(excluded.name, ${customer.name})` },
    })
    .returning();
  return row!;
}

export type CreatedOrder = {
  orderId: string;
  number: number;
  totalHalalas: number;
  resumeToken: string | null;
  existing: boolean;
  paymentMethod: "online" | "cod";
};

/**
 * Creates the order on the first press of "Pay". The same idempotency key
 * always returns the first order. Totals include VAT and shipping before payment.
 */
export async function createOrder(
  storeId: string,
  raw: CheckoutInput,
  idempotencyKey: string,
  /** Phone of the signed-in customer (verified by a one-time code); required for cash on delivery. */
  opts: { verifiedPhone?: string } = {},
): Promise<CreatedOrder> {
  const input = checkoutSchema.parse(raw);
  const cod = input.paymentMethod === "cod";
  if (!idempotencyKey || idempotencyKey.length < 8) throw new AppError("idem", "مفتاح الطلب مفقود");
  try {
    return await withStore(storeId, async (tx) => {
      const [existing] = await tx.select().from(order).where(eq(order.idempotencyKey, idempotencyKey));
      if (existing) return { orderId: existing.id, number: existing.number, totalHalalas: existing.totalHalalas, resumeToken: null, existing: true, paymentMethod: existing.paymentMethod };

      const q = await quoteTx(tx, storeId, input.cart);
      if (q.requiresShipping && !input.address) throw new AppError("address_required", "عنوان التوصيل مطلوب");
      if (q.hasDigital && !input.email) throw new AppError("email_required", "البريد الإلكتروني مطلوب لتسليم المنتج الرقمي");

      const phone = normalizePhone(input.phone);
      if (cod) {
        if (!q.cod.available) throw new AppError("cod_unavailable", "الدفع عند الاستلام غير متاح لهذا الطلب");
        // A code sent to the phone proves the number is real before goods leave the store.
        if (!opts.verifiedPhone || normalizePhone(opts.verifiedPhone) !== phone) throw new AppError("cod_verify", "تحقق من رقم جوالك أولًا لاختيار الدفع عند الاستلام");
      }
      const codFee = cod ? q.cod.feeHalalas : 0;
      const total = q.totalHalalas + codFee;
      const [st] = await tx.select({ vatRateBp: store.vatRateBp }).from(store).where(eq(store.id, storeId));
      const cust = await upsertCustomer(tx, storeId, { phone, email: input.email, name: input.name });
      const number = await nextOrderNumber(tx, storeId);
      const resumeToken = randomToken();
      const expiresAt = new Date(Date.now() + RESERVATION_MINUTES * 60_000);
      const consent: ConsentState = { ...input.consent, at: new Date().toISOString() };

      const [o] = await tx
        .insert(order)
        .values({
          storeId,
          number,
          kind: "purchase",
          subtotalHalalas: q.subtotalHalalas,
          shippingHalalas: q.shippingHalalas,
          vatHalalas: cod ? vatIncluded(total, st!.vatRateBp) : q.vatHalalas,
          totalHalalas: total,
          paymentMethod: cod ? "cod" : "online",
          codFeeHalalas: codFee,
          status: cod ? "awaiting_cod" : "pending_payment",
          customerId: cust.id,
          contactPhone: phone,
          contactEmail: input.email,
          contactName: input.name,
          shippingAddress: (input.address as Address | undefined) ?? null,
          consent,
          idempotencyKey,
          resumeTokenHash: sha256(resumeToken),
          resumeExpiresAt: new Date(Date.now() + 24 * 3600_000),
          reservationExpiresAt: expiresAt,
          fulfillmentStatus: "unfulfilled",
        })
        .returning();
      await tx.insert(orderLine).values(
        q.lines.map((l) => ({
          storeId,
          orderId: o!.id,
          variantId: l.variantId,
          productType: l.productType,
          title: l.title,
          sku: l.sku,
          unitPriceHalalas: l.unitPriceHalalas,
          quantity: l.quantity,
          lineTotalHalalas: l.lineTotalHalalas,
        })),
      );
      // Lock variants in a fixed order so concurrent multi-line carts cannot deadlock.
      for (const l of [...q.lines].sort((a, b) => a.variantId.localeCompare(b.variantId))) {
        await reserveStock(tx, storeId, l.variantId, l.quantity, o!.id, expiresAt);
      }
      if (cod) {
        // Confirmed now: stock is taken for good and the store prepares the shipment.
        await commitReservation(tx, o!.id);
        await recordTransition(tx, { storeId, machine: "order", entityId: o!.id, from: null, to: "awaiting_cod", reason: "cod_confirmed", source: "checkout" });
        await enqueueOrderEvent(tx, storeId, o!.id, "placed");
        return { orderId: o!.id, number, totalHalalas: total, resumeToken: null, existing: false, paymentMethod: "cod" as const };
      }
      await recordTransition(tx, { storeId, machine: "order", entityId: o!.id, from: null, to: "pending_payment", reason: "created", source: "checkout" });
      await enqueue(tx, QUEUES.expireReservation, { storeId, orderId: o!.id }, { startAfter: expiresAt, singletonKey: `expire:${o!.id}` });
      return { orderId: o!.id, number, totalHalalas: q.totalHalalas, resumeToken, existing: false, paymentMethod: "online" as const };
    });
  } catch (e) {
    // Two concurrent requests with the same key: the loser returns the winner's order.
    if (isUniqueViolation(e, "order_store_idem")) {
      return withStore(storeId, async (tx) => {
        const [o] = await tx.select().from(order).where(eq(order.idempotencyKey, idempotencyKey));
        return { orderId: o!.id, number: o!.number, totalHalalas: o!.totalHalalas, resumeToken: null, existing: true, paymentMethod: o!.paymentMethod };
      });
    }
    throw e;
  }
}

export function isUniqueViolation(e: unknown, constraint?: string): boolean {
  let err = e as { code?: string; constraint_name?: string; cause?: unknown } | undefined;
  for (let i = 0; i < 3 && err; i++) {
    if (err.code === "23505" && (!constraint || err.constraint_name === constraint)) return true;
    err = err.cause as typeof err;
  }
  return false;
}

/** Releases stock of an unpaid order whose 15-minute hold has passed. */
export async function expireOrder(storeId: string, orderId: string, now = new Date()) {
  return withStore(storeId, async (tx) => {
    const [o] = await tx.select().from(order).where(eq(order.id, orderId)).for("update");
    if (!o || o.status !== "pending_payment") return "skipped";
    if (o.reservationExpiresAt && o.reservationExpiresAt > now) return "not_due";
    await releaseReservation(tx, orderId);
    await tx.update(order).set({ status: "expired" }).where(eq(order.id, orderId));
    await recordTransition(tx, { storeId, machine: "order", entityId: orderId, from: "pending_payment", to: "expired", reason: "reservation_timeout", source: "system" });
    return "expired";
  });
}

/** Finds the order behind a resume link (valid 24 hours). */
export async function resumeOrder(storeId: string, token: string) {
  return withStore(storeId, async (tx) => {
    const [o] = await tx.select().from(order).where(eq(order.resumeTokenHash, sha256(token)));
    if (!o || !o.resumeExpiresAt || o.resumeExpiresAt < new Date()) return null;
    const lines = await tx.select().from(orderLine).where(eq(orderLine.orderId, o.id));
    return { order: o, lines };
  });
}

export async function getOrder(storeId: string, orderId: string) {
  return withStore(storeId, async (tx) => {
    const [o] = await tx.select().from(order).where(eq(order.id, orderId));
    if (!o) return null;
    const lines = await tx.select().from(orderLine).where(eq(orderLine.orderId, o.id));
    return { order: o, lines };
  });
}
