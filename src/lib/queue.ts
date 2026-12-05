/**
 * Background jobs on pg-boss (a queue inside PostgreSQL). Jobs are enqueued in
 * the same transaction as the business change (transactional outbox): if the
 * transaction rolls back, the job never exists.
 */
import { PgBoss } from "pg-boss";
import { sql, type SQL } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { env } from "./env";

export const QUEUES = {
  expireReservation: "expire-reservation",
  resolvePayment: "resolve-payment",
  deliverDigital: "deliver-digital",
  sendMessage: "send-message",
  processImage: "process-image",
  otpFallback: "otp-fallback",
  sweep: "sweep",
} as const;
export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

const g = globalThis as unknown as { __boss?: PgBoss; __bossStarted?: Promise<PgBoss> };

export function boss(connectionString = env().DATABASE_PLATFORM_URL): Promise<PgBoss> {
  if (!g.__bossStarted) {
    g.__boss = new PgBoss({ connectionString, migrate: false, supervise: false, schedule: false });
    g.__boss.on("error", (e) => console.error("[pg-boss]", e));
    g.__bossStarted = g.__boss.start().then(() => g.__boss!);
  }
  return g.__bossStarted;
}

export async function stopBoss() {
  if (g.__boss) {
    await g.__boss.stop({ graceful: false }).catch(() => {});
    g.__boss = undefined;
    g.__bossStarted = undefined;
  }
}

/** Adapts a Drizzle transaction to pg-boss's executeSql(text, values) contract. */
export function txAdapter(tx: Tx) {
  return {
    async executeSql(text: string, values: unknown[] = []) {
      const parts = text.split(/\$(\d+)/);
      const chunks: SQL[] = [];
      parts.forEach((p, i) => {
        if (i % 2 === 0) chunks.push(sql.raw(p));
        else chunks.push(sql`${values[Number(p) - 1]}`);
      });
      const rows = await tx.execute(sql.join(chunks, sql.raw("")));
      return { rows: rows as unknown as any[] };
    },
  };
}

export type JobOptions = { startAfter?: Date | number; singletonKey?: string; retryLimit?: number };

/** Enqueue a job inside the caller's transaction. */
export async function enqueue(tx: Tx, name: QueueName, data: object, opts: JobOptions = {}) {
  const b = await boss();
  const startAfter = typeof opts.startAfter === "number" ? new Date(Date.now() + opts.startAfter * 1000) : opts.startAfter;
  return b.send(name, data, {
    db: txAdapter(tx),
    retryLimit: opts.retryLimit ?? 5,
    retryBackoff: true,
    ...(startAfter ? { startAfter } : {}),
    ...(opts.singletonKey ? { singletonKey: opts.singletonKey } : {}),
  });
}
