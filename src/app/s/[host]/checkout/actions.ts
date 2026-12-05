"use server";

import { redirect } from "next/navigation";
import { storeForHost, requestOrigin } from "@/app/_lib/storefront";
import { createOrder } from "@/modules/checkout";
import { orderAccessToken } from "@/modules/fulfillment";
import { startPayment } from "@/modules/payments";
import { AppError } from "@/lib/errors";

export type CheckoutState = { error?: string; values?: Record<string, string> };

export async function placeOrder(host: string, cart: { variantId: string; quantity: number }[], _prev: CheckoutState, form: FormData): Promise<CheckoutState> {
  const { store } = await storeForHost(host);
  const values = Object.fromEntries([...form.entries()].map(([k, v]) => [k, String(v)]));
  const origin = await requestOrigin();
  let redirectUrl: string;
  try {
    const order = await createOrder(
      store.id,
      {
        cart,
        phone: values.phone ?? "",
        name: values.name || undefined,
        email: values.email || undefined,
        address: values.city
          ? {
              city: values.city,
              shortAddress: values.shortAddress?.toUpperCase() || undefined,
              district: values.district || undefined,
              details: values.details || undefined,
              buildingNumber: values.buildingNumber || undefined,
              postCode: values.postCode || undefined,
              lat: values.lat ? Number(values.lat) : undefined,
              lng: values.lng ? Number(values.lng) : undefined,
            }
          : undefined,
        consent: { analytics: values.consent === "on", ads: values.consent === "on" },
      },
      values.idempotencyKey ?? "",
    );
    const pay = await startPayment(store.id, order.orderId, {
      successUrl: `${origin}/orders/${orderAccessToken(store.id, order.orderId)}`,
      backUrl: order.resumeToken ? `${origin}/resume/${order.resumeToken}` : `${origin}/`,
    });
    redirectUrl = pay.redirectUrl;
  } catch (e) {
    if (e instanceof AppError) return { error: e.userMessage, values };
    if (e && typeof e === "object" && "issues" in e) return { error: "تحقق من الحقول المدخلة", values };
    console.error(e);
    return { error: "حدث خطأ غير متوقع، حاول مرة أخرى", values };
  }
  redirect(redirectUrl);
}
