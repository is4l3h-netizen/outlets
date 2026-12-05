import Link from "next/link";
import { requestOrigin, storeForHost } from "@/app/_lib/storefront";
import { jsonLdScript, storeJsonLd } from "@/modules/seo";
import { listProducts } from "@/modules/catalog";
import { listCampaigns } from "@/modules/donations";
import { formatSar } from "@/lib/money";
import { ProductImage } from "./product-image";

export default async function StoreHome({ params }: { params: Promise<{ host: string }> }) {
  const { store } = await storeForHost((await params).host);
  if (store.kind === "charity") {
    const campaigns = (await listCampaigns(store.id)).filter((c) => ["sandbox_only", "pending_review", "live"].includes(c.status));
    return (
      <div className="grid gap-4">
        <h1 className="text-2xl font-bold">الحملات</h1>
        {campaigns.length === 0 && <p className="text-stone-500">لا توجد حملات حاليًا.</p>}
        {campaigns.map((c) => (
          <Link key={c.id} href={`/c/${c.slug}`} className="card block hover:border-stone-400">
            <h2 className="text-lg font-semibold">{c.title.ar}</h2>
            <p className="text-sm text-stone-600">{c.purpose}</p>
          </Link>
        ))}
      </div>
    );
  }
  const products = await listProducts(store.id, { activeOnly: true });
  const seo = store.seo ?? {};
  const origin = await requestOrigin();
  return (
    <div className="grid gap-8">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(storeJsonLd(store, origin)) }} />
      <section>
      <h1 className="mb-4 text-2xl font-bold">{seo.title ? store.name.ar : "المنتجات"}</h1>
      {seo.about && <p className="-mt-2 mb-4 leading-7 text-stone-600">{seo.about}</p>}
      {products.length === 0 && <p className="text-stone-500">لا توجد منتجات منشورة بعد.</p>}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        {products.map((p, i) => {
          const min = Math.min(...p.variants.map((v) => v.priceHalalas));
          return (
            <Link key={p.id} href={`/p/${p.slug}`} className="card block p-3 hover:border-stone-400">
              <ProductImage image={p.images[0]} alt={p.title.ar} sizes="(max-width: 640px) 50vw, 33vw" priority={i < 2} />
              <h2 className="mt-2 font-semibold">{p.title.ar}</h2>
              <p className="text-sm" style={{ color: "var(--brand)" }}>{formatSar(min)}</p>
            </Link>
          );
        })}
      </div>
      </section>
      {seo.faq && seo.faq.length > 0 && (
        <section aria-labelledby="store-faq">
          <h2 id="store-faq" className="mb-2 text-lg font-bold">أسئلة شائعة</h2>
          <div className="divide-y divide-stone-200 rounded-xl border border-stone-200 bg-white">
            {seo.faq.map((f, i) => (
              <details key={i} className="p-4">
                <summary className="cursor-pointer list-none font-semibold">
                  <h3 className="inline">{f.q}</h3>
                </summary>
                <p className="mt-2 leading-7 text-stone-700">{f.a}</p>
              </details>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
