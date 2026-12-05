/**
 * Creates a store and its owner on a live server (no demo data):
 *   tsx scripts/create-store.ts --email you@example.sa --name "صالح" --slug mystore --store "متجري"
 * Prints a generated password once; the owner sets up the authenticator app at first sign-in.
 * If the email already has an account, the store is added to it.
 */
import { parseArgs } from "node:util";
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { platformDb, closeDb } from "../src/db/client";
import { account } from "../src/db/schema";
import { addMember, createAccount } from "../src/modules/auth";
import { createStore } from "../src/modules/tenancy";
import { storeBaseUrl } from "../src/modules/fulfillment";
import { stopBoss } from "../src/lib/queue";
import { env } from "../src/lib/env";

async function main() {
  const { values: v } = parseArgs({
    options: {
      email: { type: "string" },
      name: { type: "string" },
      slug: { type: "string" },
      store: { type: "string" },
      charity: { type: "boolean", default: false },
      admin: { type: "boolean", default: false },
    },
  });
  if (!v.email || !v.slug || !v.store) throw new Error('Usage: --email you@example.sa --slug mystore --store "اسم المتجر" [--name "اسمك"] [--charity] [--admin]');
  const email = v.email.trim().toLowerCase();
  const [existing] = await platformDb().select().from(account).where(eq(account.email, email));
  let password: string | null = null;
  const owner =
    existing ??
    (await createAccount({ email, name: v.name ?? email.split("@")[0]!, password: (password = randomBytes(12).toString("base64url")), isPlatformAdmin: v.admin }));
  const s = await createStore({ slug: v.slug, name: { ar: v.store }, kind: v.charity ? "charity" : "commerce" });
  await addMember(s.id, owner.id, "owner");
  console.log(`\nStore:      ${storeBaseUrl(s.slug)}`);
  console.log(`Dashboard:  ${env().PLATFORM_URL}/admin`);
  console.log(`Email:      ${email}`);
  console.log(password ? `Password:   ${password}   (shown once; save it in a password manager)` : "Password:   (existing account, unchanged)");
}

main()
  .then(async () => {
    await stopBoss();
    await closeDb();
  })
  .catch(async (e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
