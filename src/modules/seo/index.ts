/**
 * Search (SEO) and answer-engine (AEO) optimisation for storefronts.
 *
 * - Settings: store title/description/about/FAQ, search-console verification,
 *   whether AI search crawlers may read the store; per product title,
 *   description, keywords and FAQ.
 * - Output: page metadata, schema.org JSON-LD (Product + Offer, FAQPage,
 *   BreadcrumbList, Organization/OnlineStore, WebSite), robots.txt,
 *   sitemap.xml and llms.txt per store host.
 * - Report: a per-product checklist with a score and what to fix.
 * - AI: suggest SEO fields and customer FAQs from the store's own data, as
 *   drafts that a person saves.
 */
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { withStore } from "@/db/client";
import { aiCallLog, product, store, type ProductSeo, type StoreSeo } from "@/db/schema";
import { AppError, notFound } from "@/lib/errors";
import { formatSar } from "@/lib/money";
import { assertPermission } from "../auth";
import type { Actor } from "../catalog";
import { audit } from "../tenancy";
import { runAiTask } from "../ai";

export const LIMITS = { titleMin: 30, titleMax: 60, descMin: 70, descMax: 160, faqMax: 8, bodyMin: 150 };

/** User agents of AI search/answer crawlers, controlled together by allowAiCrawlers. */
export const AI_CRAWLERS = ["GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot", "Claude-SearchBot", "PerplexityBot", "Google-Extended", "Applebot-Extended", "CCBot"];

/** Paths that are private or useless to index. */
const PRIVATE_PATHS = ["/checkout", "/orders/", "/d/", "/resume/", "/account", "/geo/", "/media/"];

const faqItem = z.object({ q: z.string().trim().min(3).max(200), a: z.string().trim().min(2).max(800) });
const faqList = z.array(faqItem).max(LIMITS.faqMax);

const productSeoInput = z.object({
  title: z.string().trim().max(120).optional(),
  description: z.string().trim().max(300).optional(),
  keywords: z.string().trim().max(300).optional(),
  faq: faqList.default([]),
});

const storeSeoInput = z.object({
  title: z.string().trim().max(120).optional(),
  description: z.string().trim().max(300).optional(),
  about: z.string().trim().max(1500).optional(),
  googleVerification: z.string().trim().max(200).regex(/^[\w-]*$/, "رمز التحقق غير صالح").optional(),
  bingVerification: z.string().trim().max(200).regex(/^[\w-]*$/, "رمز التحقق غير صالح").optional(),
  allowAiCrawlers: z.boolean().default(true),
  faq: faqList.default([]),
});

const blankToUndefined = <T extends Record<string, unknown>>(o: T): T =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === "string" && v === "" ? undefined : v])) as T;

// ───────────── settings ─────────────

export async function getStoreSeo(storeId: string): Promise<StoreSeo> {
  const [row] = await withStore(storeId, (tx) => tx.select({ seo: store.seo }).from(store).where(eq(store.id, storeId)));
  return row?.seo ?? {};
}

export async function saveStoreSeo(actor: Actor, raw: z.input<typeof storeSeoInput>) {
  assertPermission(actor, "seo.manage");
  const seo = blankToUndefined(storeSeoInput.parse(raw));
  await withStore(actor.storeId, async (tx) => {
    await tx.update(store).set({ seo }).where(eq(store.id, actor.storeId));
    await audit(tx, actor.storeId, actor.accountId, "seo.store_saved", actor.storeId);
  });
  return seo;
}

export async function saveProductSeo(actor: Actor, productId: string, raw: z.input<typeof productSeoInput>) {
  assertPermission(actor, "seo.manage");
  const seo = blankToUndefined(productSeoInput.parse(raw));
  await withStore(actor.storeId, async (tx) => {
    const rows = await tx.update(product).set({ seo, updatedAt: new Date() }).where(eq(product.id, productId)).returning({ id: product.id });
    if (rows.length === 0) throw notFound("المنتج");
    await audit(tx, actor.storeId, actor.accountId, "seo.product_saved", productId);
  });
  return seo;
}

// ───────────── report ─────────────

