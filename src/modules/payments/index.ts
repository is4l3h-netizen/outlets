/**
 * Payment layer: attempts, webhook receiver, server-side confirmation,
 * resolution of unanswered attempts, and idempotent refunds.
 *
 * Rules (plan §5):
 *  - An order becomes paid only here, from the server, after the provider's
 *    state is fetched and matched (account, attempt, amount in halalas, SAR).
 *  - webhook_event has a unique (provider, event_id); duplicates are no-ops.
 *  - Transitions check the current state, so a late "failed" cannot undo "captured".
 *  - No new attempt for an order while another is unresolved.
 *  - A second successful capture for one order is refunded automatically.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { withStore, type Tx } from "@/db/client";
import { entitlement, order, orderLine, paymentAttempt, paymentConnection, refund, webhookEvent } from "@/db/schema";
import { openSecret, sealSecret } from "@/lib/crypto";
import { env } from "@/lib/env";
import { AppError, notFound } from "@/lib/errors";
import { enqueue, QUEUES } from "@/lib/queue";
import { recordTransition } from "@/lib/state";
import { assertPermission } from "../auth";
import { commitReservation, reserveStock, type Actor } from "../catalog";
import { audit } from "../tenancy";
import { moyasar } from "./moyasar";
import type { ConnectionSecrets, PaymentProvider, ProviderState } from "./provider";
import { sandbox } from "./sandbox";
import { enqueueOrderEvent } from "../messaging/order-events";

export { sandbox, moyasar as moyasarProvider };

const PROVIDERS: Record<string, PaymentProvider> = { moyasar, sandbox };

/**
 * Which adapter handles a store's connection. The built-in sandbox only ever
 * stands in for test-mode keys: a store with live keys always reaches the real
 * provider, so a misconfigured server can never mark real orders paid for free.
 */
export function providerFor(name: string, mode: "test" | "live"): PaymentProvider {
  if (name === "moyasar" && mode === "test" && env().PAYMENTS_DRIVER === "sandbox") return sandbox;
  const p = PROVIDERS[name];
  if (!p) throw new Error(`unknown provider ${name}`);
  return p;
}

/** Minutes without an answer before an initiated attempt becomes unknown. */
export const UNKNOWN_AFTER_MS = 2 * 60_000;
/** Resolution polling gives up (and cancels at the provider) after this. */
export const RESOLVE_WINDOW_MS = 30 * 60_000;

// ───────────────────────────── connections ─────────────────────────────

export async function saveConnection(
  actor: Actor,
  input: { provider: "moyasar"; mode: "test" | "live"; publishableKey: string; secretKey: string; webhookSecret: string; providerAccountId: string },
) {
  assertPermission(actor, "payments.keys");
  const expectedPrefix = input.mode === "live" ? "sk_live_" : "sk_test_";
  if (!input.secretKey.startsWith(expectedPrefix)) {
    throw new AppError("bad_key", `المفتاح السري يجب أن يبدأ بـ ${expectedPrefix} في بيئة ${input.mode === "live" ? "التشغيل" : "الاختبار"}`);
  }
  return withStore(actor.storeId, async (tx) => {
    await tx
      .insert(paymentConnection)
      .values({
        storeId: actor.storeId,
        provider: input.provider,
        mode: input.mode,
        publishableKey: input.publishableKey,
        secretKeyEnc: sealSecret(input.secretKey),
        webhookSecretEnc: sealSecret(input.webhookSecret),
        providerAccountId: input.providerAccountId,
      })
      .onConflictDoUpdate({
        target: [paymentConnection.storeId, paymentConnection.provider],
        set: {
          mode: input.mode,
          publishableKey: input.publishableKey,
          secretKeyEnc: sealSecret(input.secretKey),
          webhookSecretEnc: sealSecret(input.webhookSecret),
          providerAccountId: input.providerAccountId,
        },
      });
    await audit(tx, actor.storeId, actor.accountId, "payment_connection.saved", input.provider, { mode: input.mode });
  });
}

async function loadConnection(tx: Tx, provider: string): Promise<ConnectionSecrets> {
  const [c] = await tx
    .select()
    .from(paymentConnection)
    .where(and(eq(paymentConnection.provider, provider), eq(paymentConnection.active, true)));
  if (!c || !c.secretKeyEnc || !c.webhookSecretEnc) throw new AppError("no_payment_connection", "لم يُربط حساب الدفع لهذا المتجر بعد", 409);
  return {
    provider: c.provider,
    mode: c.mode,
    secretKey: openSecret(c.secretKeyEnc),
    webhookSecret: openSecret(c.webhookSecretEnc),
    providerAccountId: c.providerAccountId,
  };
}

