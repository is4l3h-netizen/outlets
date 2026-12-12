import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { requestOrigin, storeBase, storeForHost } from "@/app/_lib/storefront";
import { jsonLdScript, productJsonLd } from "@/modules/seo";
import { availableQty, getProductBySlug, listProducts } from "@/modules/catalog";
import { TrackEvent } from "../../_analytics/analytics";
import { formatSar } from "@/lib/money";
import { ProductCard } from "../../product-grid";
import { toGridProduct } from "../../grid-data";
import { PerkIcon, type PerkName } from "../../perk-icon";
import { Gallery } from "./gallery";
import { BuyBox } from "./buy-box";

type Props = { params: Promise<{ host: string; slug: string }> };

const imageUrl = (img: { renditions: Record<string, string> } | undefined) => (img?.renditions["w1080.webp"] ? `/media/${img.renditions["w1080.webp"]}` : undefined);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const p = await params;
  const { store } = await storeForHost(p.host);
  const product = await getProductBySlug(store.id, p.slug);
  if (!product) return { title: "غير موجود", robots: { index: false } };
  const title = product.seo.title || product.title.ar;
  const description = product.seo.description || product.description.ar.replace(/\s+/g, " ").slice(0, 160) || undefined;
  const origin = await requestOrigin();
  const image = imageUrl(product.images[0]);
  return {
    // A complete SEO title is used as is; a bare product name gets the store name appended.
    title: product.seo.title ? { absolute: title } : title,
    description,
    keywords: product.seo.keywords || undefined,
    alternates: { canonical: `${origin}/p/${product.slug}` },
    openGraph: { title, description, type: "website", url: `${origin}/p/${product.slug}`, images: image ? [{ url: `${origin}${image}`, width: 1080, height: 1080, alt: product.images[0]!.alt.ar || product.title.ar }] : undefined },
    twitter: { card: image ? "summary_large_image" : "summary", title, description },
  };
}