type ReportProduct = {
  slug: string;
  title: { ar: string };
  description: { ar: string };
  seo: ProductSeo;
  images: { alt: { ar: string } }[];
};

export type SeoCheck = { id: string; ok: boolean; label: string; hint?: string };

/** Checklist for one product page, with a 0–100 score. */
export function productSeoReport(p: ReportProduct) {
  const title = p.seo.title || p.title.ar;
  const desc = p.seo.description || "";
  const kw = p.seo.keywords?.split(/[،,]/)[0]?.trim();
  const checks: SeoCheck[] = [
    {
      id: "title",
      ok: title.length >= LIMITS.titleMin && title.length <= LIMITS.titleMax,
      label: "عنوان البحث بين 30 و60 حرفاً",
      hint: `الطول الحالي ${title.length}`,
    },
    {
      id: "description",
      ok: desc.length >= LIMITS.descMin && desc.length <= LIMITS.descMax,
      label: "وصف البحث بين 70 و160 حرفاً",
      hint: desc ? `الطول الحالي ${desc.length}` : "غير موجود",
    },
    { id: "body", ok: p.description.ar.trim().length >= LIMITS.bodyMin, label: "وصف المنتج 150 حرفاً على الأقل", hint: `الطول الحالي ${p.description.ar.trim().length}` },
    { id: "image", ok: p.images.length > 0, label: "صورة للمنتج" },
    { id: "alt", ok: p.images.length > 0 && p.images.every((i) => i.alt.ar.trim().length > 0), label: "نص بديل لكل صورة" },
    { id: "faq", ok: (p.seo.faq?.length ?? 0) >= 2, label: "سؤالان شائعان على الأقل (لمحركات الإجابة)", hint: `${p.seo.faq?.length ?? 0} حالياً` },
    { id: "slug", ok: /^[a-z0-9-]{3,60}$/.test(p.slug), label: "رابط قصير بحروف إنجليزية" },
    {
      id: "keyword",
      ok: !kw || `${title} ${desc}`.includes(kw),
      label: "الكلمة المفتاحية الأولى في العنوان أو الوصف",
      hint: kw ? `«${kw}»` : undefined,
    },
  ];
  const score = Math.round((checks.filter((c) => c.ok).length / checks.length) * 100);
  return { score, checks };
}

// ───────────── structured data ─────────────

type JsonLdProduct = ReportProduct & {
  type: "physical" | "digital";
  updatedAt: Date;
  variants: { sku: string; priceHalalas: number; trackInventory: boolean; stockOnHand: number; stockReserved: number }[];
};
type JsonLdStore = { name: { ar: string }; seo: StoreSeo };

const money = (h: number) => (h / 100).toFixed(2);

export function productJsonLd(p: JsonLdProduct, s: JsonLdStore, url: string, imageUrl?: string) {
  const prices = p.variants.map((v) => v.priceHalalas);
  const inStock = p.variants.some((v) => !v.trackInventory || v.stockOnHand - v.stockReserved > 0);
  const graph: Record<string, unknown>[] = [
    {
      "@type": "Product",
      "@id": `${url}#product`,
      name: p.title.ar,
      description: p.seo.description || p.description.ar.slice(0, 500) || undefined,
      sku: p.variants[0]?.sku,
      image: imageUrl ? [imageUrl] : undefined,
      brand: { "@type": "Brand", name: s.name.ar },
      offers: {
        "@type": prices.length > 1 && Math.min(...prices) !== Math.max(...prices) ? "AggregateOffer" : "Offer",
        url,
        priceCurrency: "SAR",
        ...(prices.length > 1 && Math.min(...prices) !== Math.max(...prices)
          ? { lowPrice: money(Math.min(...prices)), highPrice: money(Math.max(...prices)), offerCount: prices.length }
          : { price: money(prices[0] ?? 0) }),
        availability: inStock ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
        itemCondition: "https://schema.org/NewCondition",
        seller: { "@type": "Organization", name: s.name.ar },
      },
    },
    {
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: s.name.ar, item: new URL("/", url).toString() },
        { "@type": "ListItem", position: 2, name: p.title.ar, item: url },
      ],
    },
  ];
  if (p.seo.faq?.length) graph.push(faqJsonLd(p.seo.faq));
  return { "@context": "https://schema.org", "@graph": graph };
}

