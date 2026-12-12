import { notFound, redirect } from "next/navigation";
import { sandbox } from "@/modules/payments";
import { formatSar } from "@/lib/money";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";
export const metadata = { title: "بوابة دفع تجريبية", robots: { index: false } };

async function complete(invoice: string, outcome: "paid" | "failed") {
  "use server";
  if (env().PAYMENTS_DRIVER !== "sandbox") notFound();
  const p = await sandbox.pay(invoice, outcome).catch(() => null);
  const current = p ?? (await sandbox.get(invoice));
  if (!current) notFound();
  // Deliver the webhook like the provider would (the secret comes from the store's saved connection).
  if (p && current.callbackUrl) {
    const storeId = current.metadata.store_id!;
    const { getConnection } = await import("@/modules/payments");
    const conn = await getConnection(storeId);
    // Live keys never go through the sandbox (see providerFor); refuse if they somehow do.
    if (conn.mode !== "test") notFound();
    const body = await sandbox.webhookBody(invoice, { secretToken: conn.webhookSecret });
    await fetch(current.callbackUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body }).catch((e) => console.error("[sandbox] webhook", e));
  }
  redirect(current.successUrl ?? "/");
}

/** Stand-in for Moyasar's hosted invoice page while the platform has no real keys. */
export default async function SandboxPay({ params }: { params: Promise<{ invoice: string }> }) {
  if (env().PAYMENTS_DRIVER !== "sandbox") notFound();
  const { invoice } = await params;
  const p = await sandbox.get(invoice);
  if (!p) notFound();
  return (
    <main className="mx-auto grid max-w-md gap-4 p-6">
      <p className="alert-warn">بوابة دفع تجريبية تحاكي ميسر. لا تُدخل بيانات بطاقة حقيقية.</p>
      <div className="card text-center">
        <p className="text-sm text-stone-500">المبلغ المطلوب</p>
        <p className="text-3xl font-bold">{formatSar(p.amount)}</p>
        <p className="mt-1 text-xs text-stone-500" dir="ltr">{p.invoiceId}</p>
      </div>
      {p.status === "initiated" ? (
        <div className="grid gap-3">
          <form action={complete.bind(null, invoice, "paid")}>
            <button className="btn w-full">ادفع ببطاقة اختبار (نجاح)</button>
          </form>
          <form action={complete.bind(null, invoice, "failed")}>
            <button className="btn-secondary w-full">محاكاة رفض البطاقة</button>
          </form>
        </div>
      ) : (
        <p className="card text-center">حالة الفاتورة: {p.status}</p>
      )}
    </main>
  );
}
