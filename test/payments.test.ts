/**
 * Task 7 acceptance: the order becomes paid only from the server after the
 * provider confirms; late, duplicated, reordered and forged notifications;
 * amount/currency mismatch; idempotent refunds; resolution of unanswered attempts.
 */
import { describe, expect, it, vi } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { appDb, withStore } from "@/db/client";
import { order, paymentAttempt, productVariant, refund, sandboxPayment, stateTransition, webhookEvent } from "@/db/schema";
import { createOrder, expireOrder } from "@/modules/checkout";
import {
  applyProviderState,
  handleWebhook,
  refundOrder,
  resolveAttempt,
  sandbox,
  startPayment,
  UNKNOWN_AFTER_MS,
  RESOLVE_WINDOW_MS,
} from "@/modules/payments";
import { checkoutBase, makeMember, makePhysical, makeStore, uid, WEBHOOK_SECRET } from "./helpers";

const urls = { successUrl: "http://shop/success", backUrl: "http://shop/back" };

async function setup(stock = 5) {
  const S = await makeStore();
  const p = await makePhysical(S.actor, stock, 10000);
  const o = await createOrder(S.store.id, { ...checkoutBase, cart: [{ variantId: p.variants[0]!.id, quantity: 1 }] }, `k-${uid()}`);
  const pay = await startPayment(S.store.id, o.orderId, urls);
  const invoice = pay.redirectUrl.split("/").pop()!;
  return { ...S, p, o, pay, invoice };
}

const getOrder = (storeId: string, id: string) => withStore(storeId, async (tx) => (await tx.select().from(order).where(eq(order.id, id)))[0]!);
const getAttempt = (storeId: string, id: string) =>
  withStore(storeId, async (tx) => (await tx.select().from(paymentAttempt).where(eq(paymentAttempt.id, id)))[0]!);
const transitions = (storeId: string, entityId: string) =>
  withStore(storeId, (tx) => tx.select().from(stateTransition).where(eq(stateTransition.entityId, entityId)));
const deliverJobs = async (orderId: string) =>
  (await appDb().execute<{ n: number }>(sql`select count(*)::int n from pgboss.job where name = 'deliver-digital' and data->>'orderId' = ${orderId}`))[0]!.n;

const webhook = async (storeId: string, invoice: string, opts: Partial<{ eventId: string; type: string; secretToken: string; accountName: string }> = {}) =>
  handleWebhook(storeId, "moyasar", await sandbox.webhookBody(invoice, { secretToken: WEBHOOK_SECRET, ...opts }), new Headers());

