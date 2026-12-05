/** SEO/AEO: report, structured data, robots/sitemap/llms, settings, AI suggestions. */
import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { withStore } from "@/db/client";
import { auditLog, product } from "@/db/schema";
import { setAiProvider, type AiProvider } from "@/modules/ai";
import {
  getStoreSeo,
  getSuggestion,
  jsonLdScript,
  llmsTxt,
  productJsonLd,
  productSeoReport,
  robotsTxt,
  saveProductSeo,
  saveStoreSeo,
  sitemapXml,
  storeJsonLd,
  suggestProductSeo,
  suggestStoreSeo,
} from "@/modules/seo";
import { makeMember, makePhysical, makeStore } from "./helpers";

type Req = Parameters<AiProvider["generate"]>[0];
let seen: Req[] = [];
const fixed = (output: Record<string, unknown>): AiProvider => ({
  name: "test",
  async generate(req) {
    seen.push(req);
    return { status: "ok", output: req.schema.parse(output), model: "claude-opus-5-5", inputTokens: 900, outputTokens: 300 };
  },
});

afterEach(() => {
  setAiProvider(undefined);
  seen = [];
});

const base = {
  slug: "black-abaya",
  title: { ar: "عباية كريب سوداء بقصة واسعة للدوام" },
  description: { ar: "ع".repeat(160) },
  seo: {
    title: "عباية كريب سوداء بقصة واسعة | متجر الأناقة",
    description: "عباية كريب سوداء بقصة واسعة مناسبة للدوام والمناسبات، قماش خفيف لا يتجعد وتوصيل لكل مدن المملكة.",
    keywords: "عباية كريب، عباية سوداء",
    faq: [
      { q: "هل القماش شفاف؟", a: "لا، القماش كريب ثقيل." },
      { q: "كم مدة التوصيل؟", a: "من يومين إلى خمسة أيام." },
    ],
  },
  images: [{ alt: { ar: "عباية سوداء" } }],
};

describe("seo report", () => {
  it("scores a complete product 100", () => {
    const r = productSeoReport(base);
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
    expect(r.score).toBe(100);
  });

  it("flags what is missing", () => {
    const r = productSeoReport({ ...base, slug: "عباية", description: { ar: "قصير" }, seo: { keywords: "حرير" }, images: [{ alt: { ar: "" } }] });
    const failed = r.checks.filter((c) => !c.ok).map((c) => c.id);
    expect(failed).toEqual(expect.arrayContaining(["description", "body", "alt", "faq", "slug", "keyword"]));
    expect(failed).not.toContain("image");
    expect(r.score).toBeLessThan(40);
  });
});

describe("structured data", () => {
  const s = { name: { ar: "متجر الأناقة" }, seo: { about: "متجر عبايات في الرياض", faq: [{ q: "هل يوجد استرجاع؟", a: "نعم خلال 7 أيام." }] } };
  const v = (price: number, stock = 3) => ({ sku: `S-${price}`, priceHalalas: price, trackInventory: true, stockOnHand: stock, stockReserved: 0 });

  it("uses Offer for one price and AggregateOffer for a range, with FAQ and breadcrumbs", () => {
    const one = productJsonLd({ ...base, type: "physical", updatedAt: new Date(), variants: [v(25000), v(25000)] }, s, "https://x.sa/p/black-abaya", "https://x.sa/i.webp");
    const g = one["@graph"] as Record<string, any>[];
    expect(g[0]!.offers).toMatchObject({ "@type": "Offer", price: "250.00", priceCurrency: "SAR", availability: "https://schema.org/InStock" });
    expect(g[0]!.image).toEqual(["https://x.sa/i.webp"]);
    expect(g[1]!["@type"]).toBe("BreadcrumbList");
    expect(g[1]!.itemListElement[0].item).toBe("https://x.sa/");
    expect(g[2]).toMatchObject({ "@type": "FAQPage", mainEntity: [{ name: "هل القماش شفاف؟" }, { name: "كم مدة التوصيل؟" }] });

    const range = productJsonLd({ ...base, seo: {}, type: "physical", updatedAt: new Date(), variants: [v(20000, 0), v(30000, 0)] }, s, "https://x.sa/p/a");
    const offers = (range["@graph"] as Record<string, any>[])[0]!.offers;
    expect(offers).toMatchObject({ "@type": "AggregateOffer", lowPrice: "200.00", highPrice: "300.00", offerCount: 2, availability: "https://schema.org/OutOfStock" });
    expect((range["@graph"] as unknown[]).length).toBe(2);
  });

  it("describes the store and escapes script content", () => {
    const d = storeJsonLd(s, "https://x.sa");
    const g = d["@graph"] as Record<string, any>[];
    expect(g.map((x) => x["@type"])).toEqual(["OnlineStore", "WebSite", "FAQPage"]);
    expect(g[0]!.description).toBe("متجر عبايات في الرياض");
    expect(jsonLdScript({ a: "</script><script>alert(1)</script>" })).not.toContain("</script>");
  });
});

