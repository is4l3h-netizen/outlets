/**
 * Order notifications. A business change enqueues one "order_event" job in its
 * own transaction; the job turns it into individual messages:
 *   placed    → customer (email + SMS) and the store's staff (email)
 *   shipped   → customer (email + SMS, with carrier and tracking number)
 *   delivered → customer (email)
 * Every message has a dedupe key, so retries and duplicate events send once.
 */
import { and, eq, inArray, ne } from "drizzle-orm";
import { platformDb, withStore, type Tx } from "@/db/client";
import { account, membership, order, orderLine, shipment, store } from "@/db/schema";
import { enqueue, QUEUES } from "@/lib/queue";
import { formatSar } from "@/lib/money";
import { env } from "@/lib/env";
import { queueMessage } from "./index";

export type OrderEvent = "placed" | "shipped" | "delivered";

/** Staff roles that hear about new orders by email. */
const NOTIFY_ROLES = ["owner", "manager", "orders"] as const;

/** Call inside the transaction that made the change. */
export async function enqueueOrderEvent(tx: Tx, storeId: string, orderId: string, event: OrderEvent) {
  await enqueue(tx, QUEUES.sendMessage, { storeId, kind: "order_event", orderId, event }, { singletonKey: `order-event:${orderId}:${event}` });
}

const orderLink = async (storeId: string, slug: string, orderId: string) => {
  const { orderAccessToken, storeBaseUrl } = await import("../fulfillment");
  return `${storeBaseUrl(slug)}/orders/${orderAccessToken(storeId, orderId)}`;
};

async function staffEmails(storeId: string) {
  const rows = await platformDb()
    .select({ email: account.email })
    .from(membership)
    .innerJoin(account, eq(account.id, membership.accountId))
    .where(and(eq(membership.storeId, storeId), inArray(membership.role, [...NOTIFY_ROLES])));
  return [...new Set(rows.map((r) => r.email))];
}

/** Worker job: queues the messages for one order event. Returns how many were newly queued. */
export async function queueOrderMessages(storeId: string, orderId: string, event: OrderEvent): Promise<number> {
  const staff = event === "placed" ? await staffEmails(storeId) : [];
  return withStore(storeId, async (tx) => {
    const [row] = await tx.select({ o: order, s: store }).from(order).innerJoin(store, eq(store.id, order.storeId)).where(eq(order.id, orderId));
    if (!row || row.o.kind !== "purchase") return 0;
    const { o, s } = row;
    const lines = await tx.select().from(orderLine).where(eq(orderLine.orderId, orderId));
    const vars: Record<string, unknown> = {
      storeName: s.name.ar,
      orderNumber: o.number,
      customerName: o.contactName ?? "",
      total: formatSar(o.totalHalalas),
      cod: o.paymentMethod === "cod",
      items: lines.map((l) => ({ title: l.title.ar, quantity: l.quantity, total: formatSar(l.lineTotalHalalas) })),
      orderUrl: await orderLink(storeId, s.slug, orderId),
    };
    if (event === "shipped") {
      const [sh] = await tx
        .select()
        .from(shipment)
        .where(and(eq(shipment.orderId, orderId), ne(shipment.status, "cancelled")))
        .orderBy(shipment.createdAt)
        .limit(1);
      vars.carrier = sh?.carrier ?? "";
      vars.trackingNumber = sh?.trackingNumber ?? "";
    }
    const template = `order_${event}`;
    let queued = 0;
    const q = async (channel: "email" | "sms", to: string | null | undefined, tpl: string, key: string, extra: Record<string, unknown> = {}) => {
      if (!to) return;
      if (await queueMessage(tx, { storeId, channel, to, template: tpl, purpose: "transactional", vars: { ...vars, ...extra }, dedupeKey: key })) queued++;
    };
    await q("email", o.contactEmail, template, `${template}:email:${orderId}`);
    if (event !== "delivered") await q("sms", o.contactPhone, template, `${template}:sms:${orderId}`);
    if (event === "placed") {
      const adminUrl = `${env().PLATFORM_URL}/admin/orders/${orderId}`;
      for (const email of staff) await q("email", email, "order_new_staff", `order_new_staff:${orderId}:${email}`, { adminUrl, phone: o.contactPhone ?? "" });
    }
    return queued;
  });
}