export const getConnection = (storeId: string, provider = "moyasar") => withStore(storeId, (tx) => loadConnection(tx, provider));

/** "live" (real money), "test" (provider test keys or the built-in sandbox) or null (no card payments). */
export async function paymentModeOf(storeId: string, provider = "moyasar"): Promise<"test" | "live" | null> {
  const [c] = await withStore(storeId, (tx) =>
    tx
      .select({ mode: paymentConnection.mode })
      .from(paymentConnection)
      .where(and(eq(paymentConnection.provider, provider), eq(paymentConnection.active, true))),
  );
  return c?.mode ?? null;
}

// ───────────────────────────── starting a payment ─────────────────────────────

export type StartPaymentResult = { attemptId: string; redirectUrl: string };

/**
 * Creates (or reuses) the payment attempt for an order and returns the
 * provider's hosted page. Never opens a second attempt while one is unresolved.
 */
export async function startPayment(
  storeId: string,
  orderId: string,
  urls: { successUrl: string; backUrl: string },
  provider = "moyasar",
): Promise<StartPaymentResult> {
  const prepared = await withStore(storeId, async (tx) => {
    const [o] = await tx.select().from(order).where(eq(order.id, orderId)).for("update");
    if (!o) throw notFound("الطلب");
    if (o.status !== "pending_payment") throw new AppError("not_payable", "هذا الطلب لا ينتظر الدفع", 409);
    if (o.reservationExpiresAt && o.reservationExpiresAt < new Date()) throw new AppError("expired", "انتهت مدة حجز الطلب", 409);
    const open = await tx
      .select()
      .from(paymentAttempt)
      .where(and(eq(paymentAttempt.orderId, orderId), inArray(paymentAttempt.status, ["initiated", "authorized", "unknown"])));
    const reusable = open.find((a) => a.status === "initiated" && a.redirectUrl && a.provider === provider);
    if (reusable) return { reuse: reusable };
    if (open.length > 0) throw new AppError("attempt_pending", "نتحقق من محاولة دفع سابقة، حاول بعد قليل", 409);

    const conn = await loadConnection(tx, provider);
    const [a] = await tx
      .insert(paymentAttempt)
      .values({ storeId, orderId, provider, mode: conn.mode, amountHalalas: o.totalHalalas, currency: o.currency })
      .returning();
    await recordTransition(tx, { storeId, machine: "payment_attempt", entityId: a!.id, from: null, to: "initiated", reason: "checkout", source: "checkout" });
    await enqueue(tx, QUEUES.resolvePayment, { storeId, attemptId: a!.id }, { startAfter: UNKNOWN_AFTER_MS / 1000, singletonKey: `resolve:${a!.id}:0` });
    return { attempt: a!, order: o, conn };
  });
  if ("reuse" in prepared && prepared.reuse) return { attemptId: prepared.reuse.id, redirectUrl: prepared.reuse.redirectUrl! };

  const { attempt, order: o, conn } = prepared;
  try {
    const session = await providerFor(provider, conn.mode).createSession(conn, {
      attemptId: attempt.id,
      amount: attempt.amountHalalas,
      currency: attempt.currency,
      description: `طلب رقم ${o.number}`,
      successUrl: urls.successUrl,
      backUrl: urls.backUrl,
      callbackUrl: `${env().PLATFORM_URL}/api/webhooks/${provider}/${storeId}`,
      metadata: { attempt_id: attempt.id, order_id: o.id, store_id: storeId },
    });
    await withStore(storeId, (tx) =>
      tx
        .update(paymentAttempt)
        .set({ providerSessionId: session.sessionId, redirectUrl: session.redirectUrl })
        .where(eq(paymentAttempt.id, attempt.id)),
    );
    return { attemptId: attempt.id, redirectUrl: session.redirectUrl };
  } catch (e) {
    await withStore(storeId, async (tx) => {
      await tx.update(paymentAttempt).set({ status: "failed", failureReason: "session_create_failed" }).where(eq(paymentAttempt.id, attempt.id));
      await recordTransition(tx, { storeId, machine: "payment_attempt", entityId: attempt.id, from: "initiated", to: "failed", reason: "session_create_failed", source: "system" });
    });
    throw new AppError("provider_unavailable", "تعذر الاتصال بمزود الدفع، حاول مرة أخرى", 502);
  }
}

