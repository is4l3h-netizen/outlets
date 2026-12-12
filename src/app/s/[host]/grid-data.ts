import { availableQty, type listProducts } from "@/modules/catalog";
import type { GridProduct } from "./product-grid";

type Listed = Awaited<ReturnType<typeof listProducts>>[number];

/** Plain card data for the client product grid (min price, sale, sold out, first image). */
export function toGridProduct(p: Listed): GridProduct {
  const prices = p.variants.map((v) => v.priceHalalas);
  const minPrice = prices.length ? Math.min(...prices) : 0;
  const compare = Math.max(0, ...p.variants.filter((v) => v.priceHalalas === minPrice).map((v) => v.compareAtHalalas ?? 0));
  return {
    id: p.id,
    slug: p.slug,
    title: p.title.ar,
    type: p.type,
    minPrice,
    compareAt: compare > minPrice ? compare : null,
    priceVaries: prices.some((x) => x !== minPrice),
    soldOut: p.type === "physical" && p.variants.every((v) => availableQty(v) <= 0),
    image: p.images[0],
  };
}