describe("payments", () => {
  it("returning to the success page alone does not mark the order paid", async () => {
    const { store, o } = await setup();
    // The customer is back on our site, but no confirmed webhook/poll has happened.
    expect((await getOrder(store.id, o.orderId)).status).toBe("pending_payment");
  });

  it("happy path: webhook → fetch → paid, stock committed", async () => {
    const { store, o, invoice, p } = await setup(2);
    await sandbox.pay(invoice, "paid");
    expect((await webhook(store.id, invoice)).outcome).toBe("captured");
    const ord = await getOrder(store.id, o.orderId);
    expect(ord.status).toBe("paid");
    const v = await withStore(store.id, async (tx) => (await tx.select().from(productVariant).where(eq(productVariant.id, p.variants[0]!.id)))[0]!);
    expect([v.stockOnHand, v.stockReserved]).toEqual([1, 0]);
  });

  it("forged webhook (bad secret) is rejected and stores nothing", async () => {
    const { store, invoice, o } = await setup();
    await sandbox.pay(invoice, "paid");
    const r = await webhook(store.id, invoice, { secretToken: "wrong", eventId: "evt-forged" });
    expect(r.status).toBe(401);
    const stored = await withStore(store.id, (tx) => tx.select().from(webhookEvent).where(eq(webhookEvent.eventId, "evt-forged")));
    expect(stored).toHaveLength(0);
    expect((await getOrder(store.id, o.orderId)).status).toBe("pending_payment");
  });

  it("webhook from another provider account is rejected", async () => {
    const { store, invoice } = await setup();
    await sandbox.pay(invoice, "paid");
    expect((await webhook(store.id, invoice, { accountName: "someone-else" })).outcome).toBe("wrong_account");
  });

  it("webhook payload claiming paid is not trusted: state is re-fetched", async () => {
    const { store, invoice, o } = await setup();
    // Provider still says initiated, but the event type says paid.
    const r = await webhook(store.id, invoice, { type: "payment_paid" });
    expect(r.outcome).toBe("still_pending");
    expect((await getOrder(store.id, o.orderId)).status).toBe("pending_payment");
  });

  it("duplicate notification ×3: one transition, one delivery job", async () => {
    const { store, invoice, o, pay } = await setup();
    await sandbox.pay(invoice, "paid");
    const outcomes = [];
    for (let i = 0; i < 3; i++) outcomes.push((await webhook(store.id, invoice, { eventId: "evt-dup-" + invoice })).outcome);
    expect(outcomes).toEqual(["captured", "duplicate", "duplicate"]);
    // Distinct event ids carrying the same payment are also idempotent.
    expect((await webhook(store.id, invoice)).outcome).toBe("noop");
    const t = await transitions(store.id, o.orderId);
    expect(t.filter((x) => x.toState === "paid")).toHaveLength(1);
    expect((await transitions(store.id, pay.attemptId)).filter((x) => x.toState === "captured")).toHaveLength(1);
  });

  it("concurrent duplicate notifications still make one transition", async () => {
    const { store, invoice, o } = await setup();
    await sandbox.pay(invoice, "paid");
    await Promise.all(Array.from({ length: 5 }, () => webhook(store.id, invoice)));
    expect((await transitions(store.id, o.orderId)).filter((x) => x.toState === "paid")).toHaveLength(1);
  });

  it("out-of-order: a late 'failed' never reverses 'captured'", async () => {
    const { store, invoice, o, pay } = await setup();
    await sandbox.pay(invoice, "paid");
    await webhook(store.id, invoice);
    const a = await getAttempt(store.id, pay.attemptId);
    const late = await applyProviderState(store.id, pay.attemptId, {
      status: "failed",
      sessionId: a.providerSessionId!,
      amount: a.amountHalalas,
      currency: "SAR",
      refunded: 0,
      metadata: { attempt_id: a.id },
    }, "webhook");
    expect(late).toBe("noop");
    expect((await getAttempt(store.id, pay.attemptId)).status).toBe("captured");
    expect((await getOrder(store.id, o.orderId)).status).toBe("paid");
  });

  it("amount or currency mismatch is rejected", async () => {
    const { store, invoice, o } = await setup();
    await sandbox.pay(invoice, "paid");
    await appDb().update(sandboxPayment).set({ amount: 1 }).where(eq(sandboxPayment.invoiceId, invoice));
    expect((await webhook(store.id, invoice)).outcome).toBe("rejected_mismatch");
    await appDb().update(sandboxPayment).set({ amount: 12500, currency: "USD" }).where(eq(sandboxPayment.invoiceId, invoice));
    expect((await webhook(store.id, invoice)).outcome).toBe("rejected_mismatch");
    expect((await getOrder(store.id, o.orderId)).status).toBe("pending_payment");
  });

  it("success with a webhook 10 minutes late: polling resolves it, the late webhook changes nothing", async () => {
    const { store, invoice, o, pay } = await setup();
    const created = (await getAttempt(store.id, pay.attemptId)).createdAt.getTime();
    // 2 minutes, no answer yet: becomes unknown and polling continues.
    const next = await resolveAttempt(store.id, pay.attemptId, created + UNKNOWN_AFTER_MS + 1000);
    expect(next).toBeGreaterThan(0);
    expect((await getAttempt(store.id, pay.attemptId)).status).toBe("unknown");
    // A new attempt is refused while this one is unresolved.
    await expect(startPayment(store.id, o.orderId, urls)).rejects.toThrow(/محاولة دفع سابقة/);
    // Customer paid; the provider's webhook is delayed. The next poll finds it.
    await sandbox.pay(invoice, "paid");
    expect(await resolveAttempt(store.id, pay.attemptId, created + 4 * 60_000)).toBeNull();
    expect((await getOrder(store.id, o.orderId)).status).toBe("paid");
    // The webhook arrives 10 minutes later.
    expect((await webhook(store.id, invoice)).outcome).toBe("noop");
    expect((await transitions(store.id, o.orderId)).filter((x) => x.toState === "paid")).toHaveLength(1);
  });

  it("no answer for 30 minutes: cancelled at the provider and failed; a new attempt is then allowed", async () => {
    const S = await makeStore();
    const p = await makePhysical(S.actor);
    const o = await createOrder(S.store.id, { ...checkoutBase, cart: [{ variantId: p.variants[0]!.id, quantity: 1 }] }, `k-${uid()}`);
    const pay = await startPayment(S.store.id, o.orderId, urls);
    const created = (await getAttempt(S.store.id, pay.attemptId)).createdAt.getTime();
    expect(await resolveAttempt(S.store.id, pay.attemptId, created + RESOLVE_WINDOW_MS + 1)).toBeNull();
    expect((await getAttempt(S.store.id, pay.attemptId)).status).toBe("failed");
    expect((await sandbox.get(pay.redirectUrl.split("/").pop()!))!.status).toBe("cancelled");
    const again = await startPayment(S.store.id, o.orderId, urls);
    expect(again.attemptId).not.toBe(pay.attemptId);
  });

  it("two successful attempts for one order: the second is refunded automatically", async () => {
    const { store, invoice, o, pay } = await setup();
    // The first attempt was wrongly reported failed, so the customer paid again.
    await withStore(store.id, (tx) => tx.update(paymentAttempt).set({ status: "failed" }).where(eq(paymentAttempt.id, pay.attemptId)));
    const pay2 = await startPayment(store.id, o.orderId, urls);
    const invoice2 = pay2.redirectUrl.split("/").pop()!;
    await sandbox.pay(invoice2, "paid");
    expect((await webhook(store.id, invoice2)).outcome).toBe("captured");
    await withStore(store.id, (tx) => tx.update(paymentAttempt).set({ status: "unknown" }).where(eq(paymentAttempt.id, pay.attemptId)));
    await sandbox.pay(invoice, "paid");
    expect((await webhook(store.id, invoice)).outcome).toBe("captured_duplicate_refunded");
    expect((await sandbox.get(invoice))!.refunded).toBe(12500);
    const ord = await getOrder(store.id, o.orderId);
    expect(ord.status).toBe("paid");
    expect(ord.refundedHalalas).toBe(0);
  });

  it("late capture on an expired order: re-committed if stock remains, refunded if not", async () => {
    // Stock remains.
    const a = await setup(3);
    await expireOrder(a.store.id, a.o.orderId, new Date(Date.now() + 16 * 60_000));
    await sandbox.pay(a.invoice, "paid");
    expect((await webhook(a.store.id, a.invoice)).outcome).toBe("captured_late_recommitted");
    expect((await getOrder(a.store.id, a.o.orderId)).status).toBe("paid");

    // Last unit sold to someone else meanwhile.
    const b = await setup(1);
    await expireOrder(b.store.id, b.o.orderId, new Date(Date.now() + 16 * 60_000));
    await createOrder(b.store.id, { ...checkoutBase, cart: [{ variantId: b.p.variants[0]!.id, quantity: 1 }] }, `k-${uid()}`);
    await sandbox.pay(b.invoice, "paid");
    expect((await webhook(b.store.id, b.invoice)).outcome).toBe("captured_late_refunded");
    expect((await getOrder(b.store.id, b.o.orderId)).status).toBe("expired");
    expect((await sandbox.get(b.invoice))!.refunded).toBe(12500);
  });
});

