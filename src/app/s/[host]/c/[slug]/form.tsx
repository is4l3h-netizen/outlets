"use client";

import { useActionState } from "react";
import type { DonateState } from "./actions";

export function DonateForm({ action, amounts, idempotencyKey }: { action: (p: DonateState, f: FormData) => Promise<DonateState>; amounts: number[]; idempotencyKey: string }) {
  const [state, formAction, pending] = useActionState(action, {});
  const v = state.values ?? {};
  return (
    <form action={formAction} className="card grid gap-4">
      <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
      <fieldset>
        <legend className="label">مبلغ التبرع</legend>
        <div className="grid grid-cols-3 gap-2">
          {amounts.map((a, i) => (
            <label key={a} className="btn-secondary cursor-pointer has-[:checked]:border-teal-700 has-[:checked]:ring-2 has-[:checked]:ring-teal-700/20">
              <input type="radio" name="amount" value={a / 100} defaultChecked={v.amount ? v.amount === String(a / 100) : i === 0} className="sr-only" />
              {a / 100} ر.س
            </label>
          ))}
        </div>
        <input className="input mt-2" name="custom" inputMode="decimal" placeholder="مبلغ آخر (ر.س)" defaultValue={v.custom} />
      </fieldset>
      <div>
        <label className="label" htmlFor="phone">رقم الجوال (لإرسال الإيصال)</label>
        <input className="input" id="phone" name="phone" inputMode="tel" required placeholder="05XXXXXXXX" dir="ltr" defaultValue={v.phone} />
      </div>
      <div>
        <label className="label" htmlFor="name">الاسم (اختياري)</label>
        <input className="input" id="name" name="name" defaultValue={v.name} />
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="anonymous" defaultChecked={v.anonymous === "on"} /> إخفاء اسمي (فاعل خير)
      </label>
      {state.error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-800">{state.error}</p>}
      <button className="btn w-full text-lg" disabled={pending}>{pending ? "جارٍ التحويل…" : "تبرّع الآن"}</button>
    </form>
  );
}
