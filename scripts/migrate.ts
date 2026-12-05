/**
 * Applies Drizzle migrations as the schema owner, installs pg-boss's schema and
 * queues, and grants the runtime roles what they need.
 */
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { PgBoss } from "pg-boss";
import { QUEUES } from "../src/lib/queue";

export async function runMigrations(url = process.env.DATABASE_MIGRATOR_URL ?? "postgres://postgres@localhost:5432/platform") {
  const client = postgres(url, { max: 1, onnotice: () => {} });
  await migrate(drizzle(client), { migrationsFolder: "./drizzle" });

  const boss = new PgBoss({ connectionString: url, supervise: false, schedule: false });
  await boss.start();
  for (const q of Object.values(QUEUES)) {
    if (!(await boss.getQueue(q))) await boss.createQueue(q);
  }
  await boss.stop({ graceful: false });

  await client.unsafe(`
    GRANT USAGE ON SCHEMA pgboss TO app_user, app_platform;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA pgboss TO app_user, app_platform;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA pgboss TO app_user, app_platform;
    GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pgboss TO app_user, app_platform;
    ALTER DEFAULT PRIVILEGES IN SCHEMA pgboss GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_user, app_platform;
  `);
  // Runtime role passwords come from the environment, never from migrations.
  for (const [role, pw] of [["app_user", process.env.APP_USER_PASSWORD], ["app_platform", process.env.APP_PLATFORM_PASSWORD]] as const) {
    if (pw) await client.unsafe(`ALTER ROLE ${role} PASSWORD '${pw.replace(/'/g, "''")}'`);
  }
  await client.end();
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runMigrations().then(
    () => console.log("migrations applied"),
    (e) => {
      console.error(e);
      process.exit(1);
    },
  );
}