// ───────────────────────────── applying provider state ─────────────────────────────

export type ApplyOutcome =
  | "captured"
  | "captured_late_recommitted"
  | "captured_late_refunded"
  | "captured_duplicate_refunded"
  | "failed"
  | "still_pending"
  | "noop"
  | "rejected_mismatch";

/**
 * Applies a state fetched from the provider to one attempt. Idempotent: any
 * number of calls with the same state make one transition.
 */
export async function applyProviderState(
  storeId: string,
  attemptId: string,
  state: ProviderState,
  source: string,
): Promise<ApplyOutcome> {
  const result = await withStore(storeId, async (tx) => {
    const [a] = await tx.select().from(paymentAttempt).where(eq(paymentAttempt.id, attemptId)).for("update");
    if (!a) throw notFound("محاولة الدفع");

    // Never trust a state that does not match what we asked the provider to charge.
    if (
      state.sessionId !== a.providerSessionId ||
      (state.metadata.attempt_id && state.metadata.attempt_id !== a.id) ||
      state.amount !== a.amountHalalas ||
      state.currency !== a.currency
    ) {
      await audit(tx, storeId, null, "payment.mismatch", a.id, { source, amount: state.amount, currency: state.currency, session: state.sessionId });
      return { outcome: "rejected_mismatch" as const };
    }

    if (state.status === "pending" || state.status === "cancelled") {
      if (state.status === "cancelled" && (a.status === "initiated" || a.status === "unknown")) {
        await tx.update(paymentAttempt).set({ status: "failed", failureReason: "cancelled" }).where(eq(paymentAttempt.id, a.id));
        await recordTransition(tx, { storeId, machine: "payment_attempt", entityId: a.id, from: a.status, to: "failed", reason: "cancelled_at_provider", source });
        return { outcome: "failed" as const };
      }
      return { outcome: "still_pending" as const };
    }

    if (state.status === "failed") {
      if (a.status === "initiated" || a.status === "unknown" || a.status === "authorized") {
        await tx.update(paymentAttempt).set({ status: "failed", failureReason: state.failureReason ?? "declined" }).where(eq(paymentAttempt.id, a.id));
        await recordTransition(tx, { storeId, machine: "payment_attempt", entityId: a.id, from: a.status, to: "failed", reason: state.failureReason ?? "declined", source });
        return { outcome: "failed" as const };
      }
      return { outcome: "noop" as const }; // e.g. a late "failed" after captured
    }

    // state.status === "paid"
    if (a.status === "captured" || a.status === "disputed") return { outcome: "noop" as const };
    await tx.update(paymentAttempt).set({ status: "captured", providerPaymentId: state.paymentId }).where(eq(paymentAttempt.id, a.id));
    await recordTransition(tx, { storeId, machine: "payment_attempt", entityId: a.id, from: a.status, to: "captured", reason: "provider_confirmed", source });

    const [o] = await tx.select().from(order).where(eq(order.id, a.orderId)).for("update");
    if (!o) throw notFound("الطلب");

    if (o.status === "pending_payment") {
      await commitReservation(tx, o.id);
      await markPaid(tx, storeId, o, source, "pending_payment");
      return { outcome: "captured" as const, orderId: o.id };
    }
    if (o.status === "expired") {
      // Late capture after the 15-minute hold: take the stock again if it is still there.
      const lines = await tx.select().from(orderLine).where(eq(orderLine.orderId, o.id));
      try {
        await tx.transaction(async (sp) => {
          for (const l of [...lines].sort((x, y) => (x.variantId ?? "").localeCompare(y.variantId ?? ""))) {
            if (l.variantId) await reserveStock(sp, storeId, l.variantId, l.quantity, o.id, new Date());
          }
          await commitReservation(sp, o.id);
        });
        await markPaid(tx, storeId, o, source, "expired");
        return { outcome: "captured_late_recommitted" as const, orderId: o.id };
      } catch (e) {
        if (!(e instanceof AppError && e.code === "out_of_stock")) throw e;
        return { outcome: "captured_late_refunded" as const, refundAttempt: a.id, orderId: o.id };
      }
    }
    // Order already paid by another attempt: refund this one.
    return { outcome: "captured_duplicate_refunded" as const, refundAttempt: a.id, orderId: o.id };
  });

  if ("refundAttempt" in result && result.refundAttempt) {
    await autoRefundAttempt(storeId, result.refundAttempt, result.outcome);
  }
  return result.outcome;
}

