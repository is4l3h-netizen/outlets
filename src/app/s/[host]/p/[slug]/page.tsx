import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { storeForHost } from "@/app/_lib/storefront";
import { availableQty, getProductBySlug } from "@/modules/catalog";
import { formatSar } from "@/lib/money";
import { ProductImage } from "../../product-image";

type Props = { params: Promise<{ host: string; slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const p = await params;
  const { store } = await storeForHost(p.host);
  const product = await getProductBySlug(store.id, p.slug);
  return { title: product ? `${product.title.ar} | ${store.name.ar}` : store.name.ar };
}

export default async function ProductPage({ params }: Props) {
  const p = await params;
  const { store } = await storeForHost(p.host);
  const product = await getProductBySlug(store.id, p.slug);
  if (!product) notFound();
  const variants = product.variants.map((v) => ({ ...v, available: availableQty(v) }));
  const first = variants.find((v) => v.available > 0) ?? variants[0]!;
  const soldOut = variants.every((v) => v.available <= 0);
  return (
    <article className="grid gap-5">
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
      {product.description.ar && <div className="whitespace-pre-line leading-8 text-stone-700">{product.description.ar}</div>}
    </article>
  );
}
