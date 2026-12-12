import Link from "next/link";
import { storeBase } from "@/app/_lib/storefront";

export const metadata = { title: "غير موجود", robots: { index: false } };

/** Inside a store (e.g. a removed product): keeps the store's header and offers a way back. */
export default async function StoreNotFound() {
  const base = await storeBase();
  return (
    <div className="mx-auto grid max-w-md gap-4 py-10 text-center">
      <h1 className="page-title">لم نجد ما تبحث عنه</h1>
      <p className="text-stone-600">ربما بيع المنتج أو تغيّر رابطه.</p>
      <Link href={`${base}/#products`} className="btn-secondary justify-self-center">تصفّح المنتجات</Link>
    </div>
  );
}
