/**
 * Shipping: rates, labels and tracking through a carrier aggregator (Torod;
 * sandbox until credentials exist), or manual shipping when no aggregator is
 * connected. Tracking updates move the order's fulfillment state machine.
 */
import { enqueueOrderEvent } from "../messaging/order-events";
import { and, eq, inArray, lt, or, isNull, sql } from "drizzle-orm";
import { platformDb, withStore, type Tx } from "@/db/client";
import { order, orderLine, productVariant, shipment, shippingConnection, type PickupAddress } from "@/db/schema";
import { openSecret, sealSecret } from "@/lib/crypto";
import { AppError, notFound } from "@/lib/errors";
import { recordTransition } from "@/lib/state";
import { assertPermission } from "../auth";
import type { Actor } from "../catalog";
import { audit } from "../tenancy";
import type { Parcel, Rate, ShippingProvider, ShippingSecrets, TrackingStatus } from "./provider";
import { sandboxCarrier } from "./sandbox";
import { torod } from "./torod";

const PROVIDERS: Record<string, ShippingProvider> = { sandbox: sandboxCarrier, torod };
export const shippingProvider = (name: string) => {
  const p = PROVIDERS[name];
  if (!p) throw new Error(`unknown shipping provider ${name}`);
  return p;
};

const DEFAULT_ITEM_GRAMS = 500;
const RANK: Record<TrackingStatus, number> = { label_created: 0, in_transit: 1, delivered: 2, returned: 2 };

export async function saveShippingConnection(
  actor: Actor,
  input: { provider: "sandbox" | "torod"; mode: "test" | "live"; clientId?: string; clientSecret?: string; webhookSecret?: string; warehouseRef?: string; pickup: PickupAddress },
) {
  assertPermission(actor, "settings.store");
  return withStore(actor.storeId, async (tx) => {
    const values = {
      mode: input.mode,
      clientIdEnc: input.clientId ? sealSecret(input.clientId) : null,
      clientSecretEnc: input.clientSecret ? sealSecret(input.clientSecret) : null,
      webhookSecretEnc: input.webhookSecret ? sealSecret(input.webhookSecret) : null,
      warehouseRef: input.warehouseRef ?? null,
      pickup: input.pickup,
      active: true,
    };
    await tx
      .insert(shippingConnection)
      .values({ storeId: actor.storeId, provider: input.provider, ...values })
      .onConflictDoUpdate({ target: [shippingConnection.storeId, shippingConnection.provider], set: values });
    // One active aggregator per store.
    await tx.update(shippingConnection).set({ active: false }).where(sql`${shippingConnection.provider} <> ${input.provider}`);
    await audit(tx, actor.storeId, actor.accountId, "shipping_connection.saved", input.provider, { mode: input.mode });
  });
}

async function loadConnection(tx: Tx, provider?: string): Promise<ShippingSecrets | null> {
  const [c] = await tx
    .select()
    .from(shippingConnection)
    .where(and(eq(shippingConnection.active, true), provider ? eq(shippingConnection.provider, provider) : undefined));
  if (!c) return null;
  const open = (v: string | null) => (v ? openSecret(v) : null);
  return {
    provider: c.provider,
    mode: c.mode,
    clientId: open(c.clientIdEnc),
    clientSecret: open(c.clientSecretEnc),
    webhookSecret: open(c.webhookSecretEnc),
    warehouseRef: c.warehouseRef,
    pickup: c.pickup,
  };
}

