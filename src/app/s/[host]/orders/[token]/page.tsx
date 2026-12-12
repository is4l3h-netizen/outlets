import { ClearOrderedFromCart } from "../../cart/clear-cart";
import { notFound, redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { storeForHost } from "@/app/_lib/storefront";
import { getOrder } from "@/modules/checkout";
import { listAttempts, startPayment } from "@/modules/payments";
import { requestOrigin, storePath } from "@/app/_lib/storefront";
import { AppError } from "@/lib/errors";
import { listEntitlements, readOrderAccessToken, signDownload } from "@/modules/fulfillment";
import { withStore } from "@/db/client";
import { campaign, donation } from "@/db/schema";
import { formatSar } from "@/lib/money";
import { TrackEvent } from "../../_analytics/analytics";

export const metadata = { title: "حالة الطلب", robots: { index: false } };
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ host: string; token: string }>; searchParams: Promise<{ error?: string }> };

async function downloadAction(host: string, token: string, entitlementId: string) {
  "use server";
  const { store } = await storeForHost(host);
  const access = readOrderAccessToken(token);
  if (!access || access.storeId !== store.id) notFound();
  const ents = await listEntitlements(store.id, access.orderId);
  if (!ents.some((e) => e.e.id === entitlementId)) notFound();
  redirect(await storePath(`/d/${signDownload(store.id, entitlementId)}`));
}

async function retryAction(host: string, token: string) {
  "use server";
  const { store } = await storeForHost(host);
  const access = readOrderAccessToken(token);
  if (!access || access.storeId !== store.id) notFound();
  const origin = await requestOrigin();
  let target: string;
  try {
    target = (await startPayment(store.id, access.orderId, { successUrl: `${origin}/orders/${token}`, backUrl: `${origin}/orders/${token}` })).redirectUrl;
  } catch (e) {
    redirect(`${origin}/orders/${token}?error=${encodeURIComponent(e instanceof AppError ? e.userMessage : "تعذر متابعة الدفع")}`);
  }
  redirect(target);
}

