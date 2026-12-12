"use client";
import Link from "next/link";
import { cartCount, useCart } from "./cart-store";

/** Header cart link with the item count. */
export function CartButton({ base }: { base: string }) {
  const n = cartCount(useCart());
  return (
    <Link href={`${base}/cart`} className="btn-ghost relative px-2.5" aria-label={n ? `السلة، ${n} منتجات` : "السلة"}>
      <svg aria-hidden viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="1.7">
        <path d="M5 8h14l-1.2 11.1a1 1 0 0 1-1 .9H7.2a1 1 0 0 1-1-.9z" strokeLinejoin="round" />
        <path d="M9 10V6.5a3 3 0 0 1 6 0V10" strokeLinecap="round" />
      </svg>
      {n > 0 && (
        <span aria-hidden className="num absolute -top-0.5 left-0.5 grid h-5 min-w-5 place-items-center rounded-full px-1 text-[0.6875rem] font-bold text-white" style={{ background: "var(--brand)" }}>
          {n > 99 ? "99+" : n}
        </span>
      )}
    </Link>
  );
}