async function shippableOrder(tx: Tx, orderId: string) {
  const [o] = await tx.select().from(order).where(eq(order.id, orderId)).for("update");
  if (!o) throw notFound("الطلب");
  if (o.status !== "paid" && o.status !== "partially_refunded" && o.status !== "awaiting_cod") throw new AppError("not_paid", "لا يُشحن طلب غير مدفوع", 409);
  if (!o.shippingAddress) throw new AppError("no_address", "الطلب بلا عنوان توصيل", 409);
  const lines = await tx
    .select({ qty: orderLine.quantity, type: orderLine.productType, weight: productVariant.weightGrams, total: orderLine.lineTotalHalalas })
    .from(orderLine)
    .leftJoin(productVariant, eq(productVariant.id, orderLine.variantId))
    .where(eq(orderLine.orderId, orderId));
  const physical = lines.filter((l) => l.type === "physical");
  if (physical.length === 0) throw new AppError("nothing_to_ship", "الطلب لا يحتوي منتجات عينية", 409);
  const parcel: Parcel = {
    weightGrams: physical.reduce((s, l) => s + (l.weight ?? DEFAULT_ITEM_GRAMS) * l.qty, 0),
    valueHalalas: physical.reduce((s, l) => s + l.total, 0),
    pieces: physical.reduce((s, l) => s + l.qty, 0),
  };
  const destination = { ...o.shippingAddress, name: o.contactName ?? "العميل", phone: o.contactPhone ?? "" };
  return { o, parcel, destination };
}

export async function shippingRates(actor: Actor, orderId: string): Promise<{ provider: string | null; rates: Rate[] }> {
  assertPermission(actor, "orders.fulfill");
  const { conn, parcel, destination } = await withStore(actor.storeId, async (tx) => ({ conn: await loadConnection(tx), ...(await shippableOrder(tx, orderId)) }));
  if (!conn) return { provider: null, rates: [] };
  return { provider: conn.provider, rates: await shippingProvider(conn.provider).rates(conn, { destination, parcel }) };
}

async function startShipment(tx: Tx, storeId: string, o: typeof order.$inferSelect, data: Omit<typeof shipment.$inferInsert, "storeId" | "orderId">, actorId: string) {
  const [s] = await tx.insert(shipment).values({ storeId, orderId: o.id, ...data }).returning();
  if (o.fulfillmentStatus === "unfulfilled") {
    await tx.update(order).set({ fulfillmentStatus: "label_created" }).where(eq(order.id, o.id));
    await recordTransition(tx, { storeId, machine: "fulfillment", entityId: o.id, from: "unfulfilled", to: "label_created", reason: `shipment:${data.carrier}`, source: `user:${actorId}` });
  }
  await audit(tx, storeId, actorId, "shipment.created", o.id, { carrier: data.carrier, tracking: data.trackingNumber });
  await enqueueOrderEvent(tx, storeId, o.id, "shipped");
  return s!;
}

async function assertNoOpenShipment(tx: Tx, orderId: string) {
  const open = await tx
    .select({ id: shipment.id })
    .from(shipment)
    .where(and(eq(shipment.orderId, orderId), inArray(shipment.status, ["label_created", "in_transit", "delivered"])));
  if (open.length) throw new AppError("already_shipped", "للطلب بوليصة شحن قائمة", 409);
}

/**
 * Buys a label at the chosen rate. The order row stays locked during the
 * provider call so a double click cannot create two labels.
 */
export async function createShipment(actor: Actor, orderId: string, rateId: string) {
  assertPermission(actor, "orders.fulfill");
  return withStore(actor.storeId, async (tx) => {
    const { o, parcel, destination } = await shippableOrder(tx, orderId);
    await assertNoOpenShipment(tx, orderId);
    const conn = await loadConnection(tx);
    if (!conn) throw new AppError("no_carrier", "لم يُربط مزود الشحن، استخدم الشحن اليدوي", 409);
    const r = await shippingProvider(conn.provider).createShipment(conn, { orderRef: `${o.number}`, rateId, destination, parcel, description: `طلب ${o.number}` });
    return startShipment(tx, actor.storeId, o, { provider: conn.provider, carrier: r.carrier, providerRef: r.providerRef, trackingNumber: r.trackingNumber, labelUrl: r.labelUrl, costHalalas: r.costHalalas }, actor.accountId);
  });
}

/** Fallback when no aggregator is connected: staff ship themselves and enter the tracking number. */
export async function createManualShipment(actor: Actor, orderId: string, input: { carrier: string; trackingNumber: string; costHalalas?: number }) {
  assertPermission(actor, "orders.fulfill");
  if (!input.carrier.trim() || !input.trackingNumber.trim()) throw new AppError("bad_input", "أدخل اسم شركة الشحن ورقم التتبع");
  return withStore(actor.storeId, async (tx) => {
    const { o } = await shippableOrder(tx, orderId);
    await assertNoOpenShipment(tx, orderId);
    return startShipment(tx, actor.storeId, o, { provider: "manual", carrier: input.carrier.trim(), trackingNumber: input.trackingNumber.trim(), costHalalas: input.costHalalas ?? 0 }, actor.accountId);
  });
}

