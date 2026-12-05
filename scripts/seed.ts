/**
 * Demo data for local development: a commerce store with a physical and a
 * digital product, and a charity store with a sandbox campaign. Both use the
 * built-in sandbox payment provider.
 */
import sharp from "sharp";
import { createStore } from "../src/modules/tenancy";
import { addMember, createAccount } from "../src/modules/auth";
import { saveConnection } from "../src/modules/payments";
import { addProductImage, attachDigitalFile, createProduct, setProductStatus, processImage } from "../src/modules/catalog";
import { createCampaign } from "../src/modules/donations";
import { saveShippingConnection } from "../src/modules/shipping";
import { saveCodSettings } from "../src/modules/cod";
import { storeBaseUrl } from "../src/modules/fulfillment";
import { closeDb } from "../src/db/client";
import { stopBoss } from "../src/lib/queue";
import { env } from "../src/lib/env";

const PASSWORD = "demo-password-123";

async function main() {
  const owner = await createAccount({ email: "owner@demo.test", name: "صالح (تجريبي)", password: PASSWORD, isPlatformAdmin: true });
  const shop = await createStore({ slug: "demo", name: { ar: "متجر تجريبي", en: "Demo Store" } });
  const charity = await createStore({ slug: "charity-demo", name: { ar: "جمعية تجريبية" }, kind: "charity" });
  for (const s of [shop, charity]) {
    await addMember(s.id, owner.id, "owner");
    await saveConnection(
      { storeId: s.id, accountId: owner.id, role: "owner" },
      { provider: "moyasar", mode: "test", publishableKey: "pk_test_demo", secretKey: "sk_test_demo", webhookSecret: "whsec_demo", providerAccountId: `sandbox-${s.slug}` },
    );
  }
  const actor = { storeId: shop.id, accountId: owner.id, role: "owner" as const };
  await saveShippingConnection(actor, { provider: "sandbox", mode: "test", webhookSecret: "ship_whsec_demo", pickup: { name: "مستودع المتجر التجريبي", phone: "0550000000", city: "الرياض", district: "العليا" } });
  await saveCodSettings(actor, { enabled: true, feeHalalas: 1000, maxHalalas: 200000 });
  const abaya = await createProduct(actor, {
    type: "physical",
    slug: "abaya",
    title: { ar: "عباية كريب سوداء", en: "Black crepe abaya" },
    description: { ar: "عباية يومية من قماش الكريب، خفيفة ومريحة." },
    status: "active",
    options: [{ ar: "المقاس" }],
    variants: [
      { sku: "ABAYA-52", optionValues: ["52"], priceHalalas: 24900, stockOnHand: 50 },
      { sku: "ABAYA-54", optionValues: ["54"], priceHalalas: 24900, stockOnHand: 1 },
    ],
  });
  const png = await sharp({ create: { width: 1200, height: 1200, channels: 3, background: "#1c1917" } }).png().toBuffer();
  const img = await addProductImage(actor, abaya.id, png, "image/png", { ar: "عباية سوداء" });
  await processImage(shop.id, img.id);

  const ebook = await createProduct(actor, {
    type: "digital",
    slug: "ramadan-planner",
    title: { ar: "مخطط رمضان (PDF)" },
    description: { ar: "ملف PDF للتخطيط اليومي في رمضان." },
    variants: [{ sku: "PLANNER-1", priceHalalas: 1900 }],
  });
  await attachDigitalFile(actor, ebook.id, { filename: "ramadan-planner.pdf", contentType: "application/pdf", data: Buffer.from("%PDF-1.4\n% demo file\n") });
  await setProductStatus(actor, ebook.id, "active");

  await createCampaign(
    { storeId: charity.id, accountId: owner.id, role: "owner" },
    {
      slug: "water",
      title: { ar: "سقيا الماء" },
      description: { ar: "حملة تجريبية لحفر بئر." },
      purpose: "حفر بئر ماء",
      beneficiaries: "أهالي قرية",
      goalHalalas: 5_000_000,
      suggestedAmounts: [5000, 10000, 50000],
      licenseNumber: "TEST-LICENSE",
      startsAt: new Date(),
      endsAt: new Date(Date.now() + 90 * 86400_000),
    },
  );
  console.log(`
Seeded.
  Dashboard: ${env().PLATFORM_URL}/admin   (owner@demo.test / ${PASSWORD}, TOTP set up on first login)
  Store:     ${storeBaseUrl("demo")}
  Charity:   ${storeBaseUrl("charity-demo")}/c/water
`);
}

main()
  .then(async () => {
    await stopBoss();
    await closeDb();
  })
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
