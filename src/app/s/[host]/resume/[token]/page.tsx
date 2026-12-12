import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { storeForHost, storePath, requestOrigin } from "@/app/_lib/storefront";
import { resumeOrder } from "@/modules/checkout";
import { orderAccessToken } from "@/modules/fulfillment";
import { startPayment } from "@/modules/payments";
import { AppError } from "@/lib/errors";

export const dynamic = "force-dynamic";

/** Resume link (valid 24 h): continue paying a pending order, or show where it stands. */
export default async function Resume({ params }: { params: Promise<{ host: string; token: string }> }) {
  const { host, token } = await params;
  const { store } = await storeForHost(host);
  const r = await resumeOrder(store.id, token);
  if (!r) notFound();
  const origin = await requestOrigin();
  const statusUrl = `/orders/${orderAccessToken(store.id, r.order.id)}`;
  if (r.order.status !== "pending_payment") redirect(await storePath(statusUrl));
  let target: string | null = null;
  let error: string | null = null;
  try {
    target = (await startPayment(store.id, r.order.id, { successUrl: `${origin}${statusUrl}`, backUrl: `${origin}/resume/${token}` })).redirectUrl;
  } catch (e) {
    error = e instanceof AppError ? e.userMessage : "تعذر متابعة الدفع";
  }
  if (target) redirect(target);
  return (
    <div className="mx-auto w-full max-w-2xl card text-center">
      <p className="mb-4">{error}</p>
      <Link className="btn-secondary" href={await storePath("/")}>العودة للمتجر</Link>
    </div>
  );
}
