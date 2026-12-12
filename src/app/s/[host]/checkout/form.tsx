"use client";

import { useActionState, useState } from "react";
import type { CheckoutState, CodeState } from "./actions";
import type { GeoAddress } from "@/modules/geo";
import { AddressMap } from "./address-map";
import { clientStoreBase } from "../client-base";

type AddressFields = { shortAddress: string; city: string; district: string; details: string; buildingNumber: string; postCode: string; lat: string; lng: string };

type Props = {
  action: (prev: CheckoutState, form: FormData) => Promise<CheckoutState>;
  idempotencyKey: string;
  requiresShipping: boolean;
  hasDigital: boolean;
  payLabel: string;
  /** Short address → map point lookup is available (Google key set). */
  shortLookup?: boolean;
  /** Cash on delivery offer for this cart, or null when not available. */
  cod?: { feeLabel: string; payLabel: string } | null;
  /** Phone already verified in this store (customer session). */
  verifiedPhone?: string;
  sendCode?: (phone: string) => Promise<CodeState>;
  verifyCode?: (phone: string, code: string) => Promise<CodeState>;
};

const last9 = (p: string) => p.replace(/\D/g, "").slice(-9);

export function CheckoutForm({ action, idempotencyKey, requiresShipping, hasDigital, payLabel, shortLookup, cod, verifiedPhone, sendCode, verifyCode }: Props) {
  const [state, formAction, pending] = useActionState(action, {});
  const v = state.values ?? {};
  const [phone, setPhone] = useState(v.phone ?? "");
  const [method, setMethod] = useState<"online" | "cod">(v.paymentMethod === "cod" && cod ? "cod" : "online");
  const [verified, setVerified] = useState(verifiedPhone ?? "");
  const [otp, setOtp] = useState<{ step: "idle" | "sending" | "sent" | "checking"; code: string; msg?: string; err?: string }>({ step: "idle", code: "" });
  const isCod = method === "cod" && !!cod;
  const phoneOk = /^\d{9}$/.test(last9(phone));
  const phoneVerified = phoneOk && !!verified && last9(verified) === last9(phone);
  async function requestCode() {
    if (!sendCode) return;
    setOtp({ step: "sending", code: "" });
    const r = await sendCode(phone);
    setOtp(r.error ? { step: "idle", code: "", err: r.error } : { step: "sent", code: "", msg: r.sent === "sms" ? "أرسلنا الرمز برسالة نصية." : "أرسلنا الرمز عبر واتساب." });
  }
  async function checkCode() {
    if (!verifyCode) return;
    setOtp((o) => ({ ...o, step: "checking", err: undefined }));
    const r = await verifyCode(phone, otp.code);
    if (r.ok) {
      setVerified(phone);
      setOtp({ step: "idle", code: "" });
    } else setOtp((o) => ({ ...o, step: "sent", err: r.error }));
  }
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
      const res = await fetch(`${clientStoreBase()}/geo/short?code=${encodeURIComponent(addr.shortAddress.replace(/\s/g, ""))}`);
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
      <section className="bento grid gap-4 p-5 sm:p-6">
        <h2 className="step-title"><span className="step-num">1</span>بيانات التواصل</h2>
        <div>
          <label className="label" htmlFor="phone">رقم الجوال</label>
          <input className="input" id="phone" name="phone" inputMode="tel" autoComplete="tel" placeholder="05XXXXXXXX" required value={phone} onChange={(e) => setPhone(e.target.value)} dir="ltr" />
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
        <section className="bento grid gap-4 p-5 sm:p-6">
          <h2 className="step-title"><span className="step-num">2</span>عنوان التوصيل</h2>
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
      <input type="hidden" name="paymentMethod" value={isCod ? "cod" : "online"} />
      {cod && (
        <section className="bento grid gap-3 p-5 sm:p-6">
          <h2 className="step-title"><span className="step-num">{requiresShipping ? "3" : "2"}</span>طريقة الدفع</h2>
          <label className="choice">
            <input type="radio" name="pm" checked={!isCod} onChange={() => setMethod("online")} />
            <span className="grid"><span className="font-medium">الدفع الإلكتروني</span><span className="text-xs text-stone-500">مدى، البطاقات، Apple Pay</span></span>
          </label>
          <label className="choice">
            <input type="radio" name="pm" checked={isCod} onChange={() => setMethod("cod")} />
            <span className="grid"><span className="font-medium">الدفع عند الاستلام</span><span className="text-xs text-stone-500">{cod.feeLabel}</span></span>
          </label>
          {isCod && !phoneVerified && (
            <div className="grid gap-2 rounded-2xl bg-stone-50 p-4">
              <p className="text-sm">لتأكيد الطلب بالدفع عند الاستلام نتحقق من رقم جوالك برمز لمرة واحدة.</p>
              {otp.step === "idle" || otp.step === "sending" ? (
                <button type="button" className="btn-secondary justify-self-start" onClick={requestCode} disabled={!phoneOk || otp.step === "sending"}>
                  {otp.step === "sending" ? "نرسل…" : "أرسل رمز التحقق"}
                </button>
              ) : (
                <div className="grid gap-2">
                  {otp.msg && <p className="hint" role="status">{otp.msg}</p>}
                  <div className="flex gap-2">
                    <input className="input num w-32" aria-label="رمز التحقق" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={otp.code} onChange={(e) => setOtp((o) => ({ ...o, code: e.target.value.replace(/\D/g, "") }))} dir="ltr" />
                    <button type="button" className="btn-secondary" onClick={checkCode} disabled={otp.code.length < 4 || otp.step === "checking"}>
                      {otp.step === "checking" ? "نتحقق…" : "تحقق"}
                    </button>
                  </div>
                </div>
              )}
              {!phoneOk && <p className="hint">اكتب رقم جوالك أولًا.</p>}
              {otp.err && <p role="alert" className="alert-error">{otp.err}</p>}
            </div>
          )}
          {isCod && phoneVerified && <p className="alert-ok">تم التحقق من رقم جوالك ✓</p>}
        </section>
      )}
      <label className="flex items-start gap-2 text-sm text-stone-600">
        <input type="checkbox" name="consent" className="mt-1" defaultChecked={v.consent === "on"} />
        أوافق على استخدام ملفات القياس لتحسين الإعلانات (اختياري)
      </label>
      {state.error && (
        <p role="alert" className="alert-error">
          {state.error}
        </p>
      )}
      <div className="sticky bottom-0 z-10 -mx-4 grid gap-2 border-t border-stone-200 bg-white/95 px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3 backdrop-blur sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:p-0">
      <button className="btn w-full text-lg" disabled={pending || (isCod && !phoneVerified)}>
        {pending ? (isCod ? "نؤكد طلبك…" : "جارٍ التحويل للدفع…") : isCod ? cod.payLabel : payLabel}
      </button>
      <p className="text-center text-xs text-stone-600">{isCod ? "تدفع نقدًا أو بالشبكة عند استلام الطلب" : "الدفع عبر صفحة مزود الدفع الآمنة: مدى، البطاقات، Apple Pay"}</p>
      </div>
    </form>
  );
}
