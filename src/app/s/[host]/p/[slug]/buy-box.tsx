"use client";
import { useState } from "react";
import { formatSar } from "@/lib/money";

export type BuyVariant = { id: string; label: string; price: number; compareAt: number | null; available: number };

/**
 * Variant chips, quantity and the buy button. Price and stock follow the chosen variant.
 * On phones a bar with the price and the button stays at the bottom of the screen.
 */
export function BuyBox({
  variants,
  optionLabel,
  digital,
  action,
}: {
  variants: BuyVariant[];
  optionLabel: string | null;
  digital: boolean;
  action: string;
}) {
  const [id, setId] = useState((variants.find((v) => v.available > 0) ?? variants[0]!).id);
  const [qty, setQty] = useState(1);
  const v = variants.find((x) => x.id === id)!;
  const soldOut = variants.every((x) => x.available <= 0);
  const max = Math.max(1, Math.min(20, Number.isFinite(v.available) ? v.available : 20));
  const onSale = v.compareAt !== null && v.compareAt > v.price;
  const label = soldOut ? "نفدت الكمية" : digital ? "اشترِ واستلم الآن" : "اشترِ الآن";

  const price = (
    <span className="flex flex-wrap items-baseline gap-x-2">
      <span className="price text-2xl">{formatSar(v.price * qty)}</span>
      {onSale && <s className="num text-base text-stone-500">{formatSar(v.compareAt! * qty)}</s>}
      {onSale && <span className="badge-sale">وفّر {Math.round(((v.compareAt! - v.price) / v.compareAt!) * 100)}٪</span>}
    </span>
  );

  return (
    <form id="buy" action={action} method="get" className="grid gap-5">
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
                  onChange={() => { setId(x.id); setQty(1); }}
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

      <button className="btn hidden w-full text-lg md:inline-flex" disabled={soldOut}>{label}</button>

      {/* Phones: always within reach. */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-stone-200 bg-white/95 px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3 backdrop-blur md:hidden">
        <div className="mx-auto flex max-w-5xl items-center gap-3">
          <span className="grid shrink-0 leading-tight">
            <span className="price text-lg">{formatSar(v.price * qty)}</span>
            {onSale && <s className="num text-xs text-stone-500">{formatSar(v.compareAt! * qty)}</s>}
          </span>
          <button className="btn flex-1" disabled={soldOut}>{label}</button>
        </div>
      </div>
    </form>
  );
}
