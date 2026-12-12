import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { requestOrigin, storeBase, storeForHost } from "@/app/_lib/storefront";
import { jsonLdScript, productJsonLd } from "@/modules/seo";
import { availableQty, getProductBySlug } from "@/modules/catalog";
import { TrackEvent } from "../../_analytics/analytics";
import { formatSar } from "@/lib/money";
import { ProductImage } from "../../product-image";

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
  const soldOut = variants.every((v) => v.available <= 0);
  const origin = await requestOrigin();
  const base = await storeBase();
  const url = `${origin}/p/${product.slug}`;
  const img = imageUrl(product.images[0]);
  const ld = productJsonLd(product, store, url, img ? `${origin}${img}` : undefined);
  const faq = product.seo.faq ?? [];
  return (
    <article className="grid gap-8">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(ld) }} />
      <TrackEvent event={{ name: "view_item", currency: store.currency, valueHalalas: first.priceHalalas, items: [{ id: first.sku ?? first.id, name: product.title.ar, priceHalalas: first.priceHalalas, quantity: 1 }] }} />
      <nav aria-label="مسار التنقل" className="-mb-4 text-sm text-stone-500">
        <Link href={base || "/"} className="hover:text-stone-900">{store.name.ar}</Link>
        <span aria-hidden className="mx-2">/</span>
        <span className="text-stone-700">{product.title.ar}</span>
      </nav>
      <div className="grid gap-6 md:grid-cols-2 md:gap-10">
        <div className="overflow-hidden rounded-2xl border border-stone-200 bg-white">
          <ProductImage image={product.images[0]} alt={product.images[0]?.alt.ar || product.title.ar} sizes="(max-width: 768px) 100vw, 50vw" priority />
        </div>
        <div className="grid content-start gap-5 md:sticky md:top-24">
          <div className="grid gap-1">
            <h1 className="page-title">{product.title.ar}</h1>
            <p className="price text-2xl">{formatSar(first.priceHalalas)}</p>
            <p className="text-sm text-stone-500">شامل ضريبة القيمة المضافة</p>
          </div>
          <form action={`${base}/checkout`} method="get" className="grid gap-4">
            {product.options.length > 0 && (
              <fieldset>
                <legend className="label">{product.options.map((o) => o.ar).join(" / ")}</legend>
                <div className="flex flex-wrap gap-2">
                  {variants.map((v) => (
                    <label
                      key={v.id}
                      className={`btn-secondary min-w-14 cursor-pointer has-[:checked]:border-[var(--brand)] has-[:checked]:bg-[color-mix(in_srgb,var(--brand)_6%,white)] has-[:checked]:font-semibold has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-[var(--brand)] ${v.available <= 0 ? "cursor-not-allowed opacity-40 line-through" : ""}`}
                    >
                      <input type="radio" name="v" value={v.id} defaultChecked={v.id === first.id} disabled={v.available <= 0} className="sr-only" />
                      {v.optionValues.join(" / ")}
                      {v.available <= 0 && <span className="sr-only"> (نفدت)</span>}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            {product.options.length === 0 && <input type="hidden" name="v" value={first.id} />}
            <input type="hidden" name="q" value="1" />
            <button className="btn w-full text-lg" disabled={soldOut}>
              {soldOut ? "نفدت الكمية" : product.type === "digital" ? "اشترِ واستلم الآن" : "اشترِ الآن"}
            </button>
          </form>
          <ul className="grid gap-2 rounded-2xl border border-stone-200 bg-white p-4 text-sm text-stone-600">
            <li className="flex items-center gap-2">
              <span aria-hidden style={{ color: "var(--brand)" }}>●</span>
              {product.type === "digital"
                ? `يصلك فورًا على بريدك${product.files[0] ? ` · ${(product.files[0].sizeBytes / 1024 / 1024).toFixed(1)} ميغابايت` : ""}`
                : `التوصيل ${formatSar(store.flatShippingHalalas)} · خلال 2 إلى 5 أيام عمل`}
            </li>
            <li className="flex items-center gap-2"><span aria-hidden style={{ color: "var(--brand)" }}>●</span>دفع آمن بمدى والبطاقات وApple Pay</li>
          </ul>
        </div>
      </div>
      <div className="grid max-w-3xl gap-8">
        {product.description.ar && (
          <section aria-labelledby="about-product" className="grid gap-2">
            <h2 id="about-product" className="section-title">عن المنتج</h2>
            <div className="whitespace-pre-line leading-8 text-stone-700">{product.description.ar}</div>
          </section>
        )}
        {faq.length > 0 && (
          <section aria-labelledby="faq" className="grid gap-3">
            <h2 id="faq" className="section-title">أسئلة شائعة</h2>
            <div className="faq">
              {faq.map((f, i) => (
                <details key={i} open={i === 0}>
                  <summary><h3 className="inline text-base">{f.q}</h3></summary>
                  <p className="mt-2 text-stone-700">{f.a}</p>
                </details>
              ))}
            </div>
          </section>
        )}
        <p className="text-xs text-stone-600">
          آخر تحديث: <time dateTime={product.updatedAt.toISOString()}>{product.updatedAt.toLocaleDateString("ar-SA", { year: "numeric", month: "long", day: "numeric" })}</time>
        </p>
      </div>
    </article>
  );
}
