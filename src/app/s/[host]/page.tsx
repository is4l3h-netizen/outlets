import Link from "next/link";
import { requestOrigin, storeBase, storeForHost } from "@/app/_lib/storefront";
import { jsonLdScript, storeJsonLd } from "@/modules/seo";
import { listProducts } from "@/modules/catalog";
import { listCampaigns } from "@/modules/donations";
import { formatSar } from "@/lib/money";
import { ProductImage } from "./product-image";

export default async function StoreHome({ params }: { params: Promise<{ host: string }> }) {
  const { store } = await storeForHost((await params).host);
  const base = await storeBase();
  if (store.kind === "charity") {
    const campaigns = (await listCampaigns(store.id)).filter((c) => ["sandbox_only", "pending_review", "live"].includes(c.status));
    return (
      <div className="grid gap-4">
        <h1 className="page-title">الحملات</h1>
        {campaigns.length === 0 && <p className="text-stone-500">لا توجد حملات حاليًا.</p>}
        {campaigns.map((c) => (
          <Link key={c.id} href={`${base}/c/${c.slug}`} className="card block hover:border-stone-400">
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
      <section className="grid gap-5">
        <header className="grid gap-2">
          <h1 className="page-title">{seo.title ? store.name.ar : "المنتجات"}</h1>
          {seo.about && <p className="max-w-2xl text-stone-600">{seo.about}</p>}
        </header>
        {products.length === 0 && <p className="card text-center text-stone-500">لا توجد منتجات منشورة بعد.</p>}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-5 lg:grid-cols-4">
          {products.map((p, i) => {
            const min = Math.min(...p.variants.map((v) => v.priceHalalas));
            const varies = p.variants.some((v) => v.priceHalalas !== min);
            return (
              <Link key={p.id} href={`${base}/p/${p.slug}`} className="card group block overflow-hidden p-0">
                <div className="overflow-hidden [&_img]:transition-transform [&_img]:duration-300 group-hover:[&_img]:scale-[1.03]">
                  <ProductImage image={p.images[0]} alt={p.title.ar} sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw" priority={i < 2} />
                </div>
                <div className="grid gap-0.5 p-3">
                  <h2 className="line-clamp-2 text-sm font-semibold sm:text-base">{p.title.ar}</h2>
                  <p className="price text-sm sm:text-base">{varies && <span className="font-normal text-stone-500">من </span>}{formatSar(min)}</p>
                </div>
              </Link>
            );
          })}
        </div>
      </section>
      {seo.faq && seo.faq.length > 0 && (
        <section aria-labelledby="store-faq" className="grid max-w-3xl gap-3">
          <h2 id="store-faq" className="section-title">أسئلة شائعة</h2>
          <div className="faq">
            {seo.faq.map((f, i) => (
              <details key={i}>
                <summary><h3 className="inline text-base">{f.q}</h3></summary>
                <p className="mt-2 text-stone-700">{f.a}</p>
              </details>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
