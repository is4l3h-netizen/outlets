"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { clientIp, storeForHost, storePath, requestOrigin } from "@/app/_lib/storefront";
import { customerFromSession, sendOtp, SESSION_COOKIE, SESSION_TTL_MS, verifyOtp } from "@/modules/otp";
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
    const cod = values.paymentMethod === "cod";
    const me = cod ? await customerFromSession(store.id, (await cookies()).get(SESSION_COOKIE)?.value) : null;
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
        paymentMethod: cod ? "cod" : "online",
      },
      values.idempotencyKey ?? "",
      { verifiedPhone: me?.phone ?? undefined },
    );
    if (order.paymentMethod === "cod") redirect(await storePath(`/orders/${orderAccessToken(store.id, order.orderId)}`));
    const pay = await startPayment(store.id, order.orderId, {
      successUrl: `${origin}/orders/${orderAccessToken(store.id, order.orderId)}`,
      backUrl: order.resumeToken ? `${origin}/resume/${order.resumeToken}` : `${origin}/`,
    });
    redirectUrl = pay.redirectUrl;
  } catch (e) {
    if (e && typeof e === "object" && "digest" in e && String((e as { digest: unknown }).digest).startsWith("NEXT_REDIRECT")) throw e;
    if (e instanceof AppError) return { error: e.userMessage, values };
    if (e && typeof e === "object" && "issues" in e) return { error: "تحقق من الحقول المدخلة", values };
    console.error(e);
    return { error: "حدث خطأ غير متوقع، حاول مرة أخرى", values };
  }
  redirect(redirectUrl);
}

export type CodeState = { ok?: boolean; sent?: "whatsapp" | "sms"; error?: string };

/** Cash on delivery: sends a one-time code to the phone typed in checkout. */
export async function sendCheckoutCode(host: string, phone: string): Promise<CodeState> {
  const { store } = await storeForHost(host);
  try {
    const r = await sendOtp(store.id, phone, { ip: await clientIp() });
    return { sent: r.channel };
  } catch (e) {
    return { error: e instanceof AppError ? e.userMessage : "تعذر إرسال الرمز" };
  }
}

/** Checks the code and signs the customer in, so the order can be placed as cash on delivery. */
export async function verifyCheckoutCode(host: string, phone: string, code: string): Promise<CodeState> {
  const { store } = await storeForHost(host);
  try {
    const s = await verifyOtp(store.id, phone, code);
    (await cookies()).set(SESSION_COOKIE, s.token, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: SESSION_TTL_MS / 1000, path: await storePath("/") });
    return { ok: true };
  } catch (e) {
    return { error: e instanceof AppError ? e.userMessage : "تعذر التحقق" };
  }
}