export function faqJsonLd(faq: { q: string; a: string }[]) {
  return {
    "@type": "FAQPage",
    mainEntity: faq.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
  };
}

export function storeJsonLd(s: JsonLdStore, baseUrl: string, logoUrl?: string) {
  const graph: Record<string, unknown>[] = [
    {
      "@type": "OnlineStore",
      "@id": `${baseUrl}/#store`,
      name: s.name.ar,
      url: `${baseUrl}/`,
      description: s.seo.about || s.seo.description || undefined,
      logo: logoUrl,
      currenciesAccepted: "SAR",
      areaServed: { "@type": "Country", name: "SA" },
    },
    { "@type": "WebSite", "@id": `${baseUrl}/#website`, name: s.name.ar, url: `${baseUrl}/`, inLanguage: "ar-SA", publisher: { "@id": `${baseUrl}/#store` } },
  ];
  if (s.seo.faq?.length) graph.push(faqJsonLd(s.seo.faq));
  return { "@context": "https://schema.org", "@graph": graph };
}

/** Serialises JSON-LD for a <script> tag without letting content close it. */
export const jsonLdScript = (data: unknown) => JSON.stringify(data).replace(/</g, "\\u003c");

// ───────────── robots.txt, sitemap.xml, llms.txt ─────────────

/** robots.txt of a store on its own domain (crawlers only read robots.txt at a host's root). */
export function robotsTxt(seo: StoreSeo, baseUrl: string) {
  const lines = ["User-agent: *", "Allow: /", ...PRIVATE_PATHS.map((p) => `Disallow: ${p}`), ""];
  for (const bot of AI_CRAWLERS) {
    lines.push(`User-agent: ${bot}`);
    if (seo.allowAiCrawlers === false) lines.push("Disallow: /");
    else lines.push("Allow: /", ...PRIVATE_PATHS.map((p) => `Disallow: ${p}`));
    lines.push("");
  }
  lines.push(`Sitemap: ${baseUrl}/sitemap.xml`);
  return lines.join("\n") + "\n";
}

const PLATFORM_PRIVATE = ["/admin", "/api/", "/sandbox/", "/invite/"];

/**
 * robots.txt of the platform host, which serves stores at /<slug>: platform
 * pages and every store's private pages are closed, stores that turned AI
 * crawlers off are closed to them, and each store's sitemap is listed.
 */
export function platformRobotsTxt(platformUrl: string, stores: { slug: string; seo: StoreSeo }[]) {
  const base = platformUrl.replace(/\/+$/, "");
  const closed = [...PLATFORM_PRIVATE, ...PRIVATE_PATHS.map((p) => `/*${p}`)].map((p) => `Disallow: ${p}`);
  const lines = ["User-agent: *", "Allow: /", ...closed, ""];
  const noAi = stores.filter((s) => s.seo.allowAiCrawlers === false).map((s) => `Disallow: /${s.slug}/\nDisallow: /${s.slug}$`);
  for (const bot of AI_CRAWLERS) lines.push(`User-agent: ${bot}`, "Allow: /", ...closed, ...noAi, "");
  for (const s of stores) lines.push(`Sitemap: ${base}/${s.slug}/sitemap.xml`);
  return lines.join("\n") + "\n";
}