async function markPaid(tx: Tx, storeId: string, o: typeof order.$inferSelect, source: string, from: "pending_payment" | "expired") {
  await tx.update(order).set({ status: "paid", paidAt: new Date() }).where(eq(order.id, o.id));
  await recordTransition(tx, { storeId, machine: "order", entityId: o.id, from, to: "paid", reason: "payment_captured", source });
  // Side effects are jobs created in this same transaction: exactly once per paid transition.
  if (o.kind === "purchase") {
    await enqueueOrderEvent(tx, storeId, o.id, "placed");
    const lines = await tx.select({ t: orderLine.productType }).from(orderLine).where(eq(orderLine.orderId, o.id));
    if (lines.some((l) => l.t === "digital")) {
      await enqueue(tx, QUEUES.deliverDigital, { storeId, orderId: o.id }, { singletonKey: `deliver:${o.id}` });
    }
    if (!lines.some((l) => l.t === "physical")) {
      // Purely digital orders need no shipment; fulfillment moves to digital_delivered after delivery.
    }
  } else {
    await enqueue(tx, QUEUES.sendMessage, { storeId, kind: "donation_receipt", orderId: o.id }, { singletonKey: `receipt:${o.id}` });
  }
}

/** Refunds a whole captured attempt that must not stand (duplicate or late without stock). */
async function autoRefundAttempt(storeId: string, attemptId: string, reason: string) {
  const a = await withStore(storeId, async (tx) => (await tx.select().from(paymentAttempt).where(eq(paymentAttempt.id, attemptId)))[0]);
  if (!a) return;
  await refundOrder(
    { storeId, accountId: "00000000-0000-0000-0000-000000000000", role: "owner" },
    a.orderId,
    { amountHalalas: a.amountHalalas, idempotencyKey: `auto:${attemptId}`, reason, attemptId, system: true },
  );
}

// ───────────────────────────── webhooks ─────────────────────────────

export type WebhookResult = { status: number; outcome: string };

/**
 * Webhook receiver. Verifies the secret, stores the event once, then confirms
 * by fetching the state from the provider. The payload alone never changes state.
 */
export async function handleWebhook(storeId: string, providerName: string, rawBody: string, headers: Headers): Promise<WebhookResult> {
  let conn: ConnectionSecrets;
  try {
    conn = await getConnection(storeId, providerName);
  } catch {
    return { status: 404, outcome: "no_connection" };
  }
  const provider = providerFor(providerName, conn.mode);
  const evt = provider.verifyWebhook(conn, rawBody, headers);
  if (!evt) return { status: 401, outcome: "bad_signature" };
  if (conn.providerAccountId && evt.accountRef !== conn.providerAccountId) return { status: 401, outcome: "wrong_account" };
  if ((conn.mode === "live") !== evt.live) return { status: 400, outcome: "wrong_mode" };

  const stored = await withStore(storeId, async (tx) => {
    const inserted = await tx
      .insert(webhookEvent)
      .values({ storeId, provider: providerName, eventId: evt.eventId, type: evt.type, payload: evt.raw as object })
      .onConflictDoNothing()
      .returning({ id: webhookEvent.id });
    if (inserted.length === 0) return null;
    const conds = [];
    if (evt.sessionId) conds.push(eq(paymentAttempt.providerSessionId, evt.sessionId));
    else if (evt.attemptId) conds.push(eq(paymentAttempt.id, evt.attemptId));
    else return { eventRowId: inserted[0]!.id, attempt: null };
    const [a] = await tx.select().from(paymentAttempt).where(and(eq(paymentAttempt.provider, providerName), ...conds));
    return { eventRowId: inserted[0]!.id, attempt: a ?? null };
  });
  if (!stored) return { status: 200, outcome: "duplicate" };
  if (!stored.attempt?.providerSessionId) {
    await markEvent(storeId, stored.eventRowId, "unmatched");
    return { status: 200, outcome: "unmatched" };
  }

  const state = await provider.fetchState(conn, { sessionId: stored.attempt.providerSessionId, paymentId: evt.paymentId });
  const outcome = await applyProviderState(storeId, stored.attempt.id, state, "webhook");
  await markEvent(storeId, stored.eventRowId, outcome);
  return { status: 200, outcome };
}

