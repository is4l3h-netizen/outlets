import Link from "next/link";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireCtx } from "../../_lib/session";
import { availableQty, listProducts, setProductStatus } from "@/modules/catalog";
import { can } from "@/modules/auth/permissions";
import { AppError } from "@/lib/errors";
import { storeBaseUrl } from "@/modules/fulfillment";
import { ProductList, type ListItem } from "./product-list";

export const dynamic = "force-dynamic";

async function statusAction(productId: string, status: "active" | "draft") {
  "use server";
  const ctx = await requireCtx("catalog.write");
  try {
    await setProductStatus(ctx, productId, status);
  } catch (e) {
    redirect(`/admin/products?error=${encodeURIComponent(e instanceof AppError ? e.userMessage : "حدث خطأ")}`);
  }
  revalidatePath("/admin/products");
}

export default async function Products({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const ctx = await requireCtx("catalog.read");
  const { error } = await searchParams;
  const products = await listProducts(ctx.storeId);
  const base = storeBaseUrl(ctx.stores.find((s) => s.id === ctx.storeId)!.slug);
  const canWrite = can(ctx.role, "catalog.write");
  const items: ListItem[] = products.map((p) => {
    const prices = p.variants.map((v) => v.priceHalalas);
    const stock = p.type === "digital" ? null : p.variants.reduce((n, v) => n + Math.max(0, availableQty(v)), 0);
    const thumb = p.images[0]?.renditions["w320.webp"];
    return {
      id: p.id,
      title: p.title.ar,
      slug: p.slug,
      type: p.type,
      status: p.status,
      minPrice: prices.length ? Math.min(...prices) : 0,
      maxPrice: prices.length ? Math.max(...prices) : 0,
      variants: p.variants.length,
      stock,
      thumb: thumb ? `${base}/media/${thumb}` : null,
    };
  });
  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="page-title">المنتجات <span className="num text-base font-normal text-stone-500">({items.length})</span></h1>
        {canWrite && (
          <Link href="/admin/products/new" className="btn min-h-10 px-4 text-sm">
            <span aria-hidden className="text-lg leading-none">+</span>
            منتج جديد
          </Link>
        )}
      </div>
      {error && <p role="alert" className="alert-error">{error}</p>}
      <ProductList
        items={items}
        storeUrl={base}
        canWrite={canWrite}
        toggle={canWrite ? Object.fromEntries(items.map((i) => [i.id, statusAction.bind(null, i.id, i.status === "active" ? "draft" : "active")])) : {}}
      />
    </div>
  );
}
