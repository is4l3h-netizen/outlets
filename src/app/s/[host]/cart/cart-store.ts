"use client";
import { useSyncExternalStore } from "react";
import { clientStoreBase } from "../client-base";

/**
 * The shopping cart lives in the browser (localStorage), one per store. Checkout re-prices
 * every line on the server, so the price kept here is only for display.
 */
export type CartLine = {
  v: string; // variant id
  q: number;
  slug: string;
  title: string;
  label: string; // variant label, e.g. "52"
  price: number; // halalas, display only
  image?: string; // URL of a small rendition
  max: number; // stock cap at the time it was added (≤ 20)
  digital?: boolean;
};

const MAX_Q = 20;
const key = () => `cart:${clientStoreBase() || location.host}`;
const listeners = new Set<() => void>();
let cache: { raw: string | null; lines: CartLine[] } = { raw: null, lines: [] };
const EMPTY: CartLine[] = [];

function read(): CartLine[] {
  const raw = localStorage.getItem(key());
  if (raw === cache.raw) return cache.lines;
  let lines: CartLine[] = [];
  try {
    const parsed = JSON.parse(raw ?? "[]");
    if (Array.isArray(parsed)) lines = parsed.filter((l) => l && typeof l.v === "string" && Number.isInteger(l.q) && l.q > 0);
  } catch {}
  cache = { raw, lines };
  return lines;
}

function write(lines: CartLine[]) {
  localStorage.setItem(key(), JSON.stringify(lines));
  listeners.forEach((f) => f());
}

function subscribe(f: () => void) {
  listeners.add(f);
  const onStorage = (e: StorageEvent) => e.key === key() && f();
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(f);
    window.removeEventListener("storage", onStorage);
  };
}

export function useCart() {
  return useSyncExternalStore(subscribe, read, () => EMPTY);
}

export function addToCart(line: CartLine) {
  const lines = [...read()];
  const i = lines.findIndex((l) => l.v === line.v);
  const cap = Math.min(MAX_Q, line.max);
  if (i >= 0) lines[i] = { ...lines[i]!, ...line, q: Math.min(cap, lines[i]!.q + line.q) };
  else lines.push({ ...line, q: Math.min(cap, line.q) });
  write(lines);
}

export function setQuantity(v: string, q: number) {
  write(read().flatMap((l) => (l.v !== v ? [l] : q <= 0 ? [] : [{ ...l, q: Math.min(q, Math.min(MAX_Q, l.max)) }])));
}

export function clearCart() {
  write([]);
}

export const cartCount = (lines: CartLine[]) => lines.reduce((n, l) => n + l.q, 0);
export const cartSubtotal = (lines: CartLine[]) => lines.reduce((n, l) => n + l.q * l.price, 0);
export const checkoutHref = (base: string, lines: CartLine[]) =>
  `${base}/checkout?${lines.map((l) => `v=${encodeURIComponent(l.v)}&q=${l.q}`).join("&")}`;
