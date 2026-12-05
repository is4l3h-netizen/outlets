/**
 * Cash on delivery (الدفع عند الاستلام).
 *
 * Off by default. When the store turns it on, physical-only carts under the
 * store's cap can choose it after the customer proves the phone number with a
 * one-time code. The order is confirmed at once (stock taken), shipped like a
 * paid order, and becomes "paid" when the store records the cash as collected.
 * A refused or cancelled order returns its stock.
 */
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { withStore } from "@/db/client";
import { inventoryReservation, order, productVariant, store, type CodSettings } from "@/db/schema";
import { AppError, notFound } from "@/lib/errors";
import { recordTransition } from "@/lib/state";
import { assertPermission } from "../auth";
import type { Actor } from "../catalog";
import { audit } from "../tenancy";

const settingsInput = z.object({
  enabled: z.boolean(),
  feeHalalas: z.number().int().min(0).max(10_000),
  maxHalalas: z.number().int().min(1_000).max(5_000_000),
});

export async function getCodSettings(storeId: string): Promise<CodSettings> {
  const [s] = await withStore(storeId, (tx) => tx.select({ cod: store.cod }).from(store).where(eq(store.id, storeId)));
  return s?.cod ?? { enabled: false, feeHalalas: 0, maxHalalas: 200000 };
}

export async function saveCodSettings(actor: Actor, raw: z.input<typeof settingsInput>) {
  assertPermission(actor, "settings.store");
  const cod = settingsInput.parse(raw);
  await withStore(actor.storeId, async (tx) => {
    await tx.update(store).set({ cod }).where(eq(store.id, actor.storeId));
    await audit(tx, actor.storeId, actor.accountId, "cod.settings_saved", actor.storeId, cod);
  });
  return cod;
}

/** The courier handed over the cash: the order becomes paid. */
export async function markCodCollected(actor: Actor, orderId: string) {
  assertPermission(actor, "orders.fulfill");
  await withStore(actor.storeId, async (tx) => {
    const [o] = await tx.select().from(order).where(eq(order.id, orderId)).for("update");
    if (!o) throw notFound("الطلب");
    if (o.status !== "awaiting_cod") throw new AppError("not_cod", "هذا الطلب لا ينتظر تحصيل المبلغ", 409);
    await tx.update(order).set({ status: "paid", paidAt: new Date() }).where(eq(order.id, o.id));
    await recordTransition(tx, { storeId: actor.storeId, machine: "order", entityId: o.id, from: "awaiting_cod", to: "paid", reason: "cod_collected", source: "admin" });
    await audit(tx, actor.storeId, actor.accountId, "cod.collected", o.id, { totalHalalas: o.totalHalalas });
  });
}

/** Customer cancelled or refused at the door: the order is cancelled and its stock returns. */
export async function cancelCodOrder(actor: Actor, orderId: string, reason: string) {
  assertPermission(actor, "orders.fulfill");
  const why = reason.trim().slice(0, 200) || "cancelled";
  await withStore(actor.storeId, async (tx) => {
    const [o] = await tx.select().from(order).where(eq(order.id, orderId)).for("update");
    if (!o) throw notFound("الطلب");
    if (o.status !== "awaiting_cod") throw new AppError("not_cod", "لا يمكن إلغاء هذا الطلب من هنا", 409);
    const taken = await tx
      .select()
      .from(inventoryReservation)
      .where(and(eq(inventoryReservation.orderId, o.id), eq(inventoryReservation.status, "committed")))
      .for("update");
    for (const r of taken) {
      await tx.update(productVariant).set({ stockOnHand: sql`${productVariant.stockOnHand} + ${r.quantity}` }).where(eq(productVariant.id, r.variantId));
      await tx.update(inventoryReservation).set({ status: "released" }).where(eq(inventoryReservation.id, r.id));
    }
    await tx.update(order).set({ status: "cancelled" }).where(eq(order.id, o.id));
    await recordTransition(tx, { storeId: actor.storeId, machine: "order", entityId: o.id, from: "awaiting_cod", to: "cancelled", reason: `cod_cancelled: ${why}`, source: "admin" });
    await audit(tx, actor.storeId, actor.accountId, "cod.cancelled", o.id, { reason: why });
  });
}
