"use client";
import Link from "next/link";
import { formatSar } from "@/lib/money";
import { cartCount, cartSubtotal, checkoutHref, setQuantity, useCart } from "./cart-store";

export function CartView({ base, shippingHalalas }: { base: string; shippingHalalas: number }) {
  const lines = useCart();
  const count = cartCount(lines);
  const physical = lines.some((l) => !l.digital);

  if (lines.length === 0) {
    return (
      <div className="bento mx-auto grid w-full max-w-md justify-items-center gap-3 p-8 text-center">
        <span className="perk-icon size-14 rounded-3xl">
          <svg aria-hidden viewBox="0 0 24 24" className="size-7" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M5 8h14l-1.2 11.1a1 1 0 0 1-1 .9H7.2a1 1 0 0 1-1-.9z" strokeLinejoin="round" /><path d="M9 10V6.5a3 3 0 0 1 6 0V10" strokeLinecap="round" /></svg>
        </span>
        <h1 className="text-xl font-bold">سلتك فارغة</h1>
        <p className="text-sm text-stone-500">أضف منتجات من المتجر وتظهر هنا.</p>
        <Link href={base || "/"} className="btn mt-2">تصفّح المنتجات</Link>
      </div>
    );
  }

  return (
    <div className="grid gap-5 pb-24 md:pb-0">
      <h1 className="page-title">السلة <span className="num text-base font-normal text-stone-500">({count})</span></h1>
      <div className="grid items-start gap-4 md:grid-cols-[minmax(0,1fr)_20rem]">
        <ul className="bento divide-y divide-stone-100 px-4 sm:px-5" aria-label="منتجات السلة">
          {lines.map((l) => (
            <li key={l.v} className="flex gap-3 py-4 sm:gap-4">
              <Link href={`${base}/p/${l.slug}`} className="size-20 shrink-0 overflow-hidden rounded-2xl sm:size-24" style={{ background: "color-mix(in srgb, var(--brand) 7%, white)" }}>
                {l.image && <img src={l.image} alt="" width={96} height={96} className="size-full object-cover" loading="lazy" />}
              </Link>
              <div className="grid min-w-0 flex-1 content-between gap-2">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <Link href={`${base}/p/${l.slug}`} className="line-clamp-2 font-semibold leading-6 hover:underline">{l.title}</Link>
                    {l.label && <p className="text-sm text-stone-500">{l.label}</p>}
                  </div>
                  <p className="num shrink-0 font-semibold">{formatSar(l.price * l.q)}</p>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center rounded-xl border border-stone-300 bg-white">
                    <button type="button" className="grid size-10 place-items-center text-lg text-stone-600 disabled:opacity-30" onClick={() => setQuantity(l.v, l.q + 1)} disabled={l.q >= Math.min(20, l.max) || l.digital} aria-label={`زيادة كمية ${l.title}`}>+</button>
                    <output className="num w-7 text-center text-sm font-semibold">{l.q}</output>
                    <button type="button" className="grid size-10 place-items-center text-lg text-stone-600 disabled:opacity-30" onClick={() => setQuantity(l.v, l.q - 1)} disabled={l.q <= 1} aria-label={`إنقاص كمية ${l.title}`}>−</button>
                  </div>
                  <button type="button" className="btn-ghost min-h-10 px-2 text-sm" onClick={() => setQuantity(l.v, 0)}>حذف</button>
                </div>
              </div>
            </li>
          ))}
        </ul>

        <aside className="bento grid gap-4 p-5 md:sticky md:top-20" aria-label="ملخص السلة">
          <dl className="grid gap-2 text-sm">
            <div className="flex justify-between"><dt className="text-stone-600">المجموع</dt><dd className="num font-semibold">{formatSar(cartSubtotal(lines))}</dd></div>
            {physical && <div className="flex justify-between"><dt className="text-stone-600">التوصيل</dt><dd className="num">{formatSar(shippingHalalas)}</dd></div>}
            <div className="flex justify-between border-t border-stone-100 pt-2 text-base"><dt className="font-bold">الإجمالي</dt><dd className="price">{formatSar(cartSubtotal(lines) + (physical ? shippingHalalas : 0))}</dd></div>
          </dl>
          <p className="text-xs leading-5 text-stone-500">شامل ضريبة القيمة المضافة. يتأكد السعر والتوفر في صفحة الدفع.</p>
          <a href={checkoutHref(base, lines)} className="btn hidden w-full md:inline-flex">إتمام الشراء</a>
          <Link href={base || "/"} className="btn-ghost hidden w-full text-sm md:inline-flex">متابعة التسوق</Link>
        </aside>
      </div>

      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-stone-200 bg-white/95 px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3 backdrop-blur md:hidden">
        <a href={checkoutHref(base, lines)} className="btn w-full">إتمام الشراء · {formatSar(cartSubtotal(lines) + (physical ? shippingHalalas : 0))}</a>
      </div>
    </div>
  );
}
