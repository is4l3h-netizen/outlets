import postgres from "postgres";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { sql } from "drizzle-orm";
import * as schema from "./schema";
import { env } from "@/lib/env";

export type Db = PostgresJsDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

type Pools = { appSql: postgres.Sql; platformSql: postgres.Sql; app: Db; platform: Db };

const g = globalThis as unknown as { __dbPools?: Pools };

function pools(): Pools {
  if (!g.__dbPools) {
    const appSql = postgres(env().DATABASE_URL, { max: 10, onnotice: () => {} });
    const platformSql = postgres(env().DATABASE_PLATFORM_URL, { max: 5, onnotice: () => {} });
    g.__dbPools = {
      appSql,
      platformSql,
      app: drizzle(appSql, { schema }),
      platform: drizzle(platformSql, { schema }),
    };
  }
  return g.__dbPools;
}

/**
 * Run `fn` in a transaction scoped to one store. Row-level security limits
 * every query inside to rows of `storeId`. This is the only way store data is
 * read or written by the web server.
 */
export async function withStore<T>(storeId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (!/^[0-9a-f-]{36}$/i.test(storeId)) throw new Error("withStore: invalid store id");
  return pools().app.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.store_id', ${storeId}, true)`);
    return fn(tx);
  });
}

/**
 * Platform-level access that bypasses RLS. Use only for identity (accounts,
 * sessions), platform admin screens and worker sweeps that then hand each
 * item to withStore(). Cross-store reads of store data must be audited.
 */
export function platformDb(): Db {
  return pools().platform;
}

/** Store-less app connection (RLS applies, no store set → no store rows). */
export function appDb(): Db {
  return pools().app;
}

export async function closeDb() {
  if (g.__dbPools) {
    await Promise.all([g.__dbPools.appSql.end(), g.__dbPools.platformSql.end()]);
    g.__dbPools = undefined;
  }
}
