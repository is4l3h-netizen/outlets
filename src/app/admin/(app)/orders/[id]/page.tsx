import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireCtx } from "../../../_lib/session";
import { orderDetail } from "@/modules/backoffice";
import { refundOrder } from "@/modules/payments";
import { can } from "@/modules/auth/permissions";
import { AppError } from "@/lib/errors";
import { formatSar, sarToHalalas } from "@/lib/money";
import { mapsLink } from "@/modules/geo";
import { createManualShipment, createShipment, listShipments, shippingRates } from "@/modules/shipping";
import { STATUS_AR } from "../../../_lib/labels";
import { cancelCodOrder, markCodCollected } from "@/modules/cod";

export const dynamic = "force-dynamic";

async function refundAction(orderId: string, form: FormData) {
  "use server";
  const ctx = await requireCtx("refunds.create");
  try {
    await refundOrder(ctx, orderId, {
      amountHalalas: sarToHalalas(Number(form.get("amount"))),
      idempotencyKey: String(form.get("idempotencyKey")),
      reason: String(form.get("reason") || "") || undefined,
    });
  } catch (e) {
    redirect(`/admin/orders/${orderId}?error=${encodeURIComponent(e instanceof AppError ? e.userMessage : "تعذر الاسترداد")}`);
  }
  revalidatePath(`/admin/orders/${orderId}`);
  redirect(`/admin/orders/${orderId}`);
}

async function codCollectedAction(orderId: string) {
  "use server";
  const ctx = await requireCtx("orders.fulfill");
  try {
    await markCodCollected(ctx, orderId);
  } catch (e) {
    redirect(`/admin/orders/${orderId}?error=${encodeURIComponent(e instanceof AppError ? e.userMessage : "تعذر تسجيل التحصيل")}`);
  }
  revalidatePath(`/admin/orders/${orderId}`);
  redirect(`/admin/orders/${orderId}`);
}

async function codCancelAction(orderId: string, form: FormData) {
  "use server";
  const ctx = await requireCtx("orders.fulfill");
  try {
    await cancelCodOrder(ctx, orderId, String(form.get("reason") ?? "").trim() || "cancelled_by_store");
  } catch (e) {
    redirect(`/admin/orders/${orderId}?error=${encodeURIComponent(e instanceof AppError ? e.userMessage : "تعذر إلغاء الطلب")}`);
  }
  revalidatePath(`/admin/orders/${orderId}`);
  redirect(`/admin/orders/${orderId}`);
}

const SHIP_AR: Record<string, string> = { label_created: "أُنشئت البوليصة", in_transit: "في الطريق", delivered: "تم التسليم", returned: "مرتجع", cancelled: "ملغاة" };

async function shipAction(orderId: string, form: FormData) {
  "use server";
  const ctx = await requireCtx("orders.fulfill");
  try {
    const rateId = String(form.get("rateId") ?? "");
    if (rateId) await createShipment(ctx, orderId, rateId);
    else
      await createManualShipment(ctx, orderId, {
        carrier: String(form.get("carrier") ?? ""),
        trackingNumber: String(form.get("trackingNumber") ?? ""),
        costHalalas: form.get("cost") ? sarToHalalas(Number(form.get("cost"))) : undefined,
      });
  } catch (e) {
    redirect(`/admin/orders/${orderId}?error=${encodeURIComponent(e instanceof AppError ? e.userMessage : "تعذر إنشاء الشحنة")}`);
  }
  revalidatePath(`/admin/orders/${orderId}`);
  redirect(`/admin/orders/${orderId}`);
}

