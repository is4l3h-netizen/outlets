import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests against a running app (web + worker) with seeded demo data:
 *   pnpm build && pnpm db:seed && pnpm start & pnpm worker & pnpm e2e
 * Uses a mid-range mobile profile, as the plan targets mobile first.
 */
export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  workers: 1,
  use: {
    ...devices["Pixel 7"],
    locale: "ar-SA",
    baseURL: process.env.E2E_BASE ?? "http://localhost:3000",
    launchOptions: process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
    trace: "retain-on-failure",
  },
});