/**
 * Applies a tracking status. Statuses only move forward; a jump from
 * label_created to delivered records the in_transit step too.
 */
export async function applyTracking(storeId: string, shipmentId: string, status: TrackingStatus, source: string) {
  return withStore(storeId, async (tx) => {
    const [s] = await tx.select().from(shipment).where(eq(shipment.id, shipmentId)).for("update");
    if (!s || s.status === "cancelled") return "ignored";
    if (RANK[status] <= RANK[s.status as TrackingStatus]) {
      await tx.update(shipment).set({ lastEventAt: new Date() }).where(eq(shipment.id, s.id));
      return "noop";
    }
    await tx.update(shipment).set({ status, lastEventAt: new Date() }).where(eq(shipment.id, s.id));
    const [o] = await tx.select().from(order).where(eq(order.id, s.orderId)).for("update");
    let from = o!.fulfillmentStatus as string;
    const path: string[] = [];
    if (from === "label_created" && status !== "label_created") path.push("in_transit");
    if (status === "delivered" || status === "returned") path.push(status);
    for (const to of path) {
      if (to === from) continue;
      await recordTransition(tx, { storeId, machine: "fulfillment", entityId: o!.id, from, to, reason: `tracking:${s.trackingNumber}`, source });
      from = to;
    }
    if (path.includes("delivered")) await enqueueOrderEvent(tx, storeId, o!.id, "delivered");
    if (path.length) await tx.update(order).set({ fulfillmentStatus: from as typeof order.$inferSelect.fulfillmentStatus }).where(eq(order.id, o!.id));
    return status;
  });
}

export async function handleShippingWebhook(storeId: string, provider: string, raw: string, headers: Headers) {
  const conn = await withStore(storeId, (tx) => loadConnection(tx, provider));
  if (!conn) return { status: 404, outcome: "no_connection" };
  const evt = shippingProvider(provider).verifyWebhook(conn, raw, headers);
  if (!evt) return { status: 401, outcome: "bad_signature" };
  const [s] = await withStore(storeId, (tx) =>
    tx.select().from(shipment).where(and(eq(shipment.provider, provider), eq(shipment.trackingNumber, evt.trackingNumber))),
  );
  if (!s) return { status: 200, outcome: "unmatched" };
  return { status: 200, outcome: await applyTracking(storeId, s.id, evt.status, "webhook") };
}

/** Worker sweep: polls aggregator shipments with no event in the last 30 minutes. */
export async function pollShipments(now = Date.now()) {
  const stale = new Date(now - 30 * 60_000);
  const open = await platformDb()
    .select({ id: shipment.id, storeId: shipment.storeId, provider: shipment.provider, trackingNumber: shipment.trackingNumber, providerRef: shipment.providerRef })
    .from(shipment)
    .where(and(inArray(shipment.status, ["label_created", "in_transit"]), sql`${shipment.provider} <> 'manual'`, or(isNull(shipment.lastEventAt), lt(shipment.lastEventAt, stale))))
    .limit(200);
  let updated = 0;
  for (const s of open) {
    try {
      const conn = await withStore(s.storeId, (tx) => loadConnection(tx, s.provider));
      if (!conn) continue;
      const t = await shippingProvider(s.provider).track(conn, { trackingNumber: s.trackingNumber, providerRef: s.providerRef }, now);
      const r = await applyTracking(s.storeId, s.id, t.status, "poll");
      if (r !== "noop" && r !== "ignored") updated++;
    } catch (e) {
      console.warn("[shipping] poll failed", s.id, (e as Error).message);
    }
  }
  return { checked: open.length, updated };
}

export async function listShipments(storeId: string, orderId: string) {
  return withStore(storeId, (tx) => tx.select().from(shipment).where(eq(shipment.orderId, orderId)));
}

export async function hasShippingConnection(storeId: string) {
  return withStore(storeId, async (tx) => (await loadConnection(tx)) != null);
}
