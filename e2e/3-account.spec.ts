import { test, expect } from "@playwright/test";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

const store = process.env.E2E_STORE ?? "http://demo.localhost:3000";
const outbox = path.resolve(process.env.STORAGE_DIR ?? "./.storage", "outbox");

/** Reads the newest code sent to this phone from the dev outbox (no WhatsApp/SMS keys in dev). */
async function latestCode(to: string, after: number) {
  for (let i = 0; i < 40; i++) {
    const files = (await readdir(outbox).catch(() => [] as string[])).filter((f) => Number(f.split("-")[0]) >= after).sort().reverse();
    for (const f of files) {
      const m = JSON.parse(await readFile(path.join(outbox, f), "utf8")) as { to: string; text: string; channel: string };
      if (m.to === to && (m.channel === "whatsapp" || m.channel === "sms")) return m.text.match(/\d{6}/)![0];
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("no code in outbox");
}

test("customer signs in with a WhatsApp code and sees their orders", async ({ page }) => {
  await page.goto(`${store}/`);
  await page.getByRole("link", { name: "حسابي" }).click();
  await expect(page.getByRole("heading", { name: "تسجيل الدخول" })).toBeVisible();
  const started = Date.now() - 1000;
  await page.getByLabel("رقم الجوال").fill("0551234567");
  await page.getByRole("button", { name: "أرسل رمز التحقق" }).click();
  await expect(page.getByText(/أرسلنا رمز التحقق عبر واتساب/)).toBeVisible();

  await page.getByLabel("رمز التحقق").fill("000000");
  await page.getByRole("button", { name: "تأكيد" }).click();
  await expect(page.getByText("الرمز غير صحيح")).toBeVisible();

  await page.getByLabel("رمز التحقق").fill(await latestCode("+966551234567", started));
  await page.getByRole("button", { name: "تأكيد" }).click();
  await expect(page.getByRole("heading", { name: "حسابي" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "طلباتي" })).toBeVisible();
  // orders from the purchase specs, linked to their status pages
  await page.getByRole("link", { name: /طلب #/ }).first().click();
  await expect(page).toHaveURL(/\/orders\//);

  await page.goto(`${store}/account`);
  await page.getByRole("button", { name: "تسجيل الخروج" }).click();
  await expect(page.getByRole("heading", { name: "تسجيل الدخول" })).toBeVisible();
});
