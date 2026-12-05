import postgres from "postgres";
import { rm } from "node:fs/promises";

/** Recreates the test database and applies all migrations once per run. */
export default async function setup() {
  const base = process.env.TEST_DATABASE_BASE ?? "postgres://%ROLE%@localhost:5432/platform_test";
  const adminUrl = base.replace("%ROLE%", "postgres").replace(/\/[^/]+$/, "/postgres");
  const dbName = base.split("/").pop()!;
  const admin = postgres(adminUrl, { max: 1, onnotice: () => {} });
  await admin.unsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
  await admin.unsafe(`CREATE DATABASE ${dbName}`);
  await admin.end();
  await rm("./.storage-test", { recursive: true, force: true });
  const { runMigrations } = await import("../scripts/migrate");
  await runMigrations(base.replace("%ROLE%", "postgres"));
}
