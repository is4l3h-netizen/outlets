import Link from "next/link";
import { requireCtx } from "../_lib/session";
import { dashboardSummary, listOrders } from "@/modules/backoffice";
import { can } from "@/modules/auth/permissions";
import { getStore } from "@/modules/tenancy";
import { formatSar } from "@/lib/money";
import { storeBaseUrl } from "@/modules/fulfillment";
import { Hero3D } from "@/app/_ui/generative-3d";
import { STATUS_AR } from "../_lib/labels";

export const dynamic = "force-dynamic";

const dayName = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("ar-SA-u-nu-latn", { weekday: "short", timeZone: "UTC" });
const timeAgo = (d: Date) => d.toLocaleString("ar-SA-u-nu-latn", { timeZone: "Asia/Riyadh", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export default async function AdminHome({ searchParams }: { searchParams: Promise<{ denied?: string }> }) {
  const ctx = await requireCtx();
  const { denied } = await searchParams;
  const [s, found] = await Promise.all([dashboardSummary(ctx), getStore(ctx.storeId)]);
  const store = found!;
  const canOrders = can(ctx.role, "orders.read");
  const recent = canOrders ? (await listOrders(ctx, 5)) : [];
  const commerce = store.kind === "commerce";
  const url = storeBaseUrl(store.slug);
  const week = s.last7.reduce((a, d) => a + d.revenue, 0);
  const max = Math.max(1, ...s.last7.map((d) => d.revenue));

  const setup = [
    { done: s.paymentMode === "live", label: "ربط الدفع الفعلي", hint: s.paymentMode === "test" ? "يعمل الآن في وضع الاختبار" : "لم يُربط بعد", href: "/admin/settings", show: can(ctx.role, "payments.keys") },
    { done: s.products.active > 0, label: "نشر أول منتج", hint: `${s.products.active} منشور من ${s.products.total}`, href: "/admin/products", show: commerce },
    { done: s.products.active > 0 && s.products.noImage === 0, label: "صور لكل المنتجات", hint: s.products.noImage ? `${s.products.noImage} بلا صورة` : "مكتمل", href: "/admin/products", show: commerce },
    { done: Boolean(store.seo?.about), label: "نبذة عن المتجر", hint: "تظهر في الرئيسية ونتائج البحث", href: "/admin/seo", show: commerce && can(ctx.role, "seo.manage") },
  ].filter((x) => x.show);
  const doneCount = setup.filter((x) => x.done).length;

  return (
    <div className="grid gap-5">
      {denied && <p className="alert-error">ليست لديك صلاحية لتلك الصفحة.</p>}

      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {/* Welcome */}
        <section className="bento relative col-span-2 overflow-hidden p-5 sm:p-6 lg:row-span-2">
          <div className="pointer-events-none absolute -bottom-6 -left-6 size-44 sm:size-56" style={{ ["--brand" as string]: store.theme.primary }}>
            <Hero3D seed={store.slug + store.name.ar} primary={store.theme.primary} accent={store.theme.accent} />
          </div>
          <div className="relative grid h-full max-w-[62%] content-between gap-5 sm:max-w-[60%]">
            <div className="grid gap-1.5">
              <p className="text-sm text-stone-500">أهلًا بك في</p>
              <h1 className="text-2xl font-bold leading-snug sm:text-[1.75rem]">{store.name.ar}</h1>
              <a href={url} target="_blank" rel="noreferrer" dir="ltr" className="w-fit truncate text-sm text-stone-500 underline decoration-stone-300 hover:text-stone-900">
                {url.replace(/^https?:\/\//, "")}
              </a>
            </div>
            <div className="flex flex-wrap gap-2">
              {commerce && can(ctx.role, "catalog.write") && <Link href="/admin/products" className="btn min-h-10 px-4 text-sm">إضافة منتج</Link>}
              <a href={url} target="_blank" rel="noreferrer" className="btn-secondary min-h-10 px-4 text-sm">عرض المتجر</a>
            </div>
          </div>
        </section>

        <Stat label={commerce ? "مبيعات اليوم" : "تبرعات اليوم"} value={formatSar(s.revenueToday)} />
        <Stat label="طلبات مدفوعة اليوم" value={String(s.paidToday)} />
        <Stat label="تنتظر التنفيذ" value={String(s.toFulfill)} href={canOrders && s.toFulfill > 0 ? "/admin/orders" : undefined} tone={s.toFulfill > 0 ? "warn" : undefined} />
        {commerce ? <Stat label="منتجات منشورة" value={String(s.products.active)} href="/admin/products" /> : <Stat label="آخر 7 أيام" value={formatSar(week)} />}

        {/* Last 7 days */}
        <section className="bento col-span-2 grid gap-4 p-5 sm:p-6" aria-labelledby="week-title">
          <div className="flex items-baseline justify-between gap-3">
            <h2 id="week-title" className="font-semibold">المبيعات آخر 7 أيام</h2>
            <p className="num text-lg font-bold">{formatSar(week)}</p>
          </div>
          <ol className="grid h-36 grid-cols-7 items-end gap-2" aria-label="المبيعات اليومية">
            {s.last7.map((d, i) => {
              const today = i === s.last7.length - 1;
              return (
                <li key={d.day} className="group relative grid h-full grid-rows-[1fr_auto] gap-1.5" title={`${dayName(d.day)}: ${formatSar(d.revenue)} · ${d.orders} طلب`}>
                  <span className="sr-only">{`${dayName(d.day)}: ${formatSar(d.revenue)}، ${d.orders} طلب`}</span>
                  <div className="flex items-end rounded-lg bg-stone-50">
                    <div
                      aria-hidden
                      className="w-full rounded-t-[4px] transition-opacity group-hover:opacity-80"
                      style={{
                        height: d.revenue ? `${Math.max(4, (d.revenue / max) * 100)}%` : "2px",
                        background: d.revenue ? "var(--brand)" : "var(--color-stone-300)",
                        opacity: today ? 1 : 0.55,
                      }}
                    />
                  </div>
                  <span aria-hidden className={`text-center text-[0.6875rem] ${today ? "font-semibold text-stone-900" : "text-stone-500"}`}>{today ? "اليوم" : dayName(d.day)}</span>
                </li>
              );
            })}
          </ol>
        </section>

        {/* Setup */}
        {setup.length > 0 && (
          <section className="bento col-span-2 grid content-start gap-3 p-5 sm:p-6" aria-labelledby="setup-title">
            <div className="flex items-baseline justify-between gap-3">
              <h2 id="setup-title" className="font-semibold">{doneCount === setup.length ? "متجرك جاهز" : "ما ينقص متجرك"}</h2>
              <span className="num text-sm text-stone-500">{doneCount} من {setup.length}</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-stone-100" aria-hidden>
              <div className="h-full rounded-full" style={{ width: `${(doneCount / setup.length) * 100}%`, background: "var(--brand)" }} />
            </div>
            <ul className="grid gap-1">
              {setup.map((x) => (
                <li key={x.label}>
                  <Link href={x.href} className="-mx-2 flex min-h-11 items-center gap-3 rounded-xl px-2 transition hover:bg-stone-50">
                    <span aria-hidden className={`grid size-6 shrink-0 place-items-center rounded-full border ${x.done ? "border-transparent text-white" : "border-stone-300"}`} style={x.done ? { background: "var(--brand)" } : undefined}>
                      {x.done && <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="3"><path d="M5 12.5l4.5 4.5L19 7.5" strokeLinecap="round" strokeLinejoin="round" /></svg>}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className={`block text-sm font-medium ${x.done ? "text-stone-500 line-through decoration-stone-300" : ""}`}>{x.label}</span>
                      <span className="block text-xs text-stone-500">{x.hint}</span>
                    </span>
                    <span className="sr-only">{x.done ? "مكتمل" : "غير مكتمل"}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* Recent orders */}
        {canOrders && (
          <section className={`bento col-span-2 grid content-start gap-2 p-5 sm:p-6 ${setup.length === 0 ? "lg:col-span-4" : ""}`} aria-labelledby="recent-title">
            <div className="flex items-baseline justify-between gap-3">
              <h2 id="recent-title" className="font-semibold">{commerce ? "آخر الطلبات" : "آخر التبرعات"}</h2>
              <Link href="/admin/orders" className="text-sm font-medium" style={{ color: "var(--brand)" }}>عرض الكل</Link>
            </div>
            {recent.length === 0 ? (
              <p className="py-6 text-center text-sm text-stone-500">لا توجد طلبات بعد. ستظهر هنا أول ما يطلب عميل.</p>
            ) : (
              <ul className="divide-y divide-stone-100">
                {recent.map((o) => (
                  <li key={o.id}>
                    <Link href={`/admin/orders/${o.id}`} className="-mx-2 flex min-h-12 items-center justify-between gap-3 rounded-xl px-2 py-2 transition hover:bg-stone-50">
                      <span className="min-w-0">
                        <span className="num block text-sm font-semibold">#{o.number} <span className="font-normal text-stone-500">· {o.contactName || o.contactPhone || "—"}</span></span>
                        <span className="block text-xs text-stone-500">{timeAgo(o.createdAt)}</span>
                      </span>
                      <span className="grid shrink-0 justify-items-end gap-0.5">
                        <span className="num text-sm font-semibold">{formatSar(o.totalHalalas)}</span>
                        <span className={`status status-${o.status}`}>{STATUS_AR[o.status] ?? o.status}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>
    </div>
  );
}

function Stat({ label, value, href, tone }: { label: string; value: string; href?: string; tone?: "warn" }) {
  const body = (
    <>
      <p className="stat-label flex items-center gap-1.5">
        {tone === "warn" && <span aria-hidden className="size-2 rounded-full bg-amber-500" />}
        {label}
      </p>
      <p className="stat-value">{value}</p>
    </>
  );
  return href ? (
    <Link href={href} className="bento grid content-between gap-3 p-4 transition hover:border-stone-300 sm:p-5">{body}</Link>
  ) : (
    <div className="bento grid content-between gap-3 p-4 sm:p-5">{body}</div>
  );
}
