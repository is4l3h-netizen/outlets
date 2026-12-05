import { requireCtx } from "../_lib/session";
import { dashboardSummary } from "@/modules/backoffice";
import { formatSar } from "@/lib/money";
import { storeBaseUrl } from "@/modules/fulfillment";

export const dynamic = "force-dynamic";

export default async function AdminHome({ searchParams }: { searchParams: Promise<{ denied?: string }> }) {
  const ctx = await requireCtx();
  const { denied } = await searchParams;
  const s = await dashboardSummary(ctx);
  const store = ctx.stores.find((x) => x.id === ctx.storeId)!;
  return (
    <div className="grid gap-5">
      {denied && <p className="rounded-xl bg-red-50 p-3 text-red-800">ليست لديك صلاحية لتلك الصفحة.</p>}
      <h1 className="text-2xl font-bold">{store.name}</h1>
      {!s.paymentMode && <p className="rounded-xl bg-amber-50 p-3 text-amber-900">ما ينقص للنشر: اربط حساب الدفع من صفحة «الدفع».</p>}
      {s.paymentMode === "test" && <p className="rounded-xl bg-amber-50 p-3 text-amber-900">الدفع في وضع الاختبار: لا تُحصَّل مبالغ حقيقية.</p>}
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="card"><p className="text-sm text-stone-500">طلبات اليوم المدفوعة</p><p className="text-2xl font-bold">{s.paidToday}</p></div>
        <div className="card"><p className="text-sm text-stone-500">مبيعات اليوم</p><p className="text-2xl font-bold">{formatSar(s.revenueToday)}</p></div>
        <div className="card"><p className="text-sm text-stone-500">تنتظر التنفيذ</p><p className="text-2xl font-bold">{s.toFulfill}</p></div>
      </div>
      <p className="text-sm">
        رابط المتجر: <a className="text-teal-800 underline" href={storeBaseUrl(store.slug)} dir="ltr">{storeBaseUrl(store.slug)}</a>
      </p>
    </div>
  );
}
