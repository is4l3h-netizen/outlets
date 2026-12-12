import { test, expect } from "@playwright/test";

const store = process.env.E2E_STORE ?? "http://localhost:3000/demo";

test("cart: add two products, change quantity, check out both", async ({ page }) => {
  await page.goto(`${store}/p/abaya`);
  await page.getByRole("button", { name: "أضف إلى السلة" }).click();
  await expect(page.getByRole("status").filter({ hasText: "أُضيف إلى السلة" })).toBeVisible();
  await page.goto(`${store}/p/ramadan-planner`);
  await page.getByRole("button", { name: "أضف إلى السلة" }).click();
  await expect(page.getByRole("link", { name: /السلة، 2 منتجات/ })).toBeVisible();

  await page.getByRole("link", { name: /السلة، 2/ }).click();
  await expect(page.getByRole("heading", { name: /السلة/ })).toBeVisible();
  await page.getByRole("button", { name: /زيادة كمية عباية/ }).click();
  await expect(page.getByRole("link", { name: /السلة، 3 منتجات/ })).toBeVisible();
  await page.getByRole("link", { name: /إتمام الشراء/ }).click();

  await expect(page.getByRole("heading", { name: "إتمام الشراء" })).toBeVisible();
  // 2 × 249 + 19 + 25 shipping
  await expect(page.getByRole("button", { name: /ادفع 542 ر.س/ })).toBeVisible();
});
