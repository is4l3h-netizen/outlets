/**
 * Built-in sandbox provider that behaves like Moyasar's hosted invoice flow:
 * a hosted page (/sandbox/pay/<invoiceId>), webhooks with a secret_token,
 * fetch by invoice, refunds. Used for development and the acceptance tests
 * until real Moyasar test keys are connected.
 */
import { eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { appDb } from "@/db/client";
import { sandboxPayment } from "@/db/schema";
import { env } from "@/lib/env";
import { moyasar } from "./moyasar";
import type { PaymentProvider, ProviderState } from "./provider";

const toState = (p: typeof sandboxPayment.$inferSelect): ProviderState => ({
  status: p.status === "paid" ? "paid" : p.status === "failed" ? "failed" : p.status === "cancelled" ? "cancelled" : "pending",
  sessionId: p.invoiceId,
  paymentId: p.status === "paid" ? p.id : undefined,
  amount: p.amount,
  currency: p.currency,
  refunded: p.refunded,
  metadata: p.metadata,
  failureReason: p.status === "failed" ? "البطاقة مرفوضة (بيئة الاختبار)" : undefined,
});

export const sandbox: PaymentProvider & {
  pay(invoiceId: string, outcome: "paid" | "failed"): Promise<typeof sandboxPayment.$inferSelect>;
  webhookBody(invoiceId: string, opts: { secretToken: string; eventId?: string; type?: string; accountName?: string }): Promise<string>;
  get(invoiceId: string): Promise<typeof sandboxPayment.$inferSelect | undefined>;
} = {
  name: "sandbox",

  async createSession(conn, req) {
    const invoiceId = `sbx_inv_${randomUUID()}`;
    await appDb().insert(sandboxPayment).values({
      id: `sbx_pay_${randomUUID()}`,
      invoiceId,
      accountRef: conn.providerAccountId ?? "sandbox",
      amount: req.amount,
      currency: req.currency,
      metadata: req.metadata,
      callbackUrl: req.callbackUrl,
      successUrl: req.successUrl,
    });
    return { sessionId: invoiceId, redirectUrl: `${env().PLATFORM_URL}/sandbox/pay/${invoiceId}` };
  },

  // Same payload format and secret_token check as Moyasar.
  verifyWebhook: moyasar.verifyWebhook,

  async fetchState(_conn, ref) {
    const [p] = await appDb().select().from(sandboxPayment).where(eq(sandboxPayment.invoiceId, ref.sessionId));
    if (!p) throw new Error("sandbox: unknown invoice");
    return toState(p);
  },

  async refund(_conn, req) {
    const [p] = await appDb()
      .update(sandboxPayment)
      .set({ refunded: sql`${sandboxPayment.refunded} + ${req.amount}`, refundCalls: sql`${sandboxPayment.refundCalls} + 1` })
      .where(sql`${sandboxPayment.id} = ${req.paymentId} and ${sandboxPayment.refunded} + ${req.amount} <= ${sandboxPayment.amount}`)
      .returning();
    if (!p) throw new Error("sandbox: refund exceeds captured amount");
    return { ref: `${p.id}:${p.refunded}` };
  },

  async cancelSession(_conn, sessionId) {
    await appDb()
      .update(sandboxPayment)
      .set({ status: "cancelled" })
      .where(sql`${sandboxPayment.invoiceId} = ${sessionId} and ${sandboxPayment.status} = 'initiated'`);
  },

  async pay(invoiceId, outcome) {
    const [p] = await appDb()
      .update(sandboxPayment)
      .set({ status: outcome })
      .where(sql`${sandboxPayment.invoiceId} = ${invoiceId} and ${sandboxPayment.status} = 'initiated'`)
      .returning();
    if (!p) throw new Error("sandbox: invoice not payable");
    return p;
  },

  async get(invoiceId) {
    const [p] = await appDb().select().from(sandboxPayment).where(eq(sandboxPayment.invoiceId, invoiceId));
    return p;
  },

  async webhookBody(invoiceId, opts) {
    const p = await this.get(invoiceId);
    if (!p) throw new Error("sandbox: unknown invoice");
    return JSON.stringify({
      id: opts.eventId ?? `sbx_evt_${randomUUID()}`,
      type: opts.type ?? (p.status === "paid" ? "payment_paid" : "payment_failed"),
      created_at: new Date().toISOString(),
      secret_token: opts.secretToken,
      account_name: opts.accountName ?? p.accountRef,
      live: false,
      data: { id: p.id, status: p.status, amount: p.amount, currency: p.currency, invoice_id: p.invoiceId, metadata: p.metadata },
    });
  },
};
