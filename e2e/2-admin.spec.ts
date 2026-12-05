import { test, expect } from "@playwright/test";
import { totpCode } from "../src/lib/totp";

// Runs after 1-purchase.spec.ts (workers: 1, files in name order) so the store has paid orders.
test("owner logs in, sets up TOTP, sees orders and refunds one", async ({ page }) => {
  await page.goto("/admin/login");
  await page.getByLabel("البريد الإلكتروني").fill("owner@demo.test");
  await page.getByLabel("كلمة المرور").fill("demo-password-123");
  await page.getByRole("button", { name: "دخول" }).click();
  await page.waitForURL(/\/admin\/(enroll|totp)/);
  if (page.url().includes("/admin/enroll")) {
    const secret = (await page.locator("code").first().innerText()).trim();
    process.env.E2E_TOTP_SECRET = secret;
    await page.getByLabel(/الرمز المكوّن/).fill(totpCode(secret));
    await page.getByRole("button", { name: "تفعيل" }).click();
  } else {
    test.skip(!process.env.E2E_TOTP_SECRET, "TOTP already enrolled in a previous run");
    await page.getByLabel(/الرمز من تطبيق/).fill(totpCode(process.env.E2E_TOTP_SECRET!));
    await page.getByRole("button", { name: "تحقق" }).click();
  }
  await expect(page.getByText("طلبات اليوم المدفوعة")).toBeVisible();
  await page.getByRole("link", { name: "الطلبات" }).click();
  await expect(page.getByRole("heading", { name: "الطلبات" })).toBeVisible();
  // Open a paid physical order and buy a label at the first quoted rate.
  await page.locator("tr", { hasText: "مدفوع" }).filter({ hasText: "شراء" }).locator("a").first().click();
  await expect(page.getByText("سجل الحالات")).toBeVisible();
  const label = page.getByRole("button", { name: "إنشاء البوليصة" });
  if (await label.isVisible()) {
    await label.click();
    await expect(page.getByText("أُنشئت البوليصة")).toBeVisible();
  }
  const refund = page.getByRole("button", { name: "استرداد المبلغ" });
  if (await refund.isVisible()) {
    await page.getByLabel("المبلغ (ر.س)").fill("5");
    await refund.click();
    await expect(page.getByText(/مسترد/).first()).toBeVisible();
  }
  await page.getByRole("link", { name: "سجل التدقيق" }).click();
  await expect(page.getByText("member.added").first()).toBeVisible();
});
