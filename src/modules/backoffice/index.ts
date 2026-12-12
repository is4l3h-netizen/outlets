/** Read models for the store dashboard; every function checks the caller's permission. */
import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { platformDb, withStore } from "@/db/client";
import { account, auditLog, membership, order, orderLine, paymentAttempt, paymentConnection, product, refund, stateTransition } from "@/db/schema";
import { assertPermission } from "../auth";
import type { Actor } from "../catalog";
import { notFound } from "@/lib/errors";

export async function dashboardSummary(actor: Actor) {
  return withStore(actor.storeId, async (tx) => {
    const since = new Date();
    since.setHours(0, 0, 0, 0);
    const [today] = await tx
      .select({ n: sql<number>`count(*)::int`, total: sql<number>`coalesce(sum(${order.totalHalalas}),0)::int` })
      .from(order)
      .where(and(gte(order.paidAt, since), inArray(order.status, ["paid", "partially_refunded"])));
    const [toFulfill] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(order)
      .where(and(eq(order.status, "paid"), eq(order.fulfillmentStatus, "unfulfilled")));
    const [conn] = await tx.select({ mode: paymentConnection.mode }).from(paymentConnection);
    // Paid sales per day for the last 7 days, in Riyadh time (oldest first, missing days filled with 0).
    const days = await tx.execute<{ d: string; n: number; total: number }>(sql`
      select to_char(g.d, 'YYYY-MM-DD') as d, coalesce(count(o.id), 0)::int as n, coalesce(sum(o.total_halalas), 0)::int as total
      from generate_series((now() at time zone 'Asia/Riyadh')::date - 6, (now() at time zone 'Asia/Riyadh')::date, interval '1 day') g(d)
      left join "order" o on (o.paid_at at time zone 'Asia/Riyadh')::date = g.d::date and o.status in ('paid', 'partially_refunded')
      group by g.d order by g.d`);
    const [products] = await tx
      .select({
        active: sql<number>`count(*) filter (where ${product.status} = 'active')::int`,
        total: sql<number>`count(*)::int`,
        noImage: sql<number>`count(*) filter (where ${product.status} = 'active' and not exists (select 1 from product_image i where i.product_id = ${product.id}))::int`,
      })
      .from(product);
    return {
      paidToday: today!.n,
      revenueToday: today!.total,
      toFulfill: toFulfill!.n,
      paymentMode: conn?.mode ?? null,
      last7: [...days].map((r) => ({ day: r.d, orders: Number(r.n), revenue: Number(r.total) })),
      products: products!,
    };
  });
}

export async function listOrders(actor: Actor, limit = 100) {
  assertPermission(actor, "orders.read");
  return withStore(actor.storeId, (tx) => tx.select().from(order).orderBy(desc(order.createdAt)).limit(limit));
}

export async function orderDetail(actor: Actor, orderId: string) {
  assertPermission(actor, "orders.read");
  return withStore(actor.storeId, async (tx) => {
    const [o] = await tx.select().from(order).where(eq(order.id, orderId));
    if (!o) throw notFound("الطلب");
    const [lines, attempts, refunds, transitions] = await Promise.all([
      tx.select().from(orderLine).where(eq(orderLine.orderId, orderId)),
      tx.select().from(paymentAttempt).where(eq(paymentAttempt.orderId, orderId)).orderBy(desc(paymentAttempt.createdAt)),
      tx.select().from(refund).where(eq(refund.orderId, orderId)).orderBy(desc(refund.createdAt)),
      tx
        .select()
        .from(stateTransition)
        .where(inArray(stateTransition.entityId, [orderId]))
        .orderBy(stateTransition.id),
    ]);
    return { order: o, lines, attempts, refunds, transitions };
  });
}

export async function listMembers(actor: Actor) {
  assertPermission(actor, "team.manage");
  const ms = await withStore(actor.storeId, (tx) => tx.select().from(membership));
  if (ms.length === 0) return [];
  const accounts = await platformDb()
    .select({ id: account.id, email: account.email, name: account.name, totp: account.totpEnabledAt })
    .from(account)
    .where(inArray(account.id, ms.map((m) => m.accountId)));
  return ms.map((m) => ({ ...m, account: accounts.find((a) => a.id === m.accountId)! }));
}

export async function auditTrail(actor: Actor, limit = 200) {
  assertPermission(actor, "audit.read");
  return withStore(actor.storeId, (tx) => tx.select().from(auditLog).orderBy(desc(auditLog.id)).limit(limit));
}
