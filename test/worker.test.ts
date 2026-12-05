/** Jobs are enqueued transactionally and the handlers are safe to repeat. */
import { describe, expect, it } from "vitest";
import { sql, eq } from "drizzle-orm";
import { appDb, withStore } from "@/db/client";
import { order } from "@/db/schema";
import { createOrder } from "@/modules/checkout";
import { handlers } from "@/worker/jobs";
import { checkoutBase, makePhysical, makeStore, uid } from "./helpers";

describe("worker", () => {
  it("createOrder enqueues its expiry job in the same transaction", async () => {
    const { actor, store } = await makeStore();
    const p = await makePhysical(actor, 1);
    const o = await createOrder(store.id, { ...checkoutBase, cart: [{ variantId: p.variants[0]!.id, quantity: 1 }] }, `k-${uid()}`);
    const jobs = await appDb().execute<{ n: number }>(sql`select count(*)::int n from pgboss.job where name = 'expire-reservation' and data->>'orderId' = ${o.orderId}`);
    expect(jobs[0]!.n).toBe(1);
  });

  it("a rolled-back order leaves no job behind", async () => {
    const { actor, store } = await makeStore();
    const p = await makePhysical(actor, 0);
    await expect(createOrder(store.id, { ...checkoutBase, cart: [{ variantId: p.variants[0]!.id, quantity: 1 }] }, `k-${uid()}`)).rejects.toThrow();
    const jobs = await appDb().execute<{ n: number }>(sql`select count(*)::int n from pgboss.job where name = 'expire-reservation' and data->>'storeId' = ${store.id}`);
    expect(jobs[0]!.n).toBe(0);
  });

  it("the sweep expires overdue orders whose job was lost", async () => {
    const { actor, store } = await makeStore();
    const p = await makePhysical(actor, 1);
    const o = await createOrder(store.id, { ...checkoutBase, cart: [{ variantId: p.variants[0]!.id, quantity: 1 }] }, `k-${uid()}`);
    await withStore(store.id, (tx) => tx.update(order).set({ reservationExpiresAt: new Date(Date.now() - 1000) }).where(eq(order.id, o.orderId)));
    await handlers.sweep();
    const [row] = await withStore(store.id, (tx) => tx.select().from(order).where(eq(order.id, o.orderId)));
    expect(row!.status).toBe("expired");
  });
});
