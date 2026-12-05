import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const store = process.env.E2E_STORE ?? "http://demo.localhost:3000";
const charity = process.env.E2E_CHARITY ?? "http://charity-demo.localhost:3000";

async function noCriticalA11y(page: Page) {
  const r = await new AxeBuilder({ page }).analyze();
  const critical = r.violations.filter((v) => v.impact === "critical");
  expect(critical.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
}

test("digital purchase on mobile: landing → checkout → pay (sandbox card) → download", async ({ page }) => {
  await page.goto(`${store}/p/ramadan-planner`);
  await noCriticalA11y(page);
  await page.getByRole("button", { name: /اشترِ واستلم الآن/ }).click();
  await expect(page.getByRole("heading", { name: "إتمام الشراء" })).toBeVisible();
  await noCriticalA11y(page);
  await page.getByLabel("رقم الجوال").fill("0551234567");
  await page.getByLabel(/البريد الإلكتروني/).fill("buyer@example.com");
  await page.getByRole("button", { name: /ادفع واستلم الآن/ }).click();
  await expect(page.getByText("بوابة دفع تجريبية تحاكي ميسر")).toBeVisible();
  await page.getByRole("button", { name: /ادفع ببطاقة اختبار/ }).click();
  await expect(page.getByText("تم الدفع بنجاح")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("ramadan-planner.pdf")).toBeVisible({ timeout: 20_000 });
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "تنزيل" }).click()]);
  expect(download.suggestedFilename()).toBe("ramadan-planner.pdf");
});

test("physical purchase: variant, national short address, totals with VAT and shipping", async ({ page }) => {
  await page.goto(`${store}/p/abaya`);
  await page.getByRole("button", { name: "اشترِ الآن" }).click();
  await expect(page.getByText("منها ضريبة القيمة المضافة")).toBeVisible();
  await expect(page.getByRole("button", { name: /ادفع 274 ر.س/ })).toBeVisible(); // 249 + 25 shipping
  await page.getByLabel("رقم الجوال").fill("0551234567");
  await page.getByLabel(/العنوان الوطني المختصر/).fill("RRRD2929");
  await page.getByLabel("المدينة").fill("الرياض");
  await page.getByRole("button", { name: /ادفع 274/ }).click();
  await page.getByRole("button", { name: /ادفع ببطاقة اختبار/ }).click();
  await expect(page.getByText("تم الدفع بنجاح")).toBeVisible({ timeout: 20_000 });
});

test("declined card: the order stays payable and can be retried", async ({ page }) => {
  await page.goto(`${store}/p/abaya`);
  await page.getByRole("button", { name: "اشترِ الآن" }).click();
  await page.getByLabel("رقم الجوال").fill("0551234567");
  await page.getByLabel("المدينة").fill("جدة");
  await page.getByRole("button", { name: /ادفع/ }).first().click();
  await page.getByRole("button", { name: /محاكاة رفض البطاقة/ }).click();
  await expect(page.getByText("لم يكتمل الدفع")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "أعد المحاولة" }).click();
  await page.getByRole("button", { name: /ادفع ببطاقة اختبار/ }).click();
  await expect(page.getByText("تم الدفع بنجاح")).toBeVisible({ timeout: 20_000 });
});

test("sandbox donation with receipt", async ({ page }) => {
  await page.goto(`${charity}/c/water`);
  await expect(page.getByText("هذه الحملة في بيئة التجربة")).toBeVisible();
  await noCriticalA11y(page);
  await page.locator("label", { hasText: "100 ر.س" }).click();
  await page.getByLabel(/رقم الجوال/).fill("0551112222");
  await page.getByRole("button", { name: "تبرّع الآن" }).click();
  await page.getByRole("button", { name: /ادفع ببطاقة اختبار/ }).click();
  await expect(page.getByText("تقبّل الله تبرعك")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/رقم الإيصال: TEST-/)).toBeVisible({ timeout: 20_000 });
});
