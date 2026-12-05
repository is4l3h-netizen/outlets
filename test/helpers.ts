import { randomUUID } from "node:crypto";
import { createStore } from "@/modules/tenancy";
import { addMember, createAccount } from "@/modules/auth";
import { saveConnection } from "@/modules/payments";
import { createProduct, type Actor, attachDigitalFile, setProductStatus } from "@/modules/catalog";
import type { Role } from "@/modules/auth/permissions";

export const uid = () => randomUUID().slice(0, 8);

export const WEBHOOK_SECRET = "whsec_test_123";

export async function makeStore(kind: "commerce" | "charity" = "commerce", opts: { paymentMode?: "test" | "live" | null } = {}) {
  const slug = `s-${uid()}`;
  const s = await createStore({ slug, name: { ar: `متجر ${slug}` }, kind });
  const owner = await createAccount({ email: `${slug}@example.com`, name: "Owner", password: "correct-horse-battery" });
  await addMember(s.id, owner.id, "owner");
  const actor: Actor = { storeId: s.id, accountId: owner.id, role: "owner" };
  const mode = opts.paymentMode === undefined ? "test" : opts.paymentMode;
  if (mode) {
    await saveConnection(actor, {
      provider: "moyasar",
      mode,
      publishableKey: `pk_${mode}_x`,
      secretKey: `sk_${mode}_${uid()}`,
      webhookSecret: WEBHOOK_SECRET,
      providerAccountId: `acct-${slug}`,
    });
  }
  return { store: s, owner, actor };
}

export async function makeMember(storeId: string, role: Role) {
  const a = await createAccount({ email: `${role}-${uid()}@example.com`, name: role, password: "correct-horse-battery" });
  await addMember(storeId, a.id, role);
  return { account: a, actor: { storeId, accountId: a.id, role } as Actor };
}

export async function makePhysical(actor: Actor, stock = 5, price = 10000) {
  return createProduct(actor, {
    type: "physical",
    slug: `p-${uid()}`,
    title: { ar: "قميص" },
    status: "active",
    options: [{ ar: "المقاس" }],
    variants: [
      { sku: `M-${uid()}`, optionValues: ["M"], priceHalalas: price, stockOnHand: stock },
      { sku: `L-${uid()}`, optionValues: ["L"], priceHalalas: price, stockOnHand: stock },
    ],
  });
}

export async function makeDigital(actor: Actor, price = 4900) {
  const p = await createProduct(actor, {
    type: "digital",
    slug: `d-${uid()}`,
    title: { ar: "كتاب إلكتروني" },
    variants: [{ sku: `EB-${uid()}`, priceHalalas: price }],
  });
  await attachDigitalFile(actor, p.id, { filename: "book.pdf", contentType: "application/pdf", data: Buffer.from("%PDF-1.4 test book") });
  await setProductStatus(actor, p.id, "active");
  return p;
}

export const checkoutBase = {
  phone: "0551234567",
  name: "عميل",
  email: "buyer@example.com",
  address: { city: "الرياض", shortAddress: "RRRD2929" },
};
