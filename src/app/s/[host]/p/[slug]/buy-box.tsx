"use client";
import Link from "next/link";
import { useState } from "react";
import { formatSar } from "@/lib/money";
import { addToCart } from "../../cart/cart-store";

export type BuyVariant = { id: string; label: string; price: number; compareAt: number | null; available: number };

/**
 * Variant chips, quantity and the buy button. Price and stock follow the chosen variant.
 * On phones a bar with the price and the button stays at the bottom of the screen.
 */
export function BuyBox({
  variants,
  optionLabel,
  digital,
  base,
  product,
}: {
  variants: BuyVariant[];
  optionLabel: string | null;
  digital: boolean;
  base: string;
  product: { slug: string; title: string; image?: string };
}) {
  const [added, setAdded] = useState(false);
  const [id, setId] = useState((variants.find((v) => v.available > 0) ?? variants[0]!).id);
  const [qty, setQty] = useState(1);
  const v = variants.find((x) => x.id === id)!;
  const soldOut = variants.every((x) => x.available <= 0);
  const max = Math.max(1, Math.min(20, Number.isFinite(v.available) ? v.available : 20));
  const onSale = v.compareAt !== null && v.compareAt > v.price;
  const label = soldOut ? "نفدت الكمية" : digital ? "اشترِ واستلم الآن" : "اشترِ الآن";

  const add = () => {
    addToCart({ v: v.id, q: qty, slug: product.slug, title: product.title, label: v.label, price: v.price, image: product.image, max: Math.min(20, v.available), digital });
    setAdded(true);
  };

  const price = (
    <span className="flex flex-wrap items-baseline gap-x-2">
      <span className="price text-2xl">{formatSar(v.price * qty)}</span>
      {onSale && <s className="num text-base text-stone-500">{formatSar(v.compareAt! * qty)}</s>}
      {onSale && <span className="badge-sale">وفّر {Math.round(((v.compareAt! - v.price) / v.compareAt!) * 100)}٪</span>}
    </span>
  );

  return (
    <form id="buy" action={`${base}/checkout`} method="get" className="grid gap-5">
      <div className="grid gap-1">
        {price}
        <p className="text-sm text-stone-500">شامل ضريبة القيمة المضافة{qty > 1 ? ` · ${formatSar(v.price)} للقطعة` : ""}</p>
      </div>

      {optionLabel && (
        <fieldset>
          <legend className="label">{optionLabel}</legend>
          <div className="flex flex-wrap gap-2">
            {variants.map((x) => (
              <label key={x.id} className={`option-chip ${x.available <= 0 ? "cursor-not-allowed opacity-40 line-through" : ""}`}>
                <input
                  type="radio"
                  name="v"
                  value={x.id}
                  checked={x.id === id}
                  onChange={() => { setId(x.id); setQty(1); setAdded(false); }}
                  disabled={x.available <= 0}
                  className="sr-only"
                />
                {x.label}
                {x.available <= 0 && <span className="sr-only"> (نفدت)</span>}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {!optionLabel && <input type="hidden" name="v" value={id} />}

      {!digital && !soldOut && (
        <div className="flex items-center gap-4">
          <span className="label mb-0">الكمية</span>
          <div className="flex items-center rounded-xl border border-stone-300 bg-white">
            <button type="button" className="grid size-11 place-items-center text-xl text-stone-600 disabled:opacity-30" onClick={() => setQty((q) => Math.min(max, q + 1))} disabled={qty >= max} aria-label="زيادة الكمية">+</button>
            <output className="num w-8 text-center font-semibold" aria-live="polite">{qty}</output>
            <button type="button" className="grid size-11 place-items-center text-xl text-stone-600 disabled:opacity-30" onClick={() => setQty((q) => Math.max(1, q - 1))} disabled={qty <= 1} aria-label="إنقاص الكمية">−</button>
          </div>
          {Number.isFinite(v.available) && v.available > 0 && v.available <= 5 && <span className="text-sm font-medium text-amber-700">باقي {v.available} فقط</span>}
        </div>
      )}
      <input type="hidden" name="q" value={qty} />

      <div className="hidden gap-2 md:grid">
        <button className="btn w-full text-lg" disabled={soldOut}>{label}</button>
        <button type="button" className="btn-secondary w-full" disabled={soldOut} onClick={add}>أضف إلى السلة</button>
      </div>
      <p role="status" className={`flex items-center justify-between gap-3 rounded-xl bg-stone-50 px-3 py-2 text-sm ${added ? "" : "hidden"}`}>
        <span>أُضيف إلى السلة</span>
        <Link href={`${base}/cart`} className="font-semibold" style={{ color: "var(--brand)" }}>عرض السلة</Link>
      </p>

      {/* Phones: always within reach. */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-stone-200 bg-white/95 px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3 backdrop-blur md:hidden">
        <div className="mx-auto flex max-w-5xl items-center gap-3">
          <span className="grid shrink-0 leading-tight">
            <span className="price text-lg">{formatSar(v.price * qty)}</span>
            {onSale && <s className="num text-xs text-stone-500">{formatSar(v.compareAt! * qty)}</s>}
          </span>
          <button type="button" className="btn-secondary size-11 shrink-0 px-0" disabled={soldOut} onClick={add} aria-label="أضف إلى السلة">
            <svg aria-hidden viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M5 8h14l-1.2 11.1a1 1 0 0 1-1 .9H7.2a1 1 0 0 1-1-.9z" strokeLinejoin="round" /><path d="M9 10V6.5a3 3 0 0 1 6 0V10M12 12.5v4M10 14.5h4" strokeLinecap="round" /></svg>
          </button>
          <button className="btn flex-1" disabled={soldOut}>{label}</button>
        </div>
      </div>
    </form>
  );
}