export default async function OrderDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string }> }) {
  const ctx = await requireCtx("orders.read");
  const { id } = await params;
  const { error } = await searchParams;
  const d = await orderDetail(ctx, id);
  const o = d.order;
  const refundable = o.totalHalalas - o.refundedHalalas;
  const shipments = await listShipments(ctx.storeId, o.id);
  const canShip =
    can(ctx.role, "orders.fulfill") &&
    ["paid", "partially_refunded", "awaiting_cod"].includes(o.status) &&
    d.lines.some((l) => l.productType === "physical") &&
    !shipments.some((x) => x.status !== "cancelled" && x.status !== "returned");
  const rates = canShip ? await shippingRates(ctx, o.id).catch(() => ({ provider: null, rates: [] })) : { provider: null, rates: [] };
  return (
    <div className="grid gap-5">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="page-title">طلب رقم {o.number} <span className="badge align-middle">{STATUS_AR[o.status]}</span></h1>
        {o.kind === "purchase" && ["paid", "partially_refunded", "refunded"].includes(o.status) && (
          <a href={`/admin/orders/${o.id}/invoice`} className="btn-secondary min-h-9 py-1 text-sm">الفاتورة</a>
        )}
      </header>
      {error && <p role="alert" className="alert-error">{error}</p>}
      <div className="grid gap-4 sm:grid-cols-2">
        <section className="card text-sm">
          <h2 className="mb-2 font-semibold">العميل</h2>
          <p>{o.contactName ?? "—"}</p>
          <p dir="ltr" className="text-right">{o.contactPhone}</p>
          {o.contactEmail && <p dir="ltr" className="text-right">{o.contactEmail}</p>}
          {o.shippingAddress && <p className="mt-2">{[o.shippingAddress.shortAddress, o.shippingAddress.city, o.shippingAddress.district, o.shippingAddress.details, o.shippingAddress.postCode].filter(Boolean).join("، ")}</p>}
          {o.shippingAddress?.lat != null && o.shippingAddress.lng != null && (
            <a className="text-teal-800 underline" href={mapsLink(o.shippingAddress.lat, o.shippingAddress.lng)} target="_blank" rel="noreferrer">الموقع على الخريطة</a>
          )}
        </section>
        <section className="card text-sm">
          <h2 className="mb-2 font-semibold">المبالغ</h2>
          {d.lines.map((l) => <p key={l.id}>{l.title.ar} × {l.quantity}: {formatSar(l.lineTotalHalalas)}</p>)}
          <p>التوصيل: {formatSar(o.shippingHalalas)}</p>
          {o.codFeeHalalas > 0 && <p>رسوم الدفع عند الاستلام: {formatSar(o.codFeeHalalas)}</p>}
          <p>طريقة الدفع: {o.paymentMethod === "cod" ? "الدفع عند الاستلام" : "دفع إلكتروني"}</p>
          <p>الضريبة المضمّنة: {formatSar(o.vatHalalas)}</p>
          <p className="font-bold">الإجمالي: {formatSar(o.totalHalalas)}</p>
          {o.refundedHalalas > 0 && <p>المسترد: {formatSar(o.refundedHalalas)}</p>}
        </section>
      </div>
      {o.status === "awaiting_cod" && can(ctx.role, "orders.fulfill") && (
        <section className="card grid gap-3 text-sm">
          <h2 className="font-semibold">الدفع عند الاستلام</h2>
          <p className="text-stone-600">المبلغ المطلوب تحصيله من العميل: <span className="price">{formatSar(o.totalHalalas)}</span>. سجّل التحصيل بعد استلام المبلغ من شركة الشحن أو المندوب.</p>
          <form action={codCollectedAction.bind(null, o.id)}>
            <button className="btn">تم استلام المبلغ</button>
          </form>
          <form action={codCancelAction.bind(null, o.id)} className="flex flex-wrap items-end gap-2 border-t border-stone-200 pt-3">
            <label className="block grow"><span className="label">سبب الإلغاء (رفض الاستلام مثلًا)</span><input name="reason" className="input" maxLength={200} /></label>
            <button className="btn-secondary">إلغاء الطلب وإرجاع المخزون</button>
          </form>
        </section>
      )}
      {shipments.length > 0 && (
        <section className="card text-sm">
          <h2 className="mb-2 font-semibold">الشحن</h2>
          {shipments.map((x) => (
            <p key={x.id}>
              {x.carrier} · رقم التتبع <span dir="ltr">{x.trackingNumber}</span> · {SHIP_AR[x.status]} {x.costHalalas > 0 && `· ${formatSar(x.costHalalas)}`}
              {x.labelUrl && <> · <a className="underline" href={x.labelUrl} target="_blank" rel="noreferrer">البوليصة</a></>}
            </p>
          ))}
        </section>
      )}
      {canShip && (
        <section className="card grid gap-4 text-sm">
          <h2 className="font-semibold">شحن الطلب</h2>
          {rates.rates.length > 0 && (
            <form action={shipAction.bind(null, o.id)} className="grid gap-2">
              {rates.rates.map((r, i) => (
                <label key={r.rateId} className="flex items-center gap-2">
                  <input type="radio" name="rateId" value={r.rateId} defaultChecked={i === 0} />
                  {r.carrier} · {formatSar(r.priceHalalas)} · {r.etaDays} أيام
                </label>
              ))}
              <button className="btn">إنشاء البوليصة</button>
            </form>
          )}
          <form action={shipAction.bind(null, o.id)} className="grid gap-2 sm:grid-cols-4">
            <p className="text-stone-600 sm:col-span-4">{rates.provider ? "أو سجّل شحنًا يدويًا:" : "لم يُربط مزود شحن بعد. سجّل الشحن يدويًا:"}</p>
            <input name="carrier" className="input" placeholder="شركة الشحن" required />
            <input name="trackingNumber" className="input" placeholder="رقم التتبع" required dir="ltr" />
            <input name="cost" className="input" placeholder="التكلفة (ر.س)" inputMode="decimal" />
            <button className="btn-secondary">تسجيل الشحن</button>
          </form>
        </section>
      )}
      <section className="card text-sm">
        <h2 className="mb-2 font-semibold">محاولات الدفع</h2>
        {d.attempts.map((a) => (
          <p key={a.id}>{a.provider} · {a.mode === "test" ? "اختبار" : "تشغيل"} · {a.status} · {formatSar(a.amountHalalas)} {a.failureReason ? `· ${a.failureReason}` : ""}</p>
        ))}
      </section>
      <section className="card text-sm">
        <h2 className="mb-2 font-semibold">سجل الحالات</h2>
        <ol className="grid gap-1">
          {d.transitions.map((t) => (
            <li key={t.id}>{t.createdAt.toLocaleString("ar-SA-u-nu-latn", { timeZone: "Asia/Riyadh" })} · {t.fromState ?? "∅"} ← {t.toState} · {t.reason} ({t.source})</li>
          ))}
        </ol>
      </section>
      {can(ctx.role, "refunds.create") && refundable > 0 && ["paid", "partially_refunded"].includes(o.status) && (
        <form action={refundAction.bind(null, o.id)} className="card grid gap-3 sm:grid-cols-3">
          <h2 className="font-semibold sm:col-span-3">استرداد</h2>
          <input type="hidden" name="idempotencyKey" value={randomUUID()} />
          <label className="block"><span className="label">المبلغ (ر.س)</span><input name="amount" className="input" defaultValue={refundable / 100} inputMode="decimal" required /></label>
          <label className="block sm:col-span-2"><span className="label">السبب</span><input name="reason" className="input" /></label>
          <button className="btn sm:col-span-3">استرداد المبلغ</button>
        </form>
      )}
      {d.refunds.length > 0 && (
        <section className="card text-sm">
          <h2 className="mb-2 font-semibold">المستردات</h2>
          {d.refunds.map((r) => <p key={r.id}>{formatSar(r.amountHalalas)} · {r.status} · {r.reason ?? ""}</p>)}
        </section>
      )}
    </div>
  );
}
