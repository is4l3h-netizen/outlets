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
import { STATUS_AR } from "../../../_lib/labels";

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

export default async function OrderDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string }> }) {
  const ctx = await requireCtx("orders.read");
  const { id } = await params;
  const { error } = await searchParams;
  const d = await orderDetail(ctx, id);
  const o = d.order;
  const refundable = o.totalHalalas - o.refundedHalalas;
  return (
    <div className="grid gap-5">
      <h1 className="text-2xl font-bold">طلب رقم {o.number} <span className="badge align-middle">{STATUS_AR[o.status]}</span></h1>
      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-800">{error}</p>}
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
          <p>الضريبة المضمّنة: {formatSar(o.vatHalalas)}</p>
          <p className="font-bold">الإجمالي: {formatSar(o.totalHalalas)}</p>
          {o.refundedHalalas > 0 && <p>المسترد: {formatSar(o.refundedHalalas)}</p>}
        </section>
      </div>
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
