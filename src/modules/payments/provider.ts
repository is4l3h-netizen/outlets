/** Provider-neutral payment interface. Adding a second PSP means one new adapter. */
export type ConnectionSecrets = {
  provider: string;
  mode: "test" | "live";
  secretKey: string;
  webhookSecret: string;
  /** The merchant's account identity at the provider; events from other accounts are rejected. */
  providerAccountId: string | null;
};

export type ProviderState = {
  status: "pending" | "paid" | "failed" | "cancelled";
  sessionId: string;
  paymentId?: string;
  amount: number;
  currency: string;
  refunded: number;
  metadata: Record<string, string>;
  failureReason?: string;
};

export type WebhookEvent = {
  eventId: string;
  type: string;
  accountRef: string | null;
  live: boolean;
  /** Identifiers to locate the attempt; the state itself is always re-fetched. */
  sessionId?: string;
  paymentId?: string;
  attemptId?: string;
  raw: unknown;
};

export interface PaymentProvider {
  readonly name: string;
  createSession(
    conn: ConnectionSecrets,
    req: {
      attemptId: string;
      amount: number;
      currency: string;
      description: string;
      successUrl: string;
      backUrl: string;
      callbackUrl: string;
      metadata: Record<string, string>;
    },
  ): Promise<{ sessionId: string; redirectUrl: string }>;
  /** Returns null when the signature/secret does not verify. */
  verifyWebhook(conn: ConnectionSecrets, rawBody: string, headers: Headers): WebhookEvent | null;
  fetchState(conn: ConnectionSecrets, ref: { sessionId: string; paymentId?: string | null }): Promise<ProviderState>;
  refund(conn: ConnectionSecrets, req: { paymentId: string; amount: number; idempotencyKey: string }): Promise<{ ref: string }>;
  cancelSession(conn: ConnectionSecrets, sessionId: string): Promise<void>;
}
