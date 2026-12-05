import { afterAll } from "vitest";

const base = process.env.TEST_DATABASE_BASE ?? "postgres://%ROLE%@localhost:5432/platform_test";
process.env.DATABASE_URL ??= base.replace("%ROLE%", "app_user");
process.env.DATABASE_PLATFORM_URL ??= base.replace("%ROLE%", "app_platform");
process.env.DATABASE_MIGRATOR_URL ??= base.replace("%ROLE%", "postgres");
process.env.STORAGE_DIR ??= "./.storage-test";
(process.env as Record<string, string>).NODE_ENV = "test";
process.env.PAYMENTS_DRIVER = "sandbox";

afterAll(async () => {
  const { closeDb } = await import("@/db/client");
  const { stopBoss } = await import("@/lib/queue");
  await stopBoss();
  await closeDb();
});
