import { revalidatePath } from "next/cache";
import { requireCtx } from "../../../_lib/session";
import { CAMPAIGN_STATUS_AR } from "../../../_lib/labels";
import { addCharityDocument, campaignReport, canActivateCampaign, submitForReview } from "@/modules/donations";
import { formatSar } from "@/lib/money";

export const dynamic = "force-dynamic";

async function addDocAction(campaignId: string, form: FormData) {
  "use server";
  const ctx = await requireCtx("campaigns.manage");
  const type = String(form.get("type")) as "charity_license" | "campaign_license" | "authority_approval";
  await addCharityDocument(ctx, {
    type,
    campaignId: type === "campaign_license" ? campaignId : undefined,
    number: String(form.get("number")),
    issuedAt: new Date(String(form.get("issuedAt"))),
    expiresAt: new Date(String(form.get("expiresAt"))),
  });
  revalidatePath(`/admin/campaigns/${campaignId}`);
}

async function reviewAction(campaignId: string) {
  "use server";
  const ctx = await requireCtx("campaigns.manage");
  await submitForReview(ctx, campaignId);
  revalidatePath(`/admin/campaigns/${campaignId}`);
}

export default async function CampaignAdmin({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireCtx("campaigns.manage");
  const { id } = await params;
  const [gate, report] = await Promise.all([canActivateCampaign(ctx.storeId, id), campaignReport(ctx, id)]);
  const c = report.campaign;
  return (
    <div className="grid gap-5">
      <h1 className="text-2xl font-bold">{c.title.ar} <span className="badge align-middle">{CAMPAIGN_STATUS_AR[c.status]}</span></h1>
      <section className="card">
        <h2 className="mb-2 font-semibold">شروط تفعيل استقبال التبرعات الفعلي</h2>
        <ul className="grid gap-1 text-sm">
          {gate.checks.map((x) => (
            <li key={x.key} className={x.ok ? "text-teal-800" : "text-stone-600"}>{x.ok ? "✓" : "○"} {x.label}</li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-stone-500">يُفعّل مدير المنصة الحملة بعد اكتمال كل الشروط. شرط موافقة الجهة المرخِّصة (م11) يحتاج رأيًا قانونيًا.</p>
        {c.status === "sandbox_only" && (
          <form action={reviewAction.bind(null, c.id)} className="mt-3"><button className="btn-secondary">إرسال للمراجعة</button></form>
        )}
      </section>
      <form action={addDocAction.bind(null, c.id)} className="card grid gap-3 sm:grid-cols-4">
        <h2 className="font-semibold sm:col-span-4">إضافة وثيقة نظامية</h2>
        <select name="type" className="input sm:col-span-4">
          <option value="charity_license">ترخيص الجمعية</option>
          <option value="campaign_license">قرار ترخيص هذه الحملة</option>
          <option value="authority_approval">موافقة الجهة المرخِّصة على التعاقد (م11)</option>
        </select>
        <input name="number" className="input" placeholder="رقم الوثيقة" required />
        <label className="block"><span className="label">تاريخ الإصدار</span><input name="issuedAt" type="date" className="input" required /></label>
        <label className="block"><span className="label">تاريخ الانتهاء</span><input name="expiresAt" type="date" className="input" required /></label>
        <button className="btn self-end">إضافة</button>
      </form>
      <section className="card overflow-x-auto">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="font-semibold">تقرير المطابقة</h2>
          <a className="btn-secondary py-1 text-sm" href={`/admin/campaigns/${c.id}/report`}>تصدير CSV</a>
        </div>
        <table className="w-full text-sm">
          <thead className="text-right"><tr><th>الإيصال</th><th>التاريخ</th><th>المبلغ</th><th>المسترد</th><th>المتبرع</th></tr></thead>
          <tbody>
            {report.rows.map((r) => (
              <tr key={r.receiptNumber ?? r.date} className="border-t border-stone-100">
                <td>{r.receiptNumber}</td><td>{r.date.slice(0, 10)}</td><td>{formatSar(r.amountHalalas)}</td><td>{formatSar(r.refundedHalalas)}</td><td>{r.donor}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="font-bold"><tr className="border-t"><td>الإجمالي ({report.totals.count})</td><td></td><td>{formatSar(report.totals.grossHalalas)}</td><td>{formatSar(report.totals.refundedHalalas)}</td><td>الصافي {formatSar(report.totals.netHalalas)}</td></tr></tfoot>
        </table>
      </section>
    </div>
  );
}
