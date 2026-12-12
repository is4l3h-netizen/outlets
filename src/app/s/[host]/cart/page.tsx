import type { Metadata } from "next";
import { storeBase, storeForHost } from "@/app/_lib/storefront";
import { CartView } from "./cart-view";

export const metadata: Metadata = { title: "السلة", robots: { index: false } };

export default async function CartPage({ params }: { params: Promise<{ host: string }> }) {
  const { store } = await storeForHost((await params).host);
  const base = await storeBase();
  return <CartView base={base} shippingHalalas={store.flatShippingHalalas} />;
}
