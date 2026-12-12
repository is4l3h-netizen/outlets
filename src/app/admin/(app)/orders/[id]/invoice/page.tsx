import { notFound } from "next/navigation";
import { requireCtx } from "../../../../_lib/session";
import { buildInvoice } from "@/modules/invoice";
import { InvoiceView } from "@/app/_ui/invoice-view";

export const metadata = { title: "الفاتورة" };
export const dynamic = "force-dynamic";

export default async function AdminInvoice({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireCtx("orders.read");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const inv = await buildInvoice(ctx.storeId, id);
  if (!inv) notFound();
  return <InvoiceView inv={inv} />;
}
