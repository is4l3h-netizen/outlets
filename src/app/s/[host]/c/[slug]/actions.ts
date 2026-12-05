"use server";

import { redirect } from "next/navigation";
import { storeForHost, requestOrigin } from "@/app/_lib/storefront";
import { createDonation } from "@/modules/donations";
import { orderAccessToken } from "@/modules/fulfillment";
import { startPayment } from "@/modules/payments";
import { AppError } from "@/lib/errors";

export type DonateState = { error?: string; values?: Record<string, string> };

export async function donateAction(host: string, slug: string, _prev: DonateState, form: FormData): Promise<DonateState> {
  const { store } = await storeForHost(host);
  const values = Object.fromEntries([...form.entries()].map(([k, v]) => [k, String(v)]));
  const amountSar = Number(values.custom || values.amount);
  const origin = await requestOrigin();
  let target: string;
  try {
    const d = await createDonation(
      store.id,
      {
        campaignSlug: slug,
        amountHalalas: Math.round(amountSar * 100),
        phone: values.phone ?? "",
        name: values.name || undefined,
        anonymous: values.anonymous === "on",
      },
      values.idempotencyKey ?? "",
    );
    const status = `${origin}/orders/${orderAccessToken(store.id, d.orderId)}`;
    target = (await startPayment(store.id, d.orderId, { successUrl: status, backUrl: `${origin}/c/${slug}` })).redirectUrl;
  } catch (e) {
    if (e instanceof AppError) return { error: e.userMessage, values };
    if (e && typeof e === "object" && "issues" in e) return { error: "تحقق من المبلغ ورقم الجوال", values };
    console.error(e);
    return { error: "حدث خطأ غير متوقع", values };
  }
  redirect(target);
}
