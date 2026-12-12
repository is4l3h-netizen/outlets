/**
 * Store identity and policies. The Saudi E-Commerce Law (art. 6) requires a
 * store to show who it is (name, CR or freelance document, address, contact);
 * the right to cancel within 7 days of receipt (art. 13) and the Personal Data
 * Protection Law make returns and privacy policies necessary. Empty policies
 * fall back to default texts the owner can edit.
 */
import { eq } from "drizzle-orm";
import { z } from "zod";
import { withStore } from "@/db/client";
import { store, type PolicyKind, type StoreLegal, type StorePolicies } from "@/db/schema";
import { assertPermission } from "../auth";
import type { Actor } from "../catalog";
import { audit } from "../tenancy";

export const POLICY_KINDS: PolicyKind[] = ["returns", "shipping", "privacy", "terms"];
export const POLICY_TITLES: Record<PolicyKind, string> = {
  returns: "سياسة الاستبدال والاسترجاع",
  shipping: "سياسة الشحن والتوصيل",
  privacy: "سياسة الخصوصية",
  terms: "الشروط والأحكام",
};

const opt = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v ? v : undefined));

export const legalInput = z.object({
  legalName: opt(200),
  crKind: z.enum(["cr", "freelance"]).optional(),
  crNumber: opt(20).refine((v) => !v || /^\d{6,15}$/.test(v), "رقم السجل أو الوثيقة أرقام فقط"),
  businessCenterUrl: opt(300).refine((v) => !v || /^https:\/\/[^\s]+$/.test(v), "رابط التوثيق يبدأ بـ https://"),
  address: opt(300),
  phone: opt(20).refine((v) => !v || /^\+?[\d\s-]{8,20}$/.test(v), "رقم التواصل غير صحيح"),
  email: opt(200).refine((v) => !v || z.email().safeParse(v).success, "البريد غير صحيح"),
});

export const policiesInput = z.object(Object.fromEntries(POLICY_KINDS.map((k) => [k, opt(20_000)])) as Record<PolicyKind, ReturnType<typeof opt>>);

/** ZATCA VAT number: 15 digits, starting and ending with 3. */
export const vatNumberInput = opt(15).refine((v) => !v || /^3\d{13}3$/.test(v), "الرقم الضريبي 15 رقمًا يبدأ وينتهي بـ 3");

export async function getStoreLegal(storeId: string) {
  const [s] = await withStore(storeId, (tx) =>
    tx.select({ legal: store.legal, policies: store.policies, vatNumber: store.vatNumber }).from(store).where(eq(store.id, storeId)),
  );
  return { legal: s?.legal ?? {}, policies: s?.policies ?? {}, vatNumber: s?.vatNumber ?? null };
}

export async function saveStoreLegal(actor: Actor, raw: z.input<typeof legalInput> & { vatNumber?: string }): Promise<StoreLegal> {
  assertPermission(actor, "settings.store");
  const { vatNumber: rawVat, ...rest } = raw;
  const legal = legalInput.parse(rest);
  const vatNumber = vatNumberInput.parse(rawVat) ?? null;
  await withStore(actor.storeId, async (tx) => {
    await tx.update(store).set({ legal, vatNumber }).where(eq(store.id, actor.storeId));
    await audit(tx, actor.storeId, actor.accountId, "store.legal_saved", actor.storeId, { fields: Object.keys(legal) });
  });
  return legal;
}

export async function saveStorePolicies(actor: Actor, raw: z.input<typeof policiesInput>): Promise<StorePolicies> {
  assertPermission(actor, "settings.store");
  const parsed = policiesInput.parse(raw);
  const policies = Object.fromEntries(Object.entries(parsed).filter(([, v]) => v)) as StorePolicies;
  await withStore(actor.storeId, async (tx) => {
    await tx.update(store).set({ policies }).where(eq(store.id, actor.storeId));
    await audit(tx, actor.storeId, actor.accountId, "store.policies_saved", actor.storeId, { custom: Object.keys(policies) });
  });
  return policies;
}

/** What the store still has to fill before it may sell (shown in the dashboard). */
export function missingLegal(legal: StoreLegal): string[] {
  const out: string[] = [];
  if (!legal.crNumber) out.push("رقم السجل التجاري أو وثيقة العمل الحر");
  if (!legal.phone && !legal.email) out.push("وسيلة تواصل (جوال أو بريد)");
  if (!legal.address) out.push("العنوان");
  return out;
}

/** The policy text to show: the store's own, or the default filled with its details. */
export function policyText(kind: PolicyKind, ctx: { storeName: string; legal: StoreLegal; policies: StorePolicies }): { text: string; isDefault: boolean } {
  const own = ctx.policies[kind];
  if (own) return { text: own, isDefault: false };
  return { text: DEFAULTS[kind](ctx.storeName, contactLine(ctx.legal)), isDefault: true };
}

