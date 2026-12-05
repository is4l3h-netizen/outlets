"use client";

import { useActionState } from "react";
import type { CheckoutState } from "./actions";

type Props = {
  action: (prev: CheckoutState, form: FormData) => Promise<CheckoutState>;
  idempotencyKey: string;
  requiresShipping: boolean;
  hasDigital: boolean;
  payLabel: string;
};

export function CheckoutForm({ action, idempotencyKey, requiresShipping, hasDigital, payLabel }: Props) {
  const [state, formAction, pending] = useActionState(action, {});
  const v = state.values ?? {};
  return (
    <form action={formAction} className="grid gap-5">
      <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
      <section className="card grid gap-3">
        <h2 className="font-semibold">1. بيانات التواصل</h2>
        <div>
          <label className="label" htmlFor="phone">رقم الجوال</label>
          <input className="input" id="phone" name="phone" inputMode="tel" autoComplete="tel" placeholder="05XXXXXXXX" required defaultValue={v.phone} dir="ltr" />
        </div>
        <div>
          <label className="label" htmlFor="name">الاسم</label>
          <input className="input" id="name" name="name" autoComplete="name" defaultValue={v.name} />
        </div>
        {hasDigital && (
          <div>
            <label className="label" htmlFor="email">البريد الإلكتروني (لاستلام الملف)</label>
            <input className="input" id="email" name="email" type="email" autoComplete="email" required defaultValue={v.email} dir="ltr" />
          </div>
        )}
      </section>
      {requiresShipping && (
        <section className="card grid gap-3">
          <h2 className="font-semibold">2. عنوان التوصيل</h2>
          <div>
            <label className="label" htmlFor="shortAddress">العنوان الوطني المختصر (مثل RRRD2929)</label>
            <input className="input uppercase" id="shortAddress" name="shortAddress" maxLength={8} pattern="[A-Za-z]{4}[0-9]{4}" defaultValue={v.shortAddress} dir="ltr" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="city">المدينة</label>
              <input className="input" id="city" name="city" required autoComplete="address-level2" defaultValue={v.city} />
            </div>
            <div>
              <label className="label" htmlFor="district">الحي</label>
              <input className="input" id="district" name="district" defaultValue={v.district} />
            </div>
          </div>
          <div>
            <label className="label" htmlFor="details">تفاصيل إضافية</label>
            <input className="input" id="details" name="details" defaultValue={v.details} />
          </div>
        </section>
      )}
      <label className="flex items-start gap-2 text-sm text-stone-600">
        <input type="checkbox" name="consent" className="mt-1" defaultChecked={v.consent === "on"} />
        أوافق على استخدام ملفات القياس لتحسين الإعلانات (اختياري)
      </label>
      {state.error && (
        <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-800">
          {state.error}
        </p>
      )}
      <button className="btn w-full text-lg" disabled={pending}>
        {pending ? "جارٍ التحويل للدفع…" : payLabel}
      </button>
      <p className="text-center text-xs text-stone-500">الدفع عبر صفحة مزود الدفع الآمنة: مدى، البطاقات، Apple Pay</p>
    </form>
  );
}
