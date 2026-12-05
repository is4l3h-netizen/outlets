import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { requestOrigin, storeForHost } from "@/app/_lib/storefront";
import { jsonLdScript, productJsonLd } from "@/modules/seo";
import { availableQty, getProductBySlug } from "@/modules/catalog";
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
  const image = imageUrl(product.images[0]);
  return {
    // A complete SEO title is used as is; a bare product name gets the store name appended.
    title: product.seo.title ? { absolute: title } : title,
    description,
    keywords: product.seo.keywords || undefined,
    alternates: { canonical: `/p/${product.slug}` },
    openGraph: { title, description, type: "website", url: `/p/${product.slug}`, images: image ? [{ url: image, width: 1080, height: 1080, alt: product.images[0]!.alt.ar || product.title.ar }] : undefined },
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
  const url = `${origin}/p/${product.slug}`;
  const img = imageUrl(product.images[0]);
  const ld = productJsonLd(product, store, url, img ? `${origin}${img}` : undefined);
  const faq = product.seo.faq ?? [];
  return (
    <article className="grid gap-5">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(ld) }} />
      <ProductImage image={product.images[0]} alt={product.title.ar} sizes="(max-width: 768px) 100vw, 720px" priority />
      <div>
        <h1 className="text-2xl font-bold">{product.title.ar}</h1>
        <p className="mt-1 text-2xl font-bold" style={{ color: "var(--brand)" }}>
          {formatSar(first.priceHalalas)}
        </p>
        <p className="mt-1 text-sm text-stone-600">
          {product.type === "digital"
            ? `يصلك فورًا على بريدك${product.files[0] ? ` · ${(product.files[0].sizeBytes / 1024 / 1024).toFixed(1)} ميغابايت` : ""}`
            : `التوصيل ${formatSar(store.flatShippingHalalas)} · خلال 2 إلى 5 أيام عمل`}
        </p>
      </div>
      <form action="/checkout" method="get" className="grid gap-4">
        {product.options.length > 0 && (
          <fieldset>
            <legend className="label">{product.options.map((o) => o.ar).join(" / ")}</legend>
            <div className="flex flex-wrap gap-2">
              {variants.map((v) => (
                <label key={v.id} className={`btn-secondary cursor-pointer has-[:checked]:border-teal-700 has-[:checked]:ring-2 has-[:checked]:ring-teal-700/20 ${v.available <= 0 ? "opacity-40" : ""}`}>
                  <input type="radio" name="v" value={v.id} defaultChecked={v.id === first.id} disabled={v.available <= 0} className="sr-only" />
                  {v.optionValues.join(" / ")}
                  {v.available <= 0 && " (نفدت)"}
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
      {product.description.ar && (
        <section aria-labelledby="about-product">
          <h2 id="about-product" className="mb-2 text-lg font-bold">عن المنتج</h2>
          <div className="whitespace-pre-line leading-8 text-stone-700">{product.description.ar}</div>
        </section>
      )}
      {faq.length > 0 && (
        <section aria-labelledby="faq">
          <h2 id="faq" className="mb-2 text-lg font-bold">أسئلة شائعة</h2>
          <div className="divide-y divide-stone-200 rounded-xl border border-stone-200 bg-white">
            {faq.map((f, i) => (
              <details key={i} className="group p-4" open={i === 0}>
                <summary className="cursor-pointer list-none font-semibold marker:hidden">
                  <h3 className="inline">{f.q}</h3>
                </summary>
                <p className="mt-2 leading-7 text-stone-700">{f.a}</p>
              </details>
            ))}
          </div>
        </section>
      )}
      <p className="text-xs text-stone-500">
        آخر تحديث: <time dateTime={product.updatedAt.toISOString()}>{product.updatedAt.toLocaleDateString("ar-SA", { year: "numeric", month: "long", day: "numeric" })}</time>
      </p>
    </article>
  );
}
