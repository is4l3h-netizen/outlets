/**
 * Background worker: the second of the two runtime processes (web + worker).
 * Run with `pnpm worker`.
 */
import { PgBoss } from "pg-boss";
import { env } from "@/lib/env";
import { QUEUES } from "@/lib/queue";
import { closeDb } from "@/db/client";
import { handlers } from "./jobs";

async function main() {
  const boss = new PgBoss({ connectionString: env().DATABASE_PLATFORM_URL, migrate: false });
  boss.on("error", (e) => console.error("[worker]", e));
  await boss.start();

  for (const [name, handler] of Object.entries(handlers)) {
    await boss.work(name, { batchSize: 1 }, async (jobs) => {
      for (const job of jobs) {
        const result = await (handler as (d: unknown) => Promise<unknown>)(job.data);
        // resolve-payment returns the delay before the next check while still unresolved.
        if (name === QUEUES.resolvePayment && typeof result === "number") {
          const d = job.data as { storeId: string; attemptId: string };
          await boss.send(QUEUES.resolvePayment, d, { startAfter: result, singletonKey: `resolve:${d.attemptId}:${Date.now()}` });
        }
      }
    });
  }
  await boss.schedule(QUEUES.sweep, "*/5 * * * *");
  console.log("[worker] started");

  const stop = async () => {
    console.log("[worker] stopping");
    await boss.stop({ graceful: true });
    await closeDb();
    process.exit(0);
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
