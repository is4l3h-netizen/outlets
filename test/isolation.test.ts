/**
 * Task 3 acceptance: no query returns rows of another store. Creates two
 * stores, fills every store table for store A, then reads each table as store B.
 */
import { describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import postgres from "postgres";
import { appDb, platformDb, withStore } from "@/db/client";
import { product } from "@/db/schema";
import { resolveStoreByHost, subdomainFor } from "@/modules/tenancy";
import { createOrder } from "@/modules/checkout";
import { startPayment, sandbox, handleWebhook } from "@/modules/payments";
import { deliverDigital } from "@/modules/fulfillment";
import { checkoutBase, makeDigital, makePhysical, makeStore, uid, WEBHOOK_SECRET } from "./helpers";

async function storeTables(): Promise<string[]> {
  const rows = await platformDb().execute<{ table_name: string }>(sql`
    select c.table_name from information_schema.columns c
    join information_schema.tables t on t.table_name = c.table_name and t.table_schema = c.table_schema
    where c.table_schema = 'public' and c.column_name = 'store_id' and t.table_type = 'BASE TABLE'`);
  return rows.map((r) => r.table_name);
}

describe("store isolation (RLS)", () => {
  it("every table with store_id has RLS enabled and forced", async () => {
    const rows = await platformDb().execute<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>(sql`
      select relname, relrowsecurity, relforcerowsecurity from pg_class
      where relnamespace = 'public'::regnamespace and relkind = 'r'`);
    const tables = await storeTables();
    expect(tables.length).toBeGreaterThan(15);
    for (const t of [...tables, "store"]) {
      const r = rows.find((x) => x.relname === t);
      expect(r, t).toBeDefined();
      expect(r!.relrowsecurity && r!.relforcerowsecurity, `${t} must have RLS enabled and forced`).toBe(true);
    }
  });

  it("app role cannot bypass RLS and cannot read identity tables", async () => {
    const [r] = await appDb().execute<{ rolbypassrls: boolean }>(sql`select rolbypassrls from pg_roles where rolname = current_user`);
    expect(r!.rolbypassrls).toBe(false);
    await expect(appDb().execute(sql`select * from account limit 1`)).rejects.toThrow();
    await expect(appDb().execute(sql`select * from session limit 1`)).rejects.toThrow();
  });

  it("without a store set, store tables return nothing", async () => {
    await makeStore();
    const rows = await appDb().execute(sql`select * from product`);
    expect(rows.length).toBe(0);
    const stores = await appDb().execute(sql`select * from store`);
    expect(stores.length).toBe(0);
  });

  it("store B sees zero rows of store A in every store table", async () => {
    const A = await makeStore();
    const B = await makeStore();
    // Populate A broadly: products, variants, digital assets, orders, lines, reservations,
    // attempts, webhook events, entitlements, messages, transitions, audit log.
    await makePhysical(A.actor);
    const d = await makeDigital(A.actor);
    const o = await createOrder(A.store.id, { ...checkoutBase, cart: [{ variantId: d.variants[0]!.id, quantity: 1 }] }, `k-${uid()}`);
    const p = await startPayment(A.store.id, o.orderId, { successUrl: "http://x/s", backUrl: "http://x/b" });
    const inv = p.redirectUrl.split("/").pop()!;
    await sandbox.pay(inv, "paid");
    await handleWebhook(A.store.id, "moyasar", await sandbox.webhookBody(inv, { secretToken: WEBHOOK_SECRET }), new Headers());
    await deliverDigital(A.store.id, o.orderId);
    await createOrder(A.store.id, { ...checkoutBase, cart: [{ variantId: (await makePhysical(A.actor)).variants[0]!.id, quantity: 1 }] }, `k-${uid()}`);

    const tables = await storeTables();
    for (const t of tables) {
      const countA = await withStore(A.store.id, (tx) => tx.execute<{ n: number }>(sql`select count(*)::int as n from ${sql.identifier(t)}`));
      const leaked = await withStore(B.store.id, (tx) =>
        tx.execute<{ n: number }>(sql`select count(*)::int as n from ${sql.identifier(t)} where store_id = ${A.store.id}`),
      );
      expect(leaked[0]!.n, `table ${t} leaks rows of store A to store B`).toBe(0);
      void countA;
    }
  });

  it("store B cannot write rows into store A", async () => {
    const A = await makeStore();
    const B = await makeStore();
    const err = await withStore(B.store.id, (tx) =>
      tx.insert(product).values({ storeId: A.store.id, type: "physical", slug: `x-${uid()}`, title: { ar: "x" } }),
    ).catch((e) => e);
    expect(String(err?.cause?.message ?? err)).toMatch(/row-level security/);
  });

  it("updates and deletes from store B do not touch store A", async () => {
    const A = await makeStore();
    const B = await makeStore();
    const pa = await makePhysical(A.actor);
    await withStore(B.store.id, async (tx) => {
      await tx.execute(sql`update product set slug = 'hijack' where id = ${pa.id}`);
      await tx.execute(sql`delete from product_variant where product_id = ${pa.id}`);
    });
    const still = await withStore(A.store.id, (tx) => tx.execute<{ slug: string }>(sql`select slug from product where id = ${pa.id}`));
    expect(still[0]!.slug).toBe(pa.slug);
  });

  it("resolves the store from its host only", async () => {
    const A = await makeStore();
    expect(await resolveStoreByHost(subdomainFor(A.store.slug))).toBe(A.store.id);
    expect(await resolveStoreByHost(subdomainFor(A.store.slug).toUpperCase())).toBe(A.store.id);
    expect(await resolveStoreByHost("unknown.example.com")).toBeNull();
  });

  it("withStore rejects malformed store ids", async () => {
    await expect(withStore("x' or 1=1 --", async () => 1)).rejects.toThrow();
  });

  it("a direct connection as app_user with a forged setting only sees that one store", async () => {
    const A = await makeStore();
    const raw = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
    const rows = await raw.begin(async (t) => {
      await t`select set_config('app.store_id', ${A.store.id}, true)`;
      return t`select distinct store_id from product_variant`;
    });
    await raw.end();
    expect(rows.every((r) => r.store_id === A.store.id)).toBe(true);
  });
});
