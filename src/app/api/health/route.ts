import { sql } from "drizzle-orm";
import { appDb } from "@/db/client";

/** Liveness for Docker and the deploy script: the app answers and the database is reachable. */
export async function GET() {
  try {
    await appDb().execute(sql`select 1`);
    return Response.json({ ok: true });
  } catch {
    return Response.json({ ok: false }, { status: 503 });
  }
}

export const dynamic = "force-dynamic";