export default async function OrderPage({ params, searchParams }: Props) {
  const { host, token } = await params;
  const { error } = await searchParams;
  const { store } = await storeForHost(host);
  const access = readOrderAccessToken(token);
  if (!access || access.storeId !== store.id) notFound();
  const data = await getOrder(store.id, access.orderId);
  if (!data) notFound();
  const { order, lines } = data;
  const attempts = order.status === "pending_payment" ? await listAttempts(store.id, order.id) : [];
  const latest = attempts.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  const failed = order.status === "pending_payment" && latest?.status === "failed";
  const pending = order.status === "pending_payment" && !failed;
  const ents = order.status === "paid" || order.status === "partially_refunded" ? await listEntitlements(store.id, order.id) : [];
  const don =
    order.kind === "donation"
      ? await withStore(store.id, async (tx) =>
          (await tx.select({ d: donation, c: campaign }).from(donation).innerJoin(campaign, eq(campaign.id, donation.campaignId)).where(eq(donation.orderId, order.id)))[0],
        )
      : undefined;

  // Paid, but the worker has not yet granted files / issued the receipt: keep refreshing briefly.
  const recentlyPaid = order.paidAt != null && Date.now() - order.paidAt.getTime() < 5 * 60_000;
  const hasDigital = lines.some((l) => l.productType === "digital");
  const awaitingDelivery = recentlyPaid && ((hasDigital && ents.length === 0) || (don != null && !don.d.receiptNumber));
  return (
    <div className="mx-auto w-full max-w-2xl grid gap-5">
      {(pending || awaitingDelivery) && <meta httpEquiv="refresh" content="3" />}
      {order.kind !== "donation" && (order.status === "paid" || order.status === "awaiting_cod") && (
        <ClearOrderedFromCart variantIds={lines.map((l) => l.variantId).filter((x): x is string => Boolean(x))} />
      )}
      {order.kind !== "donation" && (order.status === "paid" || order.status === "awaiting_cod") && (
        <TrackEvent
          once={`purchase-${order.id}`}
          event={{
            name: "purchase",
            currency: store.currency,
            valueHalalas: order.totalHalalas,
            transactionId: String(order.number),
            shippingHalalas: order.shippingHalalas,
            taxHalalas: order.vatHalalas,
            items: lines.map((l) => ({ id: l.sku ?? l.variantId ?? l.id, name: l.title.ar, priceHalalas: l.unitPriceHalalas, quantity: l.quantity })),
          }}
        />
      )}
      <div className="card text-center">
        {pending && (
          <>
            <p className="text-lg font-semibold">نتحقق من الدفع…</p>
            <p className="text-sm text-stone-500">تتحدث الصفحة تلقائيًا. لا تُغلقها.</p>
          </>
        )}
        {failed && (
          <>
            <p className="text-lg font-semibold">لم يكتمل الدفع</p>
            <p className="text-sm text-stone-600">{latest?.failureReason ?? "رُفضت العملية"}. بياناتك محفوظة، ويمكنك المحاولة مجددًا.</p>
            {error && <p className="mt-2 text-sm text-red-700">{error}</p>}
            <form action={retryAction.bind(null, host, token)} className="mt-3">
              <button className="btn">أعد المحاولة</button>
            </form>
          </>
        )}
        {order.status === "paid" && (
          <p className="text-lg font-semibold text-teal-800">{order.kind === "donation" ? "تقبّل الله تبرعك" : "تم الدفع بنجاح"} ✓</p>
        )}
        {order.status === "awaiting_cod" && (
          <>
            <p className="text-lg font-semibold text-teal-800">تم تأكيد طلبك ✓</p>
            <p className="text-sm text-stone-600">ادفع {formatSar(order.totalHalalas)} نقدًا أو بالشبكة عند استلام الطلب.</p>
          </>
        )}
        {order.status === "cancelled" && order.paymentMethod === "cod" && <p className="text-lg font-semibold">أُلغي الطلب</p>}
        {order.status === "expired" && <p className="text-lg font-semibold">انتهت مدة حجز الطلب دون إتمام الدفع</p>}
        {(order.status === "refunded" || order.status === "partially_refunded") && <p className="text-lg font-semibold">تم استرداد {formatSar(order.refundedHalalas)}</p>}
        <p className="mt-2 text-sm text-stone-600">رقم الطلب {order.number} · {formatSar(order.totalHalalas)}</p>
        {order.kind === "purchase" && ["paid", "partially_refunded", "refunded"].includes(order.status) && (
          <p className="mt-3">
            <a href={await storePath(`/orders/${token}/invoice`)} className="btn-secondary">عرض الفاتورة</a>
          </p>
        )}
      </div>

      {don && (
        <section className="card grid gap-1 text-sm">
          <h2 className="mb-1 font-semibold">إيصال التبرع</h2>
          <p>الحملة: {don.c.title.ar}</p>
          <p>رقم الإيصال: {don.d.receiptNumber ?? "يصدر خلال لحظات…"}</p>
          <p>رقم ترخيص الحملة: {don.d.licenseNumber ?? "—"}</p>
          {don.d.sandbox && <p className="mt-2 rounded-lg bg-amber-50 p-2 text-amber-900">تبرع اختباري في بيئة التجربة، لم يُحصَّل أي مبلغ.</p>}
        </section>
      )}

      {hasDigital && ents.length === 0 && order.status === "paid" && <p className="card text-center text-sm">نجهّز ملفاتك… تصلك أيضًا على بريدك.</p>}
      {ents.length > 0 && (
        <section className="card grid gap-3">
          <h2 className="font-semibold">ملفاتك</h2>
          {ents.map((e) => (
            <form key={e.e.id} action={downloadAction.bind(null, host, token, e.e.id)} className="flex items-center justify-between gap-3">
              <span>
                {e.filename} <span className="text-xs text-stone-600">({e.e.maxDownloads - e.e.downloadsUsed} تنزيلات متبقية)</span>
              </span>
              <button className="btn px-4 py-2" disabled={!!e.e.revokedAt || e.e.downloadsUsed >= e.e.maxDownloads}>تنزيل</button>
            </form>
          ))}
        </section>
      )}

      {order.kind === "purchase" && (
        <section className="card">
          <ul className="grid gap-1 text-sm">
            {lines.map((l) => (
              <li key={l.id} className="flex justify-between">
                <span>{l.title.ar} × {l.quantity}</span>
                <span>{formatSar(l.lineTotalHalalas)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
