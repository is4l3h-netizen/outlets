import { notFound } from "next/navigation";
import { storeForHost } from "@/app/_lib/storefront";
import { readOrderAccessToken } from "@/modules/fulfillment";
import { buildInvoice } from "@/modules/invoice";
import { InvoiceView } from "@/app/_ui/invoice-view";

export const metadata = { title: "الفاتورة", robots: { index: false } };
export const dynamic = "force-dynamic";

export default async function CustomerInvoice({ params }: { params: Promise<{ host: string; token: string }> }) {
  const { host, token } = await params;
  const { store } = await storeForHost(host);
  const access = readOrderAccessToken(token);
  if (!access || access.storeId !== store.id) notFound();
  const inv = await buildInvoice(store.id, access.orderId);
  if (!inv) notFound();
  return <InvoiceView inv={inv} />;
}
