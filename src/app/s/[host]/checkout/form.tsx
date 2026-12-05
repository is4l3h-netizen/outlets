"use client";

import { useActionState, useState } from "react";
import type { CheckoutState } from "./actions";
import type { GeoAddress } from "@/modules/geo";
import { AddressMap } from "./address-map";

type AddressFields = { shortAddress: string; city: string; district: string; details: string; buildingNumber: string; postCode: string; lat: string; lng: string };

type Props = {
  action: (prev: CheckoutState, form: FormData) => Promise<CheckoutState>;
  idempotencyKey: string;
  requiresShipping: boolean;
  hasDigital: boolean;
  payLabel: string;
  /** Short address → map point lookup is available (Google key set). */
  shortLookup?: boolean;
};

export function CheckoutForm({ action, idempotencyKey, requiresShipping, hasDigital, payLabel, shortLookup }: Props) {
  const [state, formAction, pending] = useActionState(action, {});
  const v = state.values ?? {};
  const [addr, setAddr] = useState<AddressFields>({
    shortAddress: v.shortAddress ?? "",
    city: v.city ?? "",
    district: v.district ?? "",
    details: v.details ?? "",
    buildingNumber: v.buildingNumber ?? "",
    postCode: v.postCode ?? "",
    lat: v.lat ?? "",
    lng: v.lng ?? "",
  });
  const set = (k: keyof AddressFields) => (e: React.ChangeEvent<HTMLInputElement>) => setAddr((a) => ({ ...a, [k]: e.target.value }));
  const [focus, setFocus] = useState<{ lat: number; lng: number; seq: number }>();
  const [lookup, setLookup] = useState<"idle" | "loading" | "found" | "notfound" | "error">("idle");
  const codeReady = /^[A-Za-z]{4}\d{4}$/.test(addr.shortAddress.replace(/\s/g, ""));
  async function findShortAddress() {
    setLookup("loading");
    try {
      const res = await fetch(`/geo/short?code=${encodeURIComponent(addr.shortAddress.replace(/\s/g, ""))}`);
      const body = (await res.json()) as { address: GeoAddress | null };
      if (!res.ok || !body.address) {
        setLookup(res.status === 404 ? "notfound" : "error");
        return;
      }
      const g = body.address;
      fromMap(g, { lat: g.lat, lng: g.lng });
      setFocus((f) => ({ lat: g.lat, lng: g.lng, seq: (f?.seq ?? 0) + 1 }));
      setLookup("found");
    } catch {
      setLookup("error");
    }
  }
  function fromMap(g: GeoAddress | null, p: { lat: number; lng: number }) {
    setAddr((a) => ({
      ...a,
      lat: String(p.lat),
      lng: String(p.lng),
      ...(g
        ? {
            city: g.city ?? a.city,
            district: g.district ?? a.district,
            shortAddress: g.shortAddress ?? a.shortAddress,
            buildingNumber: g.buildingNumber && /^\d{4}$/.test(g.buildingNumber) ? g.buildingNumber : a.buildingNumber,
            postCode: g.postCode && /^\d{5}$/.test(g.postCode) ? g.postCode : a.postCode,
            details: [g.street, g.buildingNumber && `مبنى ${g.buildingNumber}`].filter(Boolean).join("، ") || a.details,
          }
        : {}),
    }));
  }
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
          <AddressMap onResolve={fromMap} focus={focus} />
          <input type="hidden" name="lat" value={addr.lat} />
          <input type="hidden" name="lng" value={addr.lng} />
          <input type="hidden" name="buildingNumber" value={addr.buildingNumber} />
          <input type="hidden" name="postCode" value={addr.postCode} />
          <div>
            <label className="label" htmlFor="shortAddress">العنوان الوطني المختصر (مثل RRRD2929)</label>
            <div className="flex gap-2">
              <input className="input uppercase" id="shortAddress" name="shortAddress" maxLength={8} pattern="[A-Za-z]{4}[0-9]{4}" value={addr.shortAddress} onChange={set("shortAddress")} dir="ltr" />
              {shortLookup && (
                <button type="button" className="btn-secondary shrink-0" onClick={findShortAddress} disabled={!codeReady || lookup === "loading"}>
                  {lookup === "loading" ? "نبحث…" : "ابحث"}
                </button>
              )}
            </div>
            {lookup !== "idle" && lookup !== "loading" && (
              <p role="status" aria-live="polite" className={`mt-1 text-sm ${lookup === "found" ? "text-teal-800" : "text-amber-800"}`}>
                {lookup === "found" ? "وجدنا العنوان وعبّأنا الحقول وحددنا الموقع، راجعها قبل الدفع." : lookup === "notfound" ? "لم نجد هذا العنوان المختصر، تحقق منه أو حدد موقعك على الخريطة." : "تعذر البحث الآن، أكمل الحقول يدويًا."}
              </p>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="city">المدينة</label>
              <input className="input" id="city" name="city" required autoComplete="address-level2" value={addr.city} onChange={set("city")} />
            </div>
            <div>
              <label className="label" htmlFor="district">الحي</label>
              <input className="input" id="district" name="district" value={addr.district} onChange={set("district")} />
            </div>
          </div>
          <div>
            <label className="label" htmlFor="details">تفاصيل إضافية</label>
            <input className="input" id="details" name="details" value={addr.details} onChange={set("details")} placeholder="الشارع، رقم المبنى، علامة مميزة" />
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