const xmlEscape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function sitemapXml(entries: { loc: string; lastmod?: Date }[]) {
  const urls = entries
    .map((e) => `  <url><loc>${xmlEscape(e.loc)}</loc>${e.lastmod ? `<lastmod>${e.lastmod.toISOString()}</lastmod>` : ""}</url>`)
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

/** Plain-markdown summary of the store for AI agents (https://llmstxt.org). */
export function llmsTxt(
  s: JsonLdStore,
  baseUrl: string,
  products: { slug: string; title: { ar: string }; seo: ProductSeo; description: { ar: string }; variants: { priceHalalas: number }[] }[],
) {
  const out = [`# ${s.name.ar}`, ""];
  const summary = s.seo.description || s.seo.about;
  if (summary) out.push(`> ${summary.replace(/\n+/g, " ")}`, "");
  if (s.seo.about && s.seo.about !== summary) out.push(s.seo.about, "");
  out.push("الأسعار بالريال السعودي وتشمل ضريبة القيمة المضافة. الشحن داخل المملكة العربية السعودية.", "");
  if (products.length) {
    out.push("## المنتجات", "");
    for (const p of products) {
      const min = Math.min(...p.variants.map((v) => v.priceHalalas));
      const blurb = (p.seo.description || p.description.ar).replace(/\s+/g, " ").trim().slice(0, 200);
      out.push(`- [${p.title.ar}](${baseUrl}/p/${p.slug}): ${formatSar(min)}${blurb ? `. ${blurb}` : ""}`);
    }
    out.push("");
  }
  if (s.seo.faq?.length) {
    out.push("## أسئلة شائعة", "");
    for (const f of s.seo.faq) out.push(`### ${f.q}`, "", f.a, "");
  }
  return out.join("\n");
}

// ───────────── AI suggestions ─────────────

const SEO_SYSTEM = `أنت مختص في تحسين الظهور في محركات البحث ومحركات الإجابة بالذكاء الاصطناعي (SEO وAEO) لمتاجر إلكترونية سعودية. تكتب بالعربية الفصحى البسيطة.
قواعد:
- اعتمد فقط على بيانات المتجر والمنتج المعطاة. لا تخترع مقاسات أو خامات أو مدد شحن أو سياسات أو أسعاراً أو ادعاءات.
- عنوان البحث بين 30 و60 حرفاً، يبدأ بما يبحث عنه العميل، ويمكن أن ينتهي باسم المتجر إن اتسع.
- وصف البحث بين 70 و160 حرفاً، يجيب مباشرة عن: ما هو المنتج ولمن، مع دعوة لطيفة للشراء.
- الأسئلة الشائعة: أسئلة حقيقية يطرحها المشترون (الاستخدام، المقاس، العناية، الشحن والاستلام، الدفع). كل جواب مستقل ومباشر يبدأ بالإجابة في أول جملة، ولا يتجاوز 3 جمل. إن لم تكفِ البيانات للإجابة عن سؤال فلا تضفه.
- لا تكرر السؤال نفسه بصيغ مختلفة.`;

export const productSeoSuggestion = z.object({
  title: z.string().describe("عنوان البحث، 30 إلى 60 حرفاً"),
  description: z.string().describe("وصف البحث، 70 إلى 160 حرفاً"),
  keywords: z.string().describe("3 إلى 6 كلمات مفتاحية مفصولة بفاصلة عربية"),
  faq: z.array(z.object({ q: z.string(), a: z.string() })).describe("3 إلى 6 أسئلة شائعة وأجوبتها"),
});
export type ProductSeoSuggestion = z.infer<typeof productSeoSuggestion>;

export const storeSeoSuggestion = z.object({
  title: z.string().describe("عنوان الصفحة الرئيسية، 30 إلى 60 حرفاً"),
  description: z.string().describe("وصف الصفحة الرئيسية، 70 إلى 160 حرفاً"),
  about: z.string().describe("فقرة تعريفية قصيرة بالمتجر، 2 إلى 4 جمل"),
  faq: z.array(z.object({ q: z.string(), a: z.string() })).describe("3 إلى 6 أسئلة عامة عن الشراء من المتجر"),
});
export type StoreSeoSuggestion = z.infer<typeof storeSeoSuggestion>;

const cleanFaq = (f: { q: string; a: string }[]) =>
  f
    .map((x) => ({ q: x.q.trim().slice(0, 200), a: x.a.trim().slice(0, 800) }))
    .filter((x) => x.q.length >= 3 && x.a.length >= 2)
    .slice(0, LIMITS.faqMax);

/** Drafts SEO fields and FAQs for a product from its own data. */
export async function suggestProductSeo(actor: Actor, productId: string) {
  assertPermission(actor, "seo.manage");
  const data = await withStore(actor.storeId, async (tx) => {
    const [p] = await tx.select().from(product).where(eq(product.id, productId));
    const [s] = await tx.select().from(store).where(eq(store.id, actor.storeId));
    const prices = p ? await tx.execute<{ min: number; max: number }>(sql`select min(price_halalas)::int as min, max(price_halalas)::int as max from product_variant where product_id = ${productId}`) : [];
    return p && s ? { p, s, price: prices[0] } : null;
  });
  if (!data) throw notFound("المنتج");
  const { p, s, price } = data;
  const prompt = [
    "اقترح حقول SEO وأسئلة شائعة لصفحة هذا المنتج.",
    `المتجر: ${s.name.ar}${s.seo.about ? ` — ${s.seo.about.slice(0, 600)}` : ""}`,
    `اسم المنتج: ${p.title.ar}`,
    `النوع: ${p.type === "digital" ? "منتج رقمي يُنزَّل فوراً بعد الدفع" : `منتج يُشحن داخل السعودية، رسوم التوصيل ${formatSar(s.flatShippingHalalas)}`}`,
    price?.min != null ? `السعر: ${price.min === price.max ? formatSar(price.min) : `من ${formatSar(price.min)} إلى ${formatSar(price.max)}`} شامل الضريبة` : "",
    p.options.length ? `الخيارات: ${p.options.map((o) => o.ar).join("، ")}` : "",
    p.seo.keywords ? `كلمات مفتاحية من التاجر: ${p.seo.keywords}` : "",
    `وصف المنتج:\n${p.description.ar.slice(0, 3000) || "(لا يوجد وصف)"}`,
    s.seo.faq?.length ? `سياسات المتجر المعروفة:\n${s.seo.faq.map((f) => `- ${f.q}: ${f.a}`).join("\n").slice(0, 1500)}` : "",
  ]
    .filter(Boolean)
    .join("\n");
  return runAiTask(actor, {
    task: "product_seo",
    system: SEO_SYSTEM,
    prompt,
    schema: productSeoSuggestion,
    clean: (o) => ({ ...o, title: o.title.trim().slice(0, 70), description: o.description.trim().slice(0, 170), keywords: o.keywords.trim().slice(0, 300), faq: cleanFaq(o.faq) }),
  });
}

/** Drafts the store's home page SEO, about text and general FAQs. */
export async function suggestStoreSeo(actor: Actor, input: { notes?: string } = {}) {
  assertPermission(actor, "seo.manage");
  const data = await withStore(actor.storeId, async (tx) => {
    const [s] = await tx.select().from(store).where(eq(store.id, actor.storeId));
    const ps = await tx.select({ title: product.title }).from(product).where(eq(product.status, "active")).limit(40);
    return { s: s!, titles: ps.map((x) => x.title.ar) };
  });
  const prompt = [
    "اقترح حقول SEO للصفحة الرئيسية وفقرة تعريفية وأسئلة شائعة عامة لهذا المتجر.",
    `اسم المتجر: ${data.s.name.ar}`,
    `رسوم التوصيل الثابتة: ${formatSar(data.s.flatShippingHalalas)}. الأسعار شاملة ضريبة القيمة المضافة. الدفع: مدى والبطاقات وApple Pay.`,
    data.titles.length ? `أمثلة من المنتجات: ${data.titles.join("، ").slice(0, 1500)}` : "لا توجد منتجات منشورة بعد.",
    data.s.seo.about ? `التعريف الحالي: ${data.s.seo.about}` : "",
    input.notes?.trim() ? `ملاحظات صاحب المتجر (الأولوية لها):\n${input.notes.trim().slice(0, 2000)}` : "",
  ]
    .filter(Boolean)
    .join("\n");
  return runAiTask(actor, {
    task: "store_seo",
    system: SEO_SYSTEM,
    prompt,
    schema: storeSeoSuggestion,
    clean: (o) => ({ title: o.title.trim().slice(0, 70), description: o.description.trim().slice(0, 170), about: o.about.trim().slice(0, 1500), faq: cleanFaq(o.faq) }),
  });
}

/** A saved suggestion of this store for the given task, to pre-fill a form. */
export async function getSuggestion<T>(storeId: string, id: string, task: "product_seo" | "store_seo") {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [row] = await withStore(storeId, (tx) => tx.select().from(aiCallLog).where(and(eq(aiCallLog.id, id), eq(aiCallLog.task, task), eq(aiCallLog.status, "ok"))));
  return row ? { id: row.id, model: row.model, output: row.output as T } : null;
}

export { AppError };
