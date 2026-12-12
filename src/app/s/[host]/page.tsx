import Link from "next/link";
import { requestOrigin, storeBase, storeForHost } from "@/app/_lib/storefront";
import { jsonLdScript, storeJsonLd } from "@/modules/seo";
import { availableQty, listProducts } from "@/modules/catalog";
import { listCampaigns } from "@/modules/donations";
import { formatSar } from "@/lib/money";
import { ProductGrid, type GridProduct } from "./product-grid";
import { Hero3D } from "@/app/_ui/generative-3d";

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
  const name = store.name.ar;
  const initial = name.trim().charAt(0);

  const grid: GridProduct[] = products.map((p) => {
    const prices = p.variants.map((v) => v.priceHalalas);
    const minPrice = prices.length ? Math.min(...prices) : 0;
    const compare = p.variants.filter((v) => v.priceHalalas === minPrice).map((v) => v.compareAtHalalas ?? 0);
    return {
      id: p.id,
      slug: p.slug,
      title: p.title.ar,
      type: p.type,
      minPrice,
      compareAt: compare.length && Math.max(...compare) > minPrice ? Math.max(...compare) : null,
      priceVaries: prices.some((x) => x !== minPrice),
      soldOut: p.type === "physical" && p.variants.every((v) => availableQty(v) <= 0),
      image: p.images[0],
    };
  });

  const hasPhysical = grid.some((p) => p.type === "physical");
  const hasDigital = grid.some((p) => p.type === "digital");
  const perks = [
    hasPhysical && { icon: "truck", title: `توصيل ${formatSar(store.flatShippingHalalas)}`, text: "خلال 2 إلى 5 أيام عمل" },
    hasDigital && { icon: "download", title: "تحميل فوري", text: "للمنتجات الرقمية بعد الدفع" },
    { icon: "card", title: "دفع آمن", text: "مدى والبطاقات وApple Pay" },
    store.cod?.enabled && hasPhysical && { icon: "cash", title: "الدفع عند الاستلام", text: "متاح للطلبات المؤهلة" },
    !store.cod?.enabled && { icon: "receipt", title: "أسعار واضحة", text: "شاملة ضريبة القيمة المضافة" },
  ].filter(Boolean) as Perk[];

  return (
    <div className="grid gap-8 sm:gap-10">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(storeJsonLd(store, origin)) }} />

      <section aria-labelledby="store-name" className="grid grid-cols-3 gap-3 sm:gap-4 lg:grid-cols-4">
        <div className="bento col-span-3 col-start-1 row-start-1 flex flex-col justify-between gap-5 p-5 sm:p-8 lg:col-span-2 lg:row-span-3 lg:gap-6">
          <div className="grid gap-3">
            <span className="flex items-center gap-2 text-sm font-medium" style={{ color: "var(--brand)" }}>
              <span className="size-2 rounded-full" style={{ background: "var(--accent)" }} />
              {store.kind === "commerce" && hasDigital && !hasPhysical ? "متجر رقمي" : "متجر إلكتروني"}
            </span>
            <h1 id="store-name" className="max-w-[60%] text-[1.75rem] font-bold leading-[1.3] text-stone-900 sm:text-[2.5rem] lg:max-w-none">{name}</h1>
            <p className="max-w-[60%] text-[0.9375rem] leading-7 text-stone-600 sm:text-base sm:leading-8 lg:max-w-md">
              {seo.about || seo.description || `تسوّق من ${name} بسهولة، بأسعار شاملة الضريبة ودفع آمن.`}
            </p>
          </div>
          {grid.length > 0 && (
            <a href="#products" className="btn w-fit px-6">
              تصفّح المنتجات
              <svg aria-hidden viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2"><path d="M15 6l-6 6 6 6" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </a>
          )}
        </div>
        <div className="hero-3d pointer-events-none relative z-10 col-span-3 col-start-1 row-start-1 w-[44%] justify-self-end lg:pointer-events-auto lg:col-span-1 lg:col-start-3 lg:row-span-3 lg:w-auto lg:justify-self-stretch">
          <Hero3D seed={store.slug + name} primary={store.theme.primary} accent={store.theme.accent} />
        </div>
        {perks.slice(0, 3).map((k) => (
          <div key={k.icon} className="bento flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:gap-3 sm:p-4 lg:col-start-4">
            <PerkIcon name={k.icon} />
            <div className="min-w-0">
              <p className="text-sm font-semibold leading-6 text-stone-900">{k.title}</p>
              <p className="hidden text-xs leading-5 text-stone-500 sm:block">{k.text}</p>
            </div>
          </div>
        ))}
      </section>

      <section id="products" aria-labelledby="products-title" className="grid scroll-mt-20 gap-4">
        <div className="flex items-baseline justify-between gap-3">
          <h2 id="products-title" className="section-title text-xl">المنتجات</h2>
          {grid.length > 0 && <span className="num text-sm text-stone-600">{grid.length} منتجات</span>}
        </div>
        {grid.length === 0 ? (
          <div className="card grid justify-items-center gap-2 py-12 text-center">
            <p className="font-semibold">نجهّز المنتجات الآن</p>
            <p className="text-sm text-stone-500">عُد قريبًا لتشاهد ما أضفناه.</p>
          </div>
        ) : (
          <ProductGrid products={grid} initial={initial} base={base} />
        )}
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

type Perk = { icon: "truck" | "download" | "card" | "cash" | "receipt"; title: string; text: string };

function PerkIcon({ name }: { name: Perk["icon"] }) {
  const paths: Record<Perk["icon"], React.ReactNode> = {
    truck: <><path d="M3 6h11v10H3zM14 10h4l3 3v3h-7" strokeLinejoin="round" /><circle cx="7" cy="17.5" r="1.8" /><circle cx="17" cy="17.5" r="1.8" /></>,
    download: <><path d="M12 4v11m-4-4 4 4 4-4" strokeLinecap="round" strokeLinejoin="round" /><path d="M5 19h14" strokeLinecap="round" /></>,
    card: <><rect x="3" y="6" width="18" height="13" rx="2" /><path d="M3 10h18M7 15h3" strokeLinecap="round" /></>,
    cash: <><rect x="3" y="6" width="18" height="12" rx="2" /><circle cx="12" cy="12" r="2.5" /></>,
    receipt: <><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" strokeLinejoin="round" /><path d="M9 8h6M9 12h6" strokeLinecap="round" /></>,
  };
  return (
    <span aria-hidden className="perk-icon">
      <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.7">{paths[name]}</svg>
    </span>
  );
}
