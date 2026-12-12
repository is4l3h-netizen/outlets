"use client";
import { useEffect } from "react";
import { setQuantity } from "./cart-store";

/** On a confirmed order, removes the ordered variants from the cart (other items stay). */
export function ClearOrderedFromCart({ variantIds }: { variantIds: string[] }) {
  useEffect(() => {
    variantIds.forEach((v) => setQuantity(v, 0));
  }, [variantIds]);
  return null;
}
