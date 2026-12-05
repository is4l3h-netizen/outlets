import Link from "next/link";
import { requireCtx } from "../../_lib/session";
import { listOrders } from "@/modules/backoffice";
import { formatSar } from "@/lib/money";
import { STATUS_AR } from "../../_lib/labels";

export const dynamic = "force-dynamic";


export default async function Orders() {
  const ctx = await requireCtx("orders.read");
  const orders = await listOrders(ctx);
  return (
    <div className="grid gap-4">
      <h1 className="text-2xl font-bold">الطلبات</h1>
      <div className="card overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead className="bg-stone-50 text-right"><tr><th className="p-3">الرقم</th><th>النوع</th><th>العميل</th><th>الإجمالي</th><th>الحالة</th><th>التاريخ</th></tr></thead>
          <tbody>
            {orders.map((o) => (
              <tr key={o.id} className="border-t border-stone-100">
                <td className="p-3"><Link href={`/admin/orders/${o.id}`} className="underline">{o.number}</Link></td>
                <td>{o.kind === "donation" ? "تبرع" : "شراء"}</td>
                <td dir="ltr" className="text-right">{o.contactPhone}</td>
                <td>{formatSar(o.totalHalalas)}</td>
                <td><span className="badge">{STATUS_AR[o.status]}</span></td>
                <td>{o.createdAt.toLocaleString("ar-SA-u-nu-latn", { timeZone: "Asia/Riyadh" })}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