export default async function ProductPage({ params }: Props) {
  const p = await params;
  const { store } = await storeForHost(p.host);
  const product = await getProductBySlug(store.id, p.slug);
  if (!product) notFound();
  const variants = product.variants.map((v) => ({ ...v, available: availableQty(v) }));
  const first = variants.find((v) => v.available > 0) ?? variants[0]!;
  const origin = await requestOrigin();
  const base = await storeBase();
  const url = `${origin}/p/${product.slug}`;
  const img = imageUrl(product.images[0]);
  const ld = productJsonLd(product, store, url, img ? `${origin}${img}` : undefined);
  const faq = product.seo.faq ?? [];
  const digital = product.type === "digital";
  const others = (await listProducts(store.id, { activeOnly: true })).filter((x) => x.id !== product.id).slice(0, 4).map(toGridProduct);
  const initial = store.name.ar.trim().charAt(0);
  const perks = [
    digital
      ? { icon: "download", title: "يصلك فورًا", text: product.files[0] ? `ملف ${(product.files[0].sizeBytes / 1024 / 1024).toFixed(1)} ميغابايت` : "رابط تنزيل بعد الدفع" }
      : { icon: "truck", title: `توصيل ${formatSar(store.flatShippingHalalas)}`, text: "خلال 2 إلى 5 أيام عمل" },
    { icon: "card", title: "دفع آمن", text: "مدى والبطاقات وApple Pay" },
    !digital && store.cod?.enabled ? { icon: "cash", title: "الدفع عند الاستلام", text: "متاح للطلبات المؤهلة" } : { icon: "receipt", title: "سعر واضح", text: "شامل ضريبة القيمة المضافة" },
  ];

  return (
    <article className="grid gap-8 pb-24 md:pb-0">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(ld) }} />
      <TrackEvent event={{ name: "view_item", currency: store.currency, valueHalalas: first.priceHalalas, items: [{ id: first.sku ?? first.id, name: product.title.ar, priceHalalas: first.priceHalalas, quantity: 1 }] }} />
      <nav aria-label="مسار التنقل" className="-mb-4 flex min-w-0 items-center text-sm text-stone-500">
        <Link href={base || "/"} className="shrink-0 hover:text-stone-900">{store.name.ar}</Link>
        <span aria-hidden className="mx-2">/</span>
        <span className="truncate text-stone-700">{product.title.ar}</span>
      </nav>

      <div className="grid gap-6 md:grid-cols-2 md:gap-8 lg:gap-10">
        <Gallery images={product.images} alt={product.title.ar} base={base} initial={initial} />
        <div className="grid content-start gap-4 md:sticky md:top-20">
          <div className="bento grid gap-5 p-5 sm:p-6">
            <div className="grid gap-2">
              {digital && <span className="badge w-fit">منتج رقمي</span>}
              <h1 className="text-[1.625rem] font-bold leading-snug sm:text-3xl">{product.title.ar}</h1>
            </div>
            <BuyBox
              base={base}
              product={{ slug: product.slug, title: product.title.ar, image: product.images[0]?.renditions["w320.webp"] ? `${base}/media/${product.images[0].renditions["w320.webp"]}` : undefined }}
              digital={digital}
              optionLabel={product.options.length ? product.options.map((o) => o.ar).join(" / ") : null}
              variants={variants.map((v) => ({
                id: v.id,
                label: v.optionValues.join(" / "),
                price: v.priceHalalas,
                compareAt: v.compareAtHalalas ?? null,
                available: Number.isFinite(v.available) ? v.available : 999,
              }))}
            />
          </div>
          <ul className="grid grid-cols-3 gap-3" aria-label="مزايا الشراء">
            {perks.map((k) => (
              <li key={k.icon} className="bento grid content-start gap-2 p-3 sm:p-4">
                <PerkIcon name={k.icon as PerkName} />
                <span className="text-sm font-semibold leading-6">{k.title}</span>
                <span className="hidden text-xs leading-5 text-stone-500 sm:block">{k.text}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      {(product.description.ar || faq.length > 0) && (
        <div className="grid gap-4 lg:grid-cols-2">
          {product.description.ar && (
            <section aria-labelledby="about-product" className="bento grid content-start gap-3 p-5 sm:p-6">
              <h2 id="about-product" className="section-title">عن المنتج</h2>
              <div className="whitespace-pre-line leading-8 text-stone-700">{product.description.ar}</div>
              <p className="text-xs text-stone-500">
                آخر تحديث: <time dateTime={product.updatedAt.toISOString()}>{product.updatedAt.toLocaleDateString("ar-SA", { year: "numeric", month: "long", day: "numeric" })}</time>
              </p>
            </section>
          )}
          {faq.length > 0 && (
            <section aria-labelledby="faq" className="grid content-start gap-3">
              <h2 id="faq" className="section-title px-1">أسئلة شائعة</h2>
              <div className="faq rounded-3xl">
                {faq.map((f, i) => (
                  <details key={i} open={i === 0}>
                    <summary><h3 className="inline text-base">{f.q}</h3></summary>
                    <p className="mt-2 text-stone-700">{f.a}</p>
                  </details>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {others.length > 0 && (
        <section aria-labelledby="more-products" className="grid gap-4">
          <div className="flex items-baseline justify-between gap-3">
            <h2 id="more-products" className="section-title">قد يعجبك أيضًا</h2>
            <Link href={`${base || ""}/#products`} className="text-sm font-medium" style={{ color: "var(--brand)" }}>كل المنتجات</Link>
          </div>
          <ul className="grid grid-cols-2 gap-3 sm:gap-5 lg:grid-cols-4">
            {others.map((o) => (
              <li key={o.id}><ProductCard p={o} initial={initial} base={base} priority={false} /></li>
            ))}
          </ul>
        </section>
      )}
    </article>
  );
}