const contactLine = (l: StoreLegal) =>
  [l.phone && `الجوال: ${l.phone}`, l.email && `البريد: ${l.email}`].filter(Boolean).join(" · ") || "صفحة «حسابي» في المتجر";

const DEFAULTS: Record<PolicyKind, (name: string, contact: string) => string> = {
  returns: (name, contact) => `يحق لك إلغاء الطلب أو إرجاع المنتج خلال 7 أيام من تاريخ استلامه، ما لم يكن مستخدمًا أو تالفًا بسببك، وبحالته وتغليفه الأصلي.

لا يشمل الإرجاع:
- المنتجات المصنوعة أو المعدّلة حسب طلبك.
- المنتجات الرقمية بعد تنزيلها أو فتحها.
- المنتجات سريعة التلف، ومنتجات العناية الشخصية بعد فتحها.

إذا وصلك المنتج تالفًا أو مختلفًا عن الطلب، نتحمّل تكلفة الإرجاع ونستبدله أو نعيد المبلغ كاملًا. في غير ذلك يتحمّل العميل تكلفة شحن الإرجاع.

يُعاد المبلغ بطريقة الدفع نفسها خلال 14 يومًا من استلامنا للمنتج المرتجع.

لطلب إرجاع تواصل مع ${name}: ${contact}، واذكر رقم الطلب.`,
  shipping: (name, contact) => `نشحن طلبات ${name} داخل المملكة العربية السعودية.

- نجهّز الطلب خلال 1 إلى 3 أيام عمل من تأكيده.
- مدة التوصيل المعتادة من 2 إلى 7 أيام عمل حسب المدينة وشركة الشحن.
- تصلك رسالة برقم التتبع عند خروج الطلب للشحن، ويمكنك متابعة طلبك من رابط الطلب.
- تكلفة الشحن تظهر قبل الدفع في صفحة إتمام الشراء.
- المنتجات الرقمية تصلك برابط تنزيل فور الدفع، بلا شحن.

لأي استفسار عن الشحن: ${contact}.`,
  privacy: (name, contact) => `يحترم ${name} خصوصيتك ويعالج بياناتك الشخصية وفق نظام حماية البيانات الشخصية في المملكة العربية السعودية.

البيانات التي نجمعها: الاسم، رقم الجوال، البريد الإلكتروني، عنوان التوصيل وموقعه، وتفاصيل الطلبات. لا نحفظ بيانات بطاقتك؛ الدفع يتم لدى مزود دفع مرخّص.

لماذا نستخدمها: لتنفيذ طلبك وتوصيله، وإرسال تأكيد الطلب وحالة الشحن، وتسجيل دخولك برمز التحقق، وخدمتك عند التواصل معنا، والوفاء بالالتزامات النظامية مثل الفواتير الضريبية.

مع من نشاركها: بالقدر اللازم فقط مع مزود الدفع، وشركة الشحن، ومزودي الرسائل (البريد والرسائل النصية وواتساب)، والجهات الرسمية عند الطلب النظامي. لا نبيع بياناتك.

ملفات تعريف الارتباط: نستخدم الضروري منها لتشغيل المتجر، ولا نفعّل أدوات القياس والإعلانات إلا بموافقتك، ويمكنك تغيير اختيارك من أسفل الصفحة.

مدة الحفظ: نحتفظ ببيانات الطلبات المدة التي تتطلبها الأنظمة (منها حفظ الفواتير)، ثم نحذفها أو نجعلها غير معرّفة.

حقوقك: الاطلاع على بياناتك، وطلب نسخة منها، وتصحيحها، وطلب حذفها متى لم يعد لحفظها مسوّغ نظامي. تواصل معنا: ${contact}.`,
  terms: (name, contact) => `باستخدامك متجر ${name} أو الشراء منه فأنت توافق على هذه الشروط.

- الأسعار بالريال السعودي وشاملة ضريبة القيمة المضافة، وتظهر التكلفة الكاملة (المنتجات والشحن وأي رسوم) قبل الدفع.
- يُعدّ الطلب مؤكدًا بعد نجاح الدفع، أو بعد تأكيد رقم الجوال في طلبات الدفع عند الاستلام.
- نحجز الكمية لك 15 دقيقة أثناء الدفع. إذا تعذر توفير منتج بعد الدفع نعيد مبلغه كاملًا.
- صور المنتجات للتوضيح، وقد تختلف الألوان قليلًا حسب الشاشة.
- الإلغاء والاسترجاع وفق سياسة الاستبدال والاسترجاع المنشورة في المتجر.
- تسري أنظمة المملكة العربية السعودية، ومنها نظام التجارة الإلكترونية، على هذه الشروط وأي خلاف ينشأ عنها.

للتواصل: ${contact}.`,
};
