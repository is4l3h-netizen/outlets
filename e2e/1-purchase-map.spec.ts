import { test, expect } from "@playwright/test";

const store = process.env.E2E_STORE ?? "http://localhost:3000/demo";
const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");

test.use({ geolocation: { latitude: 24.6911, longitude: 46.6853 }, permissions: ["geolocation"] });

test("checkout address filled from the device location on the map", async ({ page }) => {
  // No external calls in tests: blank map tiles and a fixed geocoder answer.
  await page.route(/tile\.openstreetmap\.org/, (r) => r.fulfill({ contentType: "image/png", body: PIXEL }));
  let asked: URL | null = null;
  await page.route("**/geo/reverse**", (r) => {
    asked = new URL(r.request().url());
    return r.fulfill({
      json: {
        address: {
          lat: 24.6911, lng: 46.6853, city: "الرياض", district: "العليا", street: "طريق الملك فهد",
          buildingNumber: "2929", postCode: "12211", shortAddress: "RRRD2929",
          formatted: "2929، طريق الملك فهد، العليا، الرياض", source: "spl",
        },
      },
    });
  });

  await page.goto(`${store}/p/abaya`);
  await page.getByRole("button", { name: "اشترِ الآن" }).click();
  await page.getByRole("button", { name: /موقعي الحالي/ }).click();
  await expect(page.getByRole("application", { name: /خريطة/ })).toBeVisible();
  await expect(page.getByText("عبّأنا العنوان من الخريطة")).toBeVisible({ timeout: 15_000 });
  expect(asked!.searchParams.get("lat")).toBe("24.691100");
  await expect(page.getByLabel("المدينة")).toHaveValue("الرياض");
  await expect(page.getByLabel("الحي")).toHaveValue("العليا");
  await expect(page.getByLabel(/العنوان الوطني المختصر/)).toHaveValue("RRRD2929");
  await expect(page.getByLabel("تفاصيل إضافية")).toHaveValue("طريق الملك فهد، مبنى 2929");

  // Customer can still correct a field before paying.
  await page.getByLabel("تفاصيل إضافية").fill("طريق الملك فهد، مبنى 2929، البوابة الشمالية");
  await page.getByLabel("رقم الجوال").fill("0551234567");
  await page.getByRole("button", { name: /^ادفع/ }).click();
  await page.getByRole("button", { name: /ادفع ببطاقة اختبار/ }).click();
  await expect(page.getByText("تم الدفع بنجاح")).toBeVisible({ timeout: 20_000 });
});

test("location permission denied: the customer is told to use the map, fields stay editable", async ({ browser }) => {
  const ctx = await browser.newContext({ permissions: [] });
  const page = await ctx.newPage();
  await page.route(/tile\.openstreetmap\.org/, (r) => r.fulfill({ contentType: "image/png", body: PIXEL }));
  await page.goto(`${store}/p/abaya`);
  await page.getByRole("button", { name: "اشترِ الآن" }).click();
  await page.getByRole("button", { name: /موقعي الحالي/ }).click();
  await expect(page.getByText(/لم يُسمح بالوصول للموقع|تعذر قراءة العنوان/)).toBeVisible({ timeout: 15_000 });
  await page.getByLabel("المدينة").fill("جدة");
  await expect(page.getByLabel("المدينة")).toHaveValue("جدة");
  await ctx.close();
});
