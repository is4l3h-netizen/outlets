import { sql } from "drizzle-orm";
import { appDb } from "@/db/client";
import { env } from "@/lib/env";

/**
 * Service status for an uptime monitor (UptimeRobot, Better Stack…): 200 when the
 * database answers and the background worker is running, 503 otherwise. The
 * worker runs a sweep every 5 minutes; no finished sweep for 15 minutes, or due
 * jobs waiting 10 minutes, means it is down or stuck. Counts only, no data.
 */
export async function GET() {
  const checks: Record<string, boolean> = { database: false, worker: false };
  const info: Record<string, number | string | null> = {};
  try {
    const [r] = await appDb().execute<{ last_sweep: string | null; overdue: number; failed_1h: number }>(sql`
      select
        (select max(completed_on) from pgboss.job where name = 'sweep' and state = 'completed') as last_sweep,
        (select count(*)::int from pgboss.job where state = 'created' and start_after < now() - interval '10 minutes') as overdue,
        (select count(*)::int from pgboss.job where state = 'failed' and completed_on > now() - interval '1 hour') as failed_1h
    `);
    checks.database = true;
    const lastSweep = r?.last_sweep ? new Date(r.last_sweep) : null;
    const sweepFresh = lastSweep != null && Date.now() - lastSweep.getTime() < 15 * 60_000;
    // Outside production (tests, a fresh dev database) no sweep may have run yet.
    checks.worker = (r?.overdue ?? 0) === 0 && (sweepFresh || (env().NODE_ENV !== "production" && lastSweep == null));
    info.lastSweep = lastSweep?.toISOString() ?? null;
    info.overdueJobs = r?.overdue ?? 0;
    info.failedJobsLastHour = r?.failed_1h ?? 0;
  } catch {
    // database unreachable: checks stay false
  }
  const ok = Object.values(checks).every(Boolean);
  return Response.json({ ok, checks, ...info }, { status: ok ? 200 : 503, headers: { "cache-control": "no-store" } });
}

export const dynamic = "force-dynamic";
