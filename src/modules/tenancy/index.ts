import { eq, sql } from "drizzle-orm";
import { platformDb, withStore, appDb, type Tx } from "@/db/client";
import { store, storeDomain, auditLog, type I18nText } from "@/db/schema";
import { env } from "@/lib/env";

export function normalizeHost(host: string): string {
  return host.trim().toLowerCase().replace(/\.$/, "");
}

/** Returns the store id serving this Host header, or null. */
export async function resolveStoreByHost(host: string): Promise<string | null> {
  const rows = await appDb().execute<{ id: string | null }>(
    sql`select resolve_store_by_host(${normalizeHost(host)}) as id`,
  );
  return rows[0]?.id ?? null;
}

export const subdomainFor = (slug: string) => `${slug}.${env().ROOT_DOMAIN}`;

/** Platform operation: create a store with its default subdomain. */
export async function createStore(input: {
  slug: string;
  name: I18nText;
  kind?: "commerce" | "charity";
  actorAccountId?: string;
}) {
  if (!/^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$/.test(input.slug)) throw new Error("invalid slug");
  return platformDb().transaction(async (tx) => {
    const [s] = await tx
      .insert(store)
      .values({ slug: input.slug, name: input.name, kind: input.kind ?? "commerce" })
      .returning();
    await tx.insert(storeDomain).values({
      storeId: s!.id,
      hostname: subdomainFor(input.slug),
      kind: "subdomain",
      verifiedAt: new Date(),
    });
    await tx.insert(auditLog).values({
      storeId: s!.id,
      actorAccountId: input.actorAccountId,
      action: "store.created",
      target: s!.id,
    });
    return s!;
  });
}

export async function getStore(storeId: string) {
  return withStore(storeId, async (tx) => (await tx.select().from(store).where(eq(store.id, storeId)))[0] ?? null);
}

export async function addCustomDomain(storeId: string, hostname: string, actorAccountId: string) {
  return withStore(storeId, async (tx) => {
    const [d] = await tx
      .insert(storeDomain)
      .values({ storeId, hostname: normalizeHost(hostname), kind: "custom" })
      .returning();
    await audit(tx, storeId, actorAccountId, "domain.added", hostname);
    return d!;
  });
}

/** Append to the store's audit log inside the caller's transaction. */
export async function audit(
  tx: Tx,
  storeId: string | null,
  actorAccountId: string | null | undefined,
  action: string,
  target?: string | null,
  metadata: Record<string, unknown> = {},
) {
  await tx.insert(auditLog).values({ storeId, actorAccountId: actorAccountId ?? null, action, target, metadata });
}
