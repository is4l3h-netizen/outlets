import { requireCtx } from "../../_lib/session";
import { auditTrail } from "@/modules/backoffice";

export const dynamic = "force-dynamic";

export default async function Audit() {
  const ctx = await requireCtx("audit.read");
  const rows = await auditTrail(ctx);
  return (
    <div className="grid gap-4">
      <h1 className="text-2xl font-bold">سجل التدقيق</h1>
      <div className="card overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead className="bg-stone-50 text-right"><tr><th className="p-3">الوقت</th><th>الإجراء</th><th>الهدف</th><th>تفاصيل</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-t border-stone-100">
                <td className="p-3">{r.createdAt.toLocaleString("ar-SA-u-nu-latn", { timeZone: "Asia/Riyadh" })}</td>
                <td dir="ltr" className="text-right">{r.action}</td>
                <td dir="ltr" className="text-right text-xs">{r.target}</td>
                <td dir="ltr" className="text-right text-xs">{JSON.stringify(r.metadata)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
