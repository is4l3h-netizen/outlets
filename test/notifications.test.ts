/**
 * Order notifications: paying an order (or confirming COD) notifies the customer
 * and the store's staff; shipping and delivery notify the customer. Each message
 * is queued once however often the event is replayed.
 */
import { describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { appDb, withStore } from "@/db/client";
import { outboundMessage } from "@/db/schema";
import { createOrder } from "@/modules/checkout";
import { handleWebhook, sandbox, startPayment } from "@/modules/payments";
import { createManualShipment, applyTracking } from "@/modules/shipping";
import { deliverMessage, setMessageDriver, type OutgoingMessage } from "@/modules/messaging";
import { queueOrderMessages } from "@/modules/messaging/order-events";
import { renderTemplate } from "@/modules/messaging/templates";
import { checkoutBase, makeMember, makePhysical, makeStore, uid, WEBHOOK_SECRET } from "./helpers";

const events = async (orderId: string) =>
  (
    await appDb().execute<{ event: string }>(
      sql`select data->>'event' as event from pgboss.job where name = 'send-message' and data->>'kind' = 'order_event' and data->>'orderId' = ${orderId} order by created_on`,
    )
  ).map((r) => r.event);
const messages = (storeId: string, orderId: string) =>
  withStore(storeId, (tx) => tx.select().from(outboundMessage).where(sql`${outboundMessage.dedupeKey} like ${"%" + orderId + "%"}`));

async function paidOrder() {
  const S = await makeStore();
  const staff = await makeMember(S.store.id, "orders");
  await makeMember(S.store.id, "marketer");
  const p = await makePhysical(S.actor, 5, 10000);
  const o = await createOrder(S.store.id, { ...checkoutBase, cart: [{ variantId: p.variants[0]!.id, quantity: 2 }] }, `k-${uid()}`);
  const pay = await startPayment(S.store.id, o.orderId, { successUrl: "http://x/s", backUrl: "http://x/b" });
  const invoice = pay.redirectUrl.split("/").pop()!;
  await sandbox.pay(invoice, "paid");
  await handleWebhook(S.store.id, "moyasar", await sandbox.webhookBody(invoice, { secretToken: WEBHOOK_SECRET }), new Headers());
  return { ...S, staff, o };
}

describe("order notifications", () => {
  it("paying an order queues one 'placed' event; it becomes customer email + SMS and staff emails", async () => {
    const { store, owner, staff, o } = await paidOrder();
    expect(await events(o.orderId)).toEqual(["placed"]);
    expect(await queueOrderMessages(store.id, o.orderId, "placed")).toBe(4);
    // Replaying the event queues nothing new.
    expect(await queueOrderMessages(store.id, o.orderId, "placed")).toBe(0);
    const ms = await messages(store.id, o.orderId);
    const to = ms.map((m) => `${m.channel}:${m.template}:${m.to}`).sort();
    expect(to).toEqual(
      [
        `email:order_placed:${checkoutBase.email}`,
        `sms:order_placed:+966551234567`,
        `email:order_new_staff:${owner.email}`,
        `email:order_new_staff:${staff.account.email}`,
      ].sort(),
    );
    // Marketers are not told about orders.
    expect(ms.some((m) => m.to.startsWith("marketer-"))).toBe(false);
  });

  it("shipping and delivery notify the customer once each", async () => {
    const { store, actor, o } = await paidOrder();
    const sh = await createManualShipment(actor, o.orderId, { carrier: "سمسا", trackingNumber: `T${uid()}` });
    expect(await events(o.orderId)).toEqual(["placed", "shipped"]);
    await applyTracking(store.id, sh.id, "delivered", "test");
    await applyTracking(store.id, sh.id, "delivered", "test");
    expect(await events(o.orderId)).toEqual(["placed", "shipped", "delivered"]);
    await queueOrderMessages(store.id, o.orderId, "shipped");
    await queueOrderMessages(store.id, o.orderId, "delivered");
    const ms = await messages(store.id, o.orderId);
    const shipped = ms.find((m) => m.template === "order_shipped" && m.channel === "email")!;
    expect(shipped.vars).toMatchObject({ carrier: "سمسا", trackingNumber: sh.trackingNumber });
    expect(ms.filter((m) => m.template === "order_delivered").map((m) => m.channel)).toEqual(["email"]);
  });

  it("delivery goes through the driver with the store's name as sender", async () => {
    const { store, o } = await paidOrder();
    await queueOrderMessages(store.id, o.orderId, "placed");
    const sent: OutgoingMessage[] = [];
    setMessageDriver({ send: async (m) => void sent.push(m) });
    try {
      const [m] = await withStore(store.id, (tx) =>
        tx.select().from(outboundMessage).where(eq(outboundMessage.dedupeKey, `order_placed:email:${o.orderId}`)),
      );
      expect(await deliverMessage(store.id, m!.id)).toBe(true);
      expect(await deliverMessage(store.id, m!.id)).toBe(false);
    } finally {
      setMessageDriver(null);
    }
    expect(sent).toHaveLength(1);
    expect(sent[0]!.fromName).toBe(store.name.ar);
    expect(sent[0]!.subject).toContain(String(o.number));
    expect(sent[0]!.html).toContain(`/${store.slug}/orders/`);
  });

  it("templates escape customer-provided text", () => {
    const r = renderTemplate("order_new_staff", "ar", { storeName: "س", orderNumber: 1, total: "1", customerName: "<script>x</script>", phone: "", items: [], adminUrl: "http://a" });
    expect(r.html).not.toContain("<script>");
  });
});
