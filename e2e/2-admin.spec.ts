import { test, expect, type Page } from "@playwright/test";
import sharp from "sharp";
import { totpCode } from "../src/lib/totp";

/** Dashboard section by name: bottom bar on phones, else the "المزيد" sheet (or the sidebar on desktop). */
async function openSection(page: Page, name: string) {
  const link = page.getByRole("link", { name, exact: true });
  if (!(await link.first().isVisible())) await page.getByRole("button", { name: "المزيد" }).click();
  await link.first().click();
}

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
  await expect(page.getByText("طلبات مدفوعة اليوم")).toBeVisible();
  await openSection(page, "الطلبات");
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
  // AI draft from the merchant's keywords (+ optional photo) → review → save with the photo attached.
  await openSection(page, "المنتجات");
  await page.getByRole("link", { name: "منتج جديد" }).click();
  const png = await sharp({ create: { width: 800, height: 800, channels: 3, background: "#222" } }).png().toBuffer();
  await page.locator('input[name="aiImage"]').setInputFiles({ name: "abaya.png", mimeType: "image/png", buffer: png });
  await page.getByLabel("الكلمات المفتاحية").fill("مبخرة نحاسية، عود، بخور");
  await page.getByLabel("وصف مختصر").fill("مبخرة من النحاس للمجالس");
  await page.getByRole("button", { name: "اكتب المسودة" }).click();
  await expect(page.getByText(/مسودة مقترحة من الذكاء الاصطناعي/)).toBeVisible();
  await expect(page.getByLabel("الاسم بالعربية")).toHaveValue("مبخرة نحاسية");
  await expect(page.getByLabel("الوصف")).toHaveValue(/• /);
  await page.getByLabel("السعر (ر.س شامل الضريبة)").fill("120");
  await page.getByRole("button", { name: "حفظ كمسودة" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "مبخرة نحاسية" })).toBeVisible();
  // Edit page: change the price, add stock, publish; the list shows it.
  await page.getByLabel("السعر", { exact: true }).fill("135");
  await page.getByRole("button", { name: "حفظ", exact: true }).click();
  await expect(page.getByText("حُفظ الخيار")).toBeVisible();
  await page.getByLabel("الكمية").fill("7");
  await page.getByRole("button", { name: "إضافة", exact: true }).click();
  await expect(page.getByText("حُدّث المخزون")).toBeVisible();
  await page.getByRole("button", { name: "نشر في المتجر" }).click();
  await expect(page.getByText("نُشر المنتج")).toBeVisible();
  await openSection(page, "المنتجات");
  await expect(page.getByRole("link", { name: "مبخرة نحاسية" }).first()).toBeVisible();

  // The owner can enter the store's own AI key in settings.
  await page.goto("/admin/settings#ai");
  await expect(page.getByRole("heading", { name: /الذكاء الاصطناعي/ })).toBeVisible();
  await expect(page.getByText(/تستخدم الآن رصيد المنصة: \d+ من/)).toBeVisible();
  // The store's own WhatsApp, SMS and Maps keys live in the same settings page.
  await expect(page.getByRole("heading", { name: /الربط: الرسائل والخرائط/ })).toBeVisible();
  await expect(page.getByLabel("معرّف رقم الهاتف (Phone number ID)")).toBeVisible();

  // SEO/AEO: AI suggestion for a product, review, save; per-store robots, sitemap, llms.txt and JSON-LD.
  await openSection(page, "الظهور في البحث");
  await expect(page.getByRole("heading", { name: "تقرير المنتجات" })).toBeVisible();
  await page.getByRole("link", { name: "تحسين" }).first().click();
  await page.getByRole("button", { name: "اقترح بالذكاء الاصطناعي" }).click();
  await expect(page).toHaveURL(/\?s=/);
  await expect(page.getByLabel("عنوان البحث")).not.toHaveValue("");
  await page.getByRole("button", { name: "حفظ" }).click();
  await expect(page.getByText("تم الحفظ.")).toBeVisible();

  // Stores live at <platform>/<slug>; crawlers read robots.txt at the host root.
  const host = "http://localhost:3000/demo";
  const fetchText = async (url: string) => (await page.goto(url))!.text();
  const robots = await fetchText("http://localhost:3000/robots.txt");
  expect(robots).toContain("User-agent: GPTBot");
  expect(robots).toContain("Disallow: /*/checkout");
  expect(robots).toContain(`Sitemap: ${host}/sitemap.xml`);
  const sitemap = await fetchText(`${host}/sitemap.xml`);
  const loc = sitemap.match(/<loc>([^<]*\/p\/[^<]+)<\/loc>/)?.[1];
  expect(loc).toBeTruthy();
  expect(await fetchText(`${host}/llms.txt`)).toContain("## المنتجات");
  expect(loc!.startsWith(`${host}/p/`)).toBe(true);
  const html = await fetchText(loc!);
  expect(html).toContain('"@type":"Product"');
  expect(html).toContain(`rel="canonical" href="${loc}"`);
  // (Old-subdomain → path redirect is covered in test/routing.test.ts: locally both share
  // localhost:3000, so Next turns the redirect into a relative one.)
  await page.goto("/admin");

  await openSection(page, "سجل التدقيق");
  await expect(page.getByText("member.added").first()).toBeVisible();
});
