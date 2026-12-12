import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const store = process.env.E2E_STORE ?? "http://localhost:3000/demo";

test("store home: bento welcome, perks and product grid, no critical a11y issues", async ({ page }) => {
  await page.goto(`${store}/`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("متجر تجريبي");
  await expect(page.getByText("دفع آمن", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "تصفّح المنتجات" }).click();
  await expect(page).toHaveURL(/#products$/);
  const products = page.locator("#products");
  await expect(products.getByRole("link", { name: /عباية كريب سوداء/ })).toBeVisible();
  await expect(products.getByRole("link", { name: /مخطط رمضان/ })).toContainText("رقمي");
  const r = await new AxeBuilder({ page }).analyze();
  expect(r.violations.filter((v) => ["critical", "serious"].includes(v.impact ?? "")).map((v) => `${v.id}: ${v.help}`)).toEqual([]);
});

test("footer links to the store policies; default returns policy shows the 7-day right", async ({ page }) => {
  await page.goto(`${store}/`);
  await page.getByRole("navigation", { name: "سياسات المتجر" }).getByRole("link", { name: "سياسة الاستبدال والاسترجاع" }).click();
  await expect(page).toHaveURL(/\/policies\/returns$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("سياسة الاستبدال والاسترجاع");
  await expect(page.getByText(/خلال 7 أيام من تاريخ استلامه/)).toBeVisible();
});