describe("robots, sitemap, llms", () => {
  it("lets AI crawlers in by default and blocks them when the owner says so", () => {
    const open = robotsTxt({}, "https://x.sa");
    expect(open).toContain("User-agent: GPTBot\nAllow: /");
    expect(open).toContain("Disallow: /checkout");
    expect(open).toContain("Sitemap: https://x.sa/sitemap.xml");
    const closed = robotsTxt({ allowAiCrawlers: false }, "https://x.sa");
    expect(closed).toContain("User-agent: ClaudeBot\nDisallow: /\n");
    expect(closed).toMatch(/User-agent: \*\nAllow: \//);
  });

  it("escapes sitemap URLs", () => {
    const xml = sitemapXml([{ loc: "https://x.sa/p/a?b=1&c=<2>", lastmod: new Date("2026-12-01T00:00:00Z") }]);
    expect(xml).toContain("<loc>https://x.sa/p/a?b=1&amp;c=&lt;2&gt;</loc>");
    expect(xml).toContain("<lastmod>2026-12-01T00:00:00.000Z</lastmod>");
  });

  it("summarises the store, products and FAQ in llms.txt", () => {
    const txt = llmsTxt(
      { name: { ar: "متجر الأناقة" }, seo: { description: "عبايات يومية", faq: [{ q: "هل يوجد استرجاع؟", a: "نعم." }] } },
      "https://x.sa",
      [{ slug: "a", title: { ar: "عباية" }, seo: {}, description: { ar: "قماش\n\nكريب" }, variants: [{ priceHalalas: 30000 }, { priceHalalas: 25000 }] }],
    );
    expect(txt.startsWith("# متجر الأناقة\n\n> عبايات يومية")).toBe(true);
    expect(txt).toContain("- [عباية](https://x.sa/p/a):");
    expect(txt).toContain("250");
    expect(txt).toContain("قماش كريب");
    expect(txt).toContain("### هل يوجد استرجاع؟");
  });
});

describe("seo settings", () => {
  it("saves store and product SEO, audits, bumps updatedAt, blanks become undefined", async () => {
    const { actor, store } = await makeStore();
    await saveStoreSeo(actor, { title: "متجر", description: "", allowAiCrawlers: false, faq: [{ q: "سؤال؟", a: "جواب" }] });
    const seo = await getStoreSeo(store.id);
    expect(seo).toEqual({ title: "متجر", allowAiCrawlers: false, faq: [{ q: "سؤال؟", a: "جواب" }] });

    const p = await makePhysical(actor);
    const before = p.updatedAt;
    await new Promise((r) => setTimeout(r, 5));
    await saveProductSeo(actor, p.id, { title: "عنوان", keywords: "قميص، قطن", faq: [] });
    const [row] = await withStore(store.id, (tx) => tx.select().from(product).where(eq(product.id, p.id)));
    expect(row!.seo).toEqual({ title: "عنوان", keywords: "قميص، قطن", faq: [] });
    expect(row!.updatedAt.getTime()).toBeGreaterThan(before.getTime());
    const logs = await withStore(store.id, (tx) => tx.select().from(auditLog));
    expect(logs.map((l) => l.action)).toEqual(expect.arrayContaining(["seo.store_saved", "seo.product_saved"]));
  });

  it("rejects bad verification codes and roles without seo.manage", async () => {
    const { actor, store } = await makeStore();
    await expect(saveStoreSeo(actor, { googleVerification: "abc\" onload=x" })).rejects.toThrow();
    const { actor: orders } = await makeMember(store.id, "orders");
    await expect(saveStoreSeo(orders, { title: "x" })).rejects.toMatchObject({ code: "forbidden" });
    const { actor: marketer } = await makeMember(store.id, "marketer");
    await expect(saveStoreSeo(marketer, { title: "مسوق" })).resolves.toMatchObject({ title: "مسوق" });
  });

  it("cannot touch another store's product", async () => {
    const a = await makeStore();
    const b = await makeStore();
    const p = await makePhysical(a.actor);
    await expect(saveProductSeo(b.actor, p.id, { title: "x" })).rejects.toMatchObject({ code: "not_found" });
    await expect(suggestProductSeo(b.actor, p.id)).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("seo ai suggestions", () => {
  it("suggests product SEO from the store's own data and cleans the output", async () => {
    const { actor, store } = await makeStore();
    const p = await makePhysical(actor, 5, 12000);
    await saveStoreSeo(actor, { about: "متجر قمصان قطنية", faq: [{ q: "هل يوجد استرجاع؟", a: "نعم خلال 7 أيام" }] });
    setAiProvider(
      fixed({
        title: "  قميص قطني مريح | متجر  ",
        description: "و".repeat(200),
        keywords: "قميص، قطن",
        faq: [{ q: "هل يتقلص؟", a: "لا." }, { q: "؟", a: "" }],
      }),
    );
    const r = await suggestProductSeo(actor, p.id);
    expect(seen[0]!.system).toContain("لا تخترع");
    expect(seen[0]!.prompt).toContain("اسم المنتج: قميص");
    expect(seen[0]!.prompt).toContain("120");
    expect(seen[0]!.prompt).toContain("هل يوجد استرجاع؟");
    expect(r.output.title).toBe("قميص قطني مريح | متجر");
    expect(r.output.description.length).toBe(170);
    expect(r.output.faq).toEqual([{ q: "هل يتقلص؟", a: "لا." }]);

    const saved = await getSuggestion<{ title: string }>(store.id, r.id, "product_seo");
    expect(saved?.output.title).toBe("قميص قطني مريح | متجر");
    expect(await getSuggestion(store.id, r.id, "store_seo")).toBeNull();
    expect(await getSuggestion(store.id, "not-a-uuid", "product_seo")).toBeNull();
    const other = await makeStore();
    expect(await getSuggestion(other.store.id, r.id, "product_seo")).toBeNull();
  });

  it("suggests store SEO with the owner's notes first", async () => {
    const { actor } = await makeStore();
    await makePhysical(actor);
    setAiProvider(fixed({ title: "متجر قمصان", description: "قمصان قطنية", about: "نبيع القمصان.", faq: [] }));
    const r = await suggestStoreSeo(actor, { notes: "نركز على الجودة" });
    expect(seen[0]!.prompt).toContain("ملاحظات صاحب المتجر");
    expect(seen[0]!.prompt).toContain("قميص");
    expect(r.output.about).toBe("نبيع القمصان.");
  });
});