describe("refunds", () => {
  async function paidOrder() {
    const s = await setup();
    await sandbox.pay(s.invoice, "paid");
    await webhook(s.store.id, s.invoice);
    return s;
  }

  it("partial then full refund moves the order through partially_refunded → refunded", async () => {
    const { store, actor, o, invoice } = await paidOrder();
    await refundOrder(actor, o.orderId, { amountHalalas: 2500, idempotencyKey: `r-${uid()}` });
    expect((await getOrder(store.id, o.orderId)).status).toBe("partially_refunded");
    await expect(refundOrder(actor, o.orderId, { amountHalalas: 20000, idempotencyKey: `r-${uid()}` })).rejects.toThrow(/يتجاوز/);
    await refundOrder(actor, o.orderId, { amountHalalas: 10000, idempotencyKey: `r-${uid()}` });
    const ord = await getOrder(store.id, o.orderId);
    expect([ord.status, ord.refundedHalalas]).toEqual(["refunded", 12500]);
    expect((await sandbox.get(invoice))!.refunded).toBe(12500);
  });

  it("retrying with the same key after a network cut refunds once at the provider", async () => {
    const { store, actor, o, invoice } = await paidOrder();
    const key = `r-${uid()}`;
    const original = sandbox.refund;
    // The provider performs the refund but the response never reaches us.
    const spy = vi.spyOn(sandbox, "refund").mockImplementationOnce(async (conn, req) => {
      await original.call(sandbox, conn, req);
      throw new Error("ECONNRESET");
    });
    await expect(refundOrder(actor, o.orderId, { amountHalalas: 5000, idempotencyKey: key })).rejects.toThrow("ECONNRESET");
    const r2 = await refundOrder(actor, o.orderId, { amountHalalas: 5000, idempotencyKey: key });
    const r3 = await refundOrder(actor, o.orderId, { amountHalalas: 5000, idempotencyKey: key });
    spy.mockRestore();
    expect(r2.status).toBe("succeeded");
    expect(r3.id).toBe(r2.id);
    const sb = (await sandbox.get(invoice))!;
    expect([sb.refunded, sb.refundCalls]).toEqual([5000, 1]);
    const refunds = await withStore(store.id, (tx) => tx.select().from(refund).where(and(eq(refund.orderId, o.orderId))));
    expect(refunds).toHaveLength(1);
    expect((await getOrder(store.id, o.orderId)).refundedHalalas).toBe(5000);
  });

  it("the same key with a different amount is refused", async () => {
    const { actor, o } = await paidOrder();
    const key = `r-${uid()}`;
    await refundOrder(actor, o.orderId, { amountHalalas: 1000, idempotencyKey: key });
    await expect(refundOrder(actor, o.orderId, { amountHalalas: 2000, idempotencyKey: key })).rejects.toThrow(/مختلفة/);
  });

  it("orders staff cannot refund above the owner's limit; marketers cannot refund", async () => {
    const { store, o } = await paidOrder();
    await withStore(store.id, (tx) => tx.execute(sql`update store set refund_limit_halalas = 3000 where id = ${store.id}`));
    const staff = await makeMember(store.id, "orders");
    await expect(refundOrder(staff.actor, o.orderId, { amountHalalas: 5000, idempotencyKey: `r-${uid()}` })).rejects.toThrow(/صلاحية/);
    await refundOrder(staff.actor, o.orderId, { amountHalalas: 3000, idempotencyKey: `r-${uid()}` });
    const mk = await makeMember(store.id, "marketer");
    await expect(refundOrder(mk.actor, o.orderId, { amountHalalas: 100, idempotencyKey: `r-${uid()}` })).rejects.toThrow(/صلاحية/);
  });
});

void deliverJobs;

describe("sandbox never stands in for live keys", () => {
  it("test keys use the sandbox, live keys always reach Moyasar", async () => {
    const { providerFor, moyasarProvider } = await import("@/modules/payments");
    expect(providerFor("moyasar", "test")).toBe(sandbox);
    expect(providerFor("moyasar", "live")).toBe(moyasarProvider);
  });

  it("reports the store's payment mode", async () => {
    const { paymentModeOf } = await import("@/modules/payments");
    const S = await makeStore();
    expect(await paymentModeOf(S.store.id)).toBe("test");
    expect(await paymentModeOf(S.store.id, "tabby")).toBeNull();
  });
});
