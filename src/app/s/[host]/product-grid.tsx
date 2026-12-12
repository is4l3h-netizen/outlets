"use client";
import Link from "next/link";
import { useDeferredValue, useMemo, useState } from "react";
import { formatSar } from "@/lib/money";
import { Picture } from "./picture";

export type GridProduct = {
  id: string;
  slug: string;
  title: string;
  type: "physical" | "digital";
  minPrice: number;
  /** Highest "was" price among variants priced at minPrice, for the sale badge. */
  compareAt: number | null;
  priceVaries: boolean;
  soldOut: boolean;
  image: { renditions: Record<string, string>; alt: { ar: string } } | undefined;
};

type Kind = "all" | "physical" | "digital";
type Sort = "default" | "price-asc" | "price-desc";

/** Arabic-aware matching: ignores diacritics, tatweel and the common alef/yaa/taa marbuta spellings. */
const normalize = (s: string) =>
  s
    .toLowerCase()
    .replace(/[ً-ْـ]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .trim();

const KIND_LABELS: Record<Kind, string> = { all: "الكل", physical: "منتجات", digital: "رقمية" };

/** Products with search, a type filter and sorting. Search and filters appear only when there is enough to filter. */
export function ProductGrid({ products, initial, base }: { products: GridProduct[]; initial: string; base: string }) {
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<Kind>("all");
  const [sort, setSort] = useState<Sort>("default");
  const q = normalize(useDeferredValue(query));

  const hasBothKinds = products.some((p) => p.type === "digital") && products.some((p) => p.type === "physical");
  const showTools = products.length > 4;

  const shown = useMemo(() => {
    const list = products.filter((p) => (kind === "all" || p.type === kind) && (!q || normalize(p.title).includes(q)));
    if (sort === "price-asc") list.sort((a, b) => a.minPrice - b.minPrice);
    if (sort === "price-desc") list.sort((a, b) => b.minPrice - a.minPrice);
    // Keep available products first so the first row is always buyable.
    return list.sort((a, b) => Number(a.soldOut) - Number(b.soldOut));
  }, [products, kind, q, sort]);

  const filtered = q !== "" || kind !== "all";

  return (
    <div className="grid gap-4">
      {showTools && (
        <div className="grid gap-3 sm:flex sm:items-center sm:justify-between">
          <label className="relative block sm:w-80">
            <span className="sr-only">ابحث في المنتجات</span>
            <svg aria-hidden viewBox="0 0 24 24" className="pointer-events-none absolute inset-y-0 right-3.5 my-auto size-5 text-stone-400" fill="none" stroke="currentColor" strokeWidth="1.8">
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" strokeLinecap="round" />
            </svg>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="ابحث في المنتجات"
              className="input pr-11"
              enterKeyHint="search"
            />
          </label>
          <div className="flex min-w-0 items-center justify-between gap-2 sm:justify-end">
            {hasBothKinds && (
              <div role="group" aria-label="نوع المنتج" className="-my-1 flex min-w-0 gap-1.5 overflow-x-auto py-1 [scrollbar-width:none]">
                {(Object.keys(KIND_LABELS) as Kind[]).map((k) => (
                  <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)} className="chip">
                    {KIND_LABELS[k]}
                  </button>
                ))}
              </div>
            )}
            <label className="shrink-0">
              <span className="sr-only">ترتيب المنتجات</span>
              <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} className="input min-h-10 w-auto py-1.5 pl-8 text-sm">
                <option value="default">الترتيب: المقترح</option>
                <option value="price-asc">الأقل سعرًا</option>
                <option value="price-desc">الأعلى سعرًا</option>
              </select>
            </label>
          </div>
        </div>
      )}

      {filtered && (
        <p className="text-sm text-stone-600" aria-live="polite">
          {shown.length === 0 ? "لا توجد منتجات مطابقة." : `${shown.length} من ${products.length} منتجات`}
        </p>
      )}

      {shown.length === 0 && filtered ? (
        <div className="card grid justify-items-center gap-3 py-10 text-center">
          <p className="text-stone-600">جرّب كلمة أخرى أو اعرض كل المنتجات.</p>
          <button type="button" className="btn-secondary" onClick={() => { setQuery(""); setKind("all"); }}>
            عرض كل المنتجات
          </button>
        </div>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-5 lg:grid-cols-4">
          {shown.map((p, i) => (
            <li key={p.id}>
              <ProductCard p={p} initial={initial} base={base} priority={i < 2} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function ProductCard({ p, initial, base, priority }: { p: GridProduct; initial: string; base: string; priority: boolean }) {
  const onSale = p.compareAt !== null && p.compareAt > p.minPrice;
  const discount = onSale ? Math.round(((p.compareAt! - p.minPrice) / p.compareAt!) * 100) : 0;
  return (
    <Link href={`${base}/p/${p.slug}`} className="card group flex h-full flex-col overflow-hidden p-0">
      <div className="relative overflow-hidden [&_img]:transition-transform [&_img]:duration-300 group-hover:[&_img]:scale-[1.03]">
        {p.image?.renditions["w640.webp"] ? (
          <Picture image={p.image} alt={p.title} base={base} sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw" priority={priority} />
        ) : (
          <ImagePlaceholder type={p.type} initial={initial} />
        )}
        <div className="absolute inset-x-2 top-2 flex flex-wrap gap-1.5">
          {onSale && !p.soldOut && <span className="badge-sale">خصم {discount}٪</span>}
          {p.type === "digital" && <span className="badge-on-image">رقمي</span>}
        </div>
        {p.soldOut && (
          <div className="absolute inset-0 grid place-items-center bg-white/55">
            <span className="badge-on-image">نفدت الكمية</span>
          </div>
        )}
      </div>
      <div className="grid flex-1 content-start gap-1 p-3 sm:p-4">
        <h3 className="line-clamp-2 text-sm font-semibold leading-6 sm:text-base">{p.title}</h3>
        <p className="flex flex-wrap items-baseline gap-x-2 text-sm sm:text-base">
          <span className="price">
            {p.priceVaries && <span className="font-normal text-stone-500">من </span>}
            {formatSar(p.minPrice)}
          </span>
          {onSale && <s className="num text-xs text-stone-500 sm:text-sm">{formatSar(p.compareAt!)}</s>}
        </p>
      </div>
    </Link>
  );
}

/** Shown until the product has a photo: a quiet brand-tinted tile instead of an empty grey box. */
function ImagePlaceholder({ type, initial }: { type: GridProduct["type"]; initial: string }) {
  return (
    <div aria-hidden className="grid aspect-square w-full place-items-center" style={{ background: "color-mix(in srgb, var(--brand) 7%, white)" }}>
      {type === "digital" ? (
        <svg viewBox="0 0 24 24" className="size-12 opacity-40" fill="none" stroke="var(--brand)" strokeWidth="1.4">
          <path d="M7 3h7l5 5v13H7z" strokeLinejoin="round" />
          <path d="M14 3v5h5M12 11v6m-3-3 3 3 3-3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      ) : (
        <span className="text-5xl font-bold opacity-25" style={{ color: "var(--brand)" }}>{initial}</span>
      )}
    </div>
  );
}