async function markEvent(storeId: string, id: string, outcome: string) {
  await withStore(storeId, (tx) => tx.update(webhookEvent).set({ processedAt: new Date(), outcome }).where(eq(webhookEvent.id, id)));
}

// ───────────────────────────── resolving unanswered attempts ─────────────────────────────

/**
 * Called by the worker: polls the provider for an attempt without a final
 * answer. initiated → unknown after 2 minutes; polling backs off up to 30
 * minutes, then the session is cancelled at the provider and the attempt fails.
 * Returns the delay (seconds) for the next check, or null when resolved.
 */
export async function resolveAttempt(storeId: string, attemptId: string, now = Date.now()): Promise<number | null> {
  const { a, conn } = await withStore(storeId, async (tx) => {
    const [a] = await tx.select().from(paymentAttempt).where(eq(paymentAttempt.id, attemptId));
    if (!a || !["initiated", "unknown", "authorized"].includes(a.status)) return { a: null, conn: null };
    return { a, conn: await loadConnection(tx, a.provider) };
  });
  if (!a || !conn) return null;
  if (!a.providerSessionId) {
    // Session creation never completed; nothing can have been charged.
    return null;
  }
  const provider = providerFor(a.provider, conn.mode);
  const state = await provider.fetchState(conn, { sessionId: a.providerSessionId, paymentId: a.providerPaymentId });
  const outcome = await applyProviderState(storeId, a.id, state, "poll");
  if (outcome !== "still_pending") return null;

  const age = now - a.createdAt.getTime();
  if (age >= RESOLVE_WINDOW_MS) {
    await provider.cancelSession(conn, a.providerSessionId);
    const after = await provider.fetchState(conn, { sessionId: a.providerSessionId });
    await applyProviderState(storeId, a.id, after.status === "pending" ? { ...after, status: "cancelled" } : after, "poll");
    return null;
  }
  await withStore(storeId, async (tx) => {
    const [cur] = await tx.select().from(paymentAttempt).where(eq(paymentAttempt.id, a.id)).for("update");
    const patch = { lastCheckedAt: new Date(now), checkCount: (cur?.checkCount ?? 0) + 1 };
    if (cur?.status === "initiated" && age >= UNKNOWN_AFTER_MS) {
      await tx.update(paymentAttempt).set({ ...patch, status: "unknown" }).where(eq(paymentAttempt.id, a.id));
      await recordTransition(tx, { storeId, machine: "payment_attempt", entityId: a.id, from: "initiated", to: "unknown", reason: "no_answer_2m", source: "poll" });
    } else {
      await tx.update(paymentAttempt).set(patch).where(eq(paymentAttempt.id, a.id));
    }
  });
  const next = Math.min(2 ** ((a.checkCount ?? 0) + 1) * 60, Math.max(60, (RESOLVE_WINDOW_MS - age) / 1000));
  return Math.round(next);
}

// ───────────────────────────── refunds ─────────────────────────────

export type RefundInput = {
  amountHalalas: number;
  idempotencyKey: string;
  reason?: string;
  /** Internal: refund this specific attempt (duplicate/late captures). */
  attemptId?: string;
  system?: boolean;
};

/**
 * Full or partial refund. The same idempotency key always yields one refund at
 * the provider, even if the first call's response was lost.
 */
