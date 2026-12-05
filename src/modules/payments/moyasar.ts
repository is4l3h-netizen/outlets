/**
 * Moyasar adapter (hosted invoice page keeps the platform in PCI SAQ A scope).
 * Endpoints per docs.moyasar.com: Basic auth with the secret key as username.
 * To verify against Moyasar's sandbox once test keys are available.
 */
import { safeEqual } from "@/lib/crypto";
import type { ConnectionSecrets, PaymentProvider, ProviderState, WebhookEvent } from "./provider";

const BASE = "https://api.moyasar.com/v1";

async function call<T>(conn: ConnectionSecrets, method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      Authorization: `Basic ${Buffer.from(`${conn.secretKey}:`).toString("base64")}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`moyasar ${method} ${path} → ${res.status}: ${text.slice(0, 300)}`);
  return JSON.parse(text) as T;
}

type MoyasarPayment = {
  id: string;
  status: "initiated" | "paid" | "failed" | "authorized" | "captured" | "refunded" | "voided" | "verified";
  amount: number;
  refunded: number;
  currency: string;
  invoice_id?: string;
  metadata?: Record<string, string> | null;
  source?: { message?: string };
};
type MoyasarInvoice = {
  id: string;
  status: "initiated" | "paid" | "failed" | "refunded" | "canceled" | "expired" | "on_hold";
  amount: number;
  currency: string;
  url: string;
  metadata?: Record<string, string> | null;
  payments?: MoyasarPayment[];
};

function fromInvoice(inv: MoyasarInvoice): ProviderState {
  const payments = inv.payments ?? [];
  const paid = payments.find((p) => ["paid", "captured", "refunded"].includes(p.status));
  const lastFailed = [...payments].reverse().find((p) => p.status === "failed");
  let status: ProviderState["status"] = "pending";
  if (paid) status = "paid";
  else if (inv.status === "canceled" || inv.status === "expired") status = "cancelled";
  return {
    status,
    sessionId: inv.id,
    paymentId: paid?.id,
    amount: paid?.amount ?? inv.amount,
    currency: (paid?.currency ?? inv.currency).toUpperCase(),
    refunded: paid?.refunded ?? 0,
    metadata: inv.metadata ?? {},
    failureReason: lastFailed?.source?.message,
  };
}

export const moyasar: PaymentProvider = {
  name: "moyasar",

  async createSession(conn, req) {
    const inv = await call<MoyasarInvoice>(conn, "POST", "/invoices", {
      amount: req.amount,
      currency: req.currency,
      description: req.description,
      callback_url: req.callbackUrl,
      success_url: req.successUrl,
      back_url: req.backUrl,
      metadata: req.metadata,
    });
    return { sessionId: inv.id, redirectUrl: inv.url };
  },

  verifyWebhook(conn, rawBody): WebhookEvent | null {
    let evt: { id?: string; type?: string; secret_token?: string; account_name?: string; live?: boolean; data?: MoyasarPayment };
    try {
      evt = JSON.parse(rawBody);
    } catch {
      return null;
    }
    if (!evt.secret_token || !conn.webhookSecret || !safeEqual(evt.secret_token, conn.webhookSecret)) return null;
    if (!evt.id || !evt.type) return null;
    return {
      eventId: evt.id,
      type: evt.type,
      accountRef: evt.account_name ?? null,
      live: !!evt.live,
      sessionId: evt.data?.invoice_id,
      paymentId: evt.data?.id,
      attemptId: evt.data?.metadata?.attempt_id,
      raw: evt,
    };
  },

  async fetchState(conn, ref) {
    return fromInvoice(await call<MoyasarInvoice>(conn, "GET", `/invoices/${encodeURIComponent(ref.sessionId)}`));
  },

  async refund(conn, req) {
    const p = await call<MoyasarPayment>(conn, "POST", `/payments/${encodeURIComponent(req.paymentId)}/refund`, { amount: req.amount });
    return { ref: `${p.id}:${p.refunded}` };
  },

  async cancelSession(conn, sessionId) {
    await call(conn, "PUT", `/invoices/${encodeURIComponent(sessionId)}/cancel`);
  },
};
