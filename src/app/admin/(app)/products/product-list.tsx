"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { formatSar } from "@/lib/money";

export type ListItem = {
  id: string;
  title: string;
  slug: string;
  type: "physical" | "digital";
  status: "active" | "draft" | "archived";
  minPrice: number;
  maxPrice: number;
  variants: number;
  stock: number | null;
  thumb: string | null;
};

type Filter = "all" | "active" | "draft" | "low";
const LABELS: Record<Filter, string> = { all: "الكل", active: "منشور", draft: "مسودة", low: "مخزون منخفض" };
const STATUS: Record<ListItem["status"], string> = { active: "منشور", draft: "مسودة", archived: "مؤرشف" };
const LOW = 5;

export function ProductList({ items, storeUrl, canWrite, toggle }: { items: ListItem[]; storeUrl: string; canWrite: boolean; toggle: Record<string, () => Promise<void>> }) {
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const counts = useMemo(
    () => ({
      all: items.length,
      active: items.filter((i) => i.status === "active").length,
      draft: items.filter((i) => i.status === "draft").length,
      low: items.filter((i) => i.stock !== null && i.stock <= LOW).length,
    }),
    [items],
  );
  const shown = items.filter(
    (i) =>
      (filter === "all" || (filter === "low" ? i.stock !== null && i.stock <= LOW : i.status === filter)) &&
      (!q.trim() || i.title.includes(q.trim()) || i.slug.includes(q.trim().toLowerCase())),
  );

  if (items.length === 0) {
    return (
      <div className="bento grid justify-items-center gap-3 p-10 text-center">
        <p className="font-semibold">لا توجد منتجات بعد</p>
        <p className="text-sm text-stone-500">أضف أول منتج، أو دع الذكاء الاصطناعي يكتب صفحته من كلماتك.</p>
        {canWrite && <Link href="/admin/products/new" className="btn mt-1">إضافة منتج</Link>}
      </div>
    );
  }

  return (
    <div className="grid gap-3">
      <div className="grid gap-3 sm:flex sm:items-center sm:justify-between">
        <div role="group" aria-label="تصفية المنتجات" className="-my-1 flex gap-1.5 overflow-x-auto py-1 [scrollbar-width:none]">
          {(Object.keys(LABELS) as Filter[]).map((f) => (
            <button key={f} type="button" className="chip" aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {LABELS[f]} <span className="num ms-1.5 opacity-70">{counts[f]}</span>
            </button>
          ))}
        </div>
        <label className="relative block sm:w-72">
          <span className="sr-only">ابحث في المنتجات</span>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ابحث بالاسم أو الرابط" className="input min-h-10 py-2" />
        </label>
      </div>

      <ul className="bento divide-y divide-stone-100 overflow-hidden" aria-label="المنتجات">
        {shown.length === 0 && <li className="p-8 text-center text-sm text-stone-500">لا توجد منتجات مطابقة.</li>}
        {shown.map((p) => (
          <li key={p.id} className="flex items-center gap-3 p-3 sm:gap-4 sm:px-5">
            <Link href={`/admin/products/${p.id}`} className="size-14 shrink-0 overflow-hidden rounded-xl sm:size-16" style={{ background: "color-mix(in srgb, var(--brand) 7%, white)" }} tabIndex={-1} aria-hidden>
              {p.thumb && <img src={p.thumb} alt="" width={64} height={64} className="size-full object-cover" loading="lazy" />}
            </Link>
            <div className="grid min-w-0 flex-1 gap-1">
              <Link href={`/admin/products/${p.id}`} className="truncate font-semibold hover:underline">{p.title}</Link>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-stone-500">
                <span className={`status ${p.status === "active" ? "status-paid" : ""}`}>{STATUS[p.status]}</span>
                <span className="num font-medium text-stone-800">{p.minPrice === p.maxPrice ? formatSar(p.minPrice) : `${formatSar(p.minPrice)} – ${formatSar(p.maxPrice)}`}</span>
                <span>{p.type === "digital" ? "رقمي" : p.stock === 0 ? <b className="font-semibold text-red-700">نفد المخزون</b> : p.stock !== null && p.stock <= LOW ? <b className="font-semibold text-amber-700">باقي {p.stock}</b> : `المخزون ${p.stock}`}</span>
                {p.variants > 1 && <span>{p.variants} خيارات</span>}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {canWrite && toggle[p.id] && (
                <form action={toggle[p.id]}>
                  <button className="btn-ghost min-h-10 px-3 text-sm">{p.status === "active" ? "إخفاء" : "نشر"}</button>
                </form>
              )}
              <a href={`${storeUrl}/p/${p.slug}`} target="_blank" rel="noreferrer" className="btn-ghost hidden min-h-10 px-3 text-sm sm:inline-flex" aria-label={`عرض ${p.title} في المتجر`}>عرض</a>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