export async function refundOrder(actor: Actor, orderId: string, input: RefundInput) {
  if (!input.system) assertPermission(actor, "refunds.create");
  if (!Number.isInteger(input.amountHalalas) || input.amountHalalas <= 0) throw new AppError("bad_amount", "مبلغ الاسترداد غير صحيح");

  const prepared = await withStore(actor.storeId, async (tx) => {
    const [existing] = await tx.select().from(refund).where(eq(refund.idempotencyKey, input.idempotencyKey));
    const [o] = await tx.select().from(order).where(eq(order.id, orderId)).for("update");
    if (!o) throw notFound("الطلب");
    if (existing) {
      if (existing.orderId !== orderId || existing.amountHalalas !== input.amountHalalas) {
        throw new AppError("idem_mismatch", "مفتاح الاسترداد مستخدم لعملية مختلفة", 409);
      }
      return { r: existing, o };
    }
    if (!input.system) {
      const [s] = await tx.execute<{ refund_limit_halalas: number }>(sql`select refund_limit_halalas from store where id = ${actor.storeId}`);
      if (input.amountHalalas > (s?.refund_limit_halalas ?? 0)) assertPermission(actor, "refunds.over_limit");
    }
    const attempts = await tx
      .select()
      .from(paymentAttempt)
      .where(and(eq(paymentAttempt.orderId, orderId), eq(paymentAttempt.status, "captured")));
    const target = input.attemptId ? attempts.find((a) => a.id === input.attemptId) : attempts[0];
    if (!target?.providerPaymentId) throw new AppError("not_captured", "لا يوجد دفع مؤكد لهذا الطلب", 409);

    const prior = await tx.select().from(refund).where(and(eq(refund.attemptId, target.id), inArray(refund.status, ["pending", "succeeded"])));
    const already = prior.reduce((s, r) => s + r.amountHalalas, 0);
    if (already + input.amountHalalas > target.amountHalalas) throw new AppError("over_refund", "المبلغ يتجاوز المتبقي القابل للاسترداد", 409);
    if (!input.system && !["paid", "partially_refunded"].includes(o.status)) throw new AppError("not_refundable", "حالة الطلب لا تسمح بالاسترداد", 409);

    const [r] = await tx
      .insert(refund)
      .values({
        storeId: actor.storeId,
        orderId,
        attemptId: target.id,
        amountHalalas: input.amountHalalas,
        idempotencyKey: input.idempotencyKey,
        reason: input.reason,
        requestedBy: input.system ? null : actor.accountId,
      })
      .returning();
    if (!input.system) await audit(tx, actor.storeId, actor.accountId, "refund.requested", orderId, { amount: input.amountHalalas });
    return { r: r!, o };
  });

  const { r } = prepared;
  if (r.status !== "pending") return r;

  const { attempt, conn, succeededBefore } = await withStore(actor.storeId, async (tx) => {
    const [attempt] = await tx.select().from(paymentAttempt).where(eq(paymentAttempt.id, r.attemptId));
    const done = await tx
      .select()
      .from(refund)
      .where(and(eq(refund.attemptId, r.attemptId), eq(refund.status, "succeeded")));
    return { attempt: attempt!, conn: await loadConnection(tx, attempt!.provider), succeededBefore: done.reduce((s, x) => s + x.amountHalalas, 0) };
  });
  const provider = providerFor(attempt.provider, conn.mode);

  // If a previous call went through but its answer was lost, the provider
  // already shows this amount refunded: record it instead of refunding twice.
  const state = await provider.fetchState(conn, { sessionId: attempt.providerSessionId!, paymentId: attempt.providerPaymentId });
  let ref: string;
  if (state.refunded >= succeededBefore + r.amountHalalas) {
    ref = `reconciled:${state.refunded}`;
  } else {
    ref = (await provider.refund(conn, { paymentId: attempt.providerPaymentId!, amount: r.amountHalalas, idempotencyKey: r.idempotencyKey })).ref;
  }

  return withStore(actor.storeId, async (tx) => {
    const [o] = await tx.select().from(order).where(eq(order.id, orderId)).for("update");
    const [cur] = await tx.select().from(refund).where(eq(refund.id, r.id)).for("update");
    if (cur!.status !== "pending") return cur!;
    const [done] = await tx.update(refund).set({ status: "succeeded", providerRefundRef: ref }).where(eq(refund.id, r.id)).returning();
    // Refunds of an attempt that never paid the order (duplicate/late capture) don't change the order.
    const affectsOrder = input.attemptId === undefined;
    if (affectsOrder && (o!.status === "paid" || o!.status === "partially_refunded")) {
      const refunded = o!.refundedHalalas + r.amountHalalas;
      const to = refunded >= o!.totalHalalas ? "refunded" : "partially_refunded";
      await tx.update(order).set({ refundedHalalas: refunded, status: to }).where(eq(order.id, orderId));
      await recordTransition(tx, { storeId: actor.storeId, machine: "order", entityId: orderId, from: o!.status, to, reason: input.reason ?? "refund", source: input.system ? "system" : `user:${actor.accountId}` });
      if (to === "refunded") {
        await tx.update(entitlement).set({ revokedAt: new Date() }).where(eq(entitlement.orderId, orderId));
      }
    }
    return done!;
  });
}

export async function listAttempts(storeId: string, orderId: string) {
  return withStore(storeId, (tx) => tx.select().from(paymentAttempt).where(eq(paymentAttempt.orderId, orderId)));
}
