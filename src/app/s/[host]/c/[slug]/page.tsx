import { notFound } from "next/navigation";
import { randomUUID } from "node:crypto";
import { storeForHost } from "@/app/_lib/storefront";
import { getCampaignBySlug } from "@/modules/donations";
import { formatSar } from "@/lib/money";
import { donateAction } from "./actions";
import { DonateForm } from "./form";

type Props = { params: Promise<{ host: string; slug: string }> };

export default async function CampaignPage({ params }: Props) {
  const { host, slug } = await params;
  const { store } = await storeForHost(host);
  if (store.kind !== "charity") notFound();
  const c = await getCampaignBySlug(store.id, slug);
  if (!c) notFound();
  const pct = Math.min(100, Math.round((c.raisedHalalas / c.goalHalalas) * 100));
  const open = ["sandbox_only", "pending_review", "live"].includes(c.status) && c.endsAt > new Date();
  return (
    <div className="grid gap-5">
      {c.status !== "live" && (
        <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
          هذه الحملة في بيئة التجربة. التبرعات اختبارية ولا يُحصَّل أي مبلغ حتى تكتمل التراخيص.
        </p>
      )}
      <h1 className="text-2xl font-bold">{c.title.ar}</h1>
      {c.description.ar && <p className="leading-8 text-stone-700">{c.description.ar}</p>}
      <section className="card grid gap-2">
        <div className="h-3 overflow-hidden rounded-full bg-stone-100" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <div className="h-full" style={{ width: `${pct}%`, background: "var(--brand)" }} />
        </div>
        <p className="text-sm">
          جُمع {formatSar(c.raisedHalalas)} من {formatSar(c.goalHalalas)} ({pct}%)
        </p>
      </section>
      <section className="card grid gap-1 text-sm text-stone-700">
        <h2 className="font-semibold text-stone-900">بيانات الترخيص</h2>
        <p>الجهة: {store.name.ar}</p>
        <p>رقم ترخيص الحملة: {c.licenseNumber ?? "—"}</p>
        <p>الجهة المرخِّصة: {c.licensingAuthority ?? "—"}</p>
        <p>الحساب البنكي المعتمد: <span dir="ltr">{c.approvedIban ?? "—"}</span></p>
        <p>الغرض: {c.purpose} · المستفيدون: {c.beneficiaries}</p>
      </section>
      {open ? (
        <DonateForm action={donateAction.bind(null, host, slug)} amounts={c.suggestedAmounts} idempotencyKey={randomUUID()} />
      ) : (
        <p className="card text-center">الحملة لا تستقبل تبرعات حاليًا.</p>
      )}
    </div>
  );
}
