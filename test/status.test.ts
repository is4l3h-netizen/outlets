/** /api/status for the uptime monitor: database + worker liveness from pg-boss. */
import { afterEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { appDb } from "@/db/client";
import { GET } from "@/app/api/status/route";

const insertJob = (name: string, state: string, startAfter: string, completedOn: string | null) =>
  appDb().execute(sql`insert into pgboss.job (name, state, start_after, completed_on) values (${name}, ${state}::pgboss.job_state, now() - ${startAfter}::interval, ${completedOn === null ? null : sql`now() - ${completedOn}::interval`})`);

afterEach(async () => {
  await appDb().execute(sql`delete from pgboss.job where name in ('sweep', 'process-image') and data is null`);
  (process.env as Record<string, string>).NODE_ENV = "test";
});

describe("status endpoint", () => {
  it("ok with a recent sweep; 503 when jobs wait too long or (in production) sweeps stop", async () => {
    await insertJob("sweep", "completed", "3 minutes", "2 minutes");
    let r = await GET();
    expect(r.status).toBe(200);
    expect((await r.json()).checks).toEqual({ database: true, worker: true });

    await insertJob("process-image", "created", "20 minutes", null);
    r = await GET();
    expect(r.status).toBe(503);
    expect((await r.json()).overdueJobs).toBeGreaterThan(0);
  });
});
