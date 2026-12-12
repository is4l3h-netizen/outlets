import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireCtx } from "../../_lib/session";
import { saveConnection } from "@/modules/payments";
import { dashboardSummary } from "@/modules/backoffice";
import { AppError } from "@/lib/errors";
import { env } from "@/lib/env";
import { hasShippingConnection, saveShippingConnection } from "@/modules/shipping";
import { IntegrationsSection } from "./integrations";
import { getCodSettings, saveCodSettings } from "@/modules/cod";
import { formatSar } from "@/lib/money";
import { getStoreAiSetting, PROVIDER_LABELS, providers, removeStoreAiSetting, saveStoreAiSetting, setStoreAiModel, usageThisMonth } from "@/modules/ai";

const errUrl = (e: unknown, fallback: string) => `/admin/settings?error=${encodeURIComponent(e instanceof AppError ? e.userMessage : e && typeof e === "object" && "issues" in e ? "تحقق من الحقول" : fallback)}#ai`;

async function saveAiAction(form: FormData) {
  "use server";
  const ctx = await requireCtx("ai.keys");
  const g = (k: string) => String(form.get(k) ?? "").trim();
  try {
    if (g("apiKey")) await saveStoreAiSetting(ctx, { provider: g("provider"), model: g("model"), apiKey: g("apiKey") });
    else await setStoreAiModel(ctx, g("model"));
  } catch (e) {
    redirect(errUrl(e, "تعذر حفظ إعدادات الذكاء الاصطناعي"));
  }
  revalidatePath("/admin/settings");
  redirect("/admin/settings?saved=1#ai");
}

async function removeAiAction() {
  "use server";
  const ctx = await requireCtx("ai.keys");
  await removeStoreAiSetting(ctx);
  revalidatePath("/admin/settings");
  redirect("/admin/settings?saved=1#ai");
}

async function saveShippingAction(form: FormData) {
  "use server";
  const ctx = await requireCtx("settings.store");
  const g = (k: string) => String(form.get(k) ?? "").trim();
  try {
    await saveShippingConnection(ctx, {
      provider: g("provider") === "torod" ? "torod" : "sandbox",
      mode: g("provider") === "torod" ? "live" : "test",
      clientId: g("clientId") || undefined,
      clientSecret: g("clientSecret") || undefined,
      webhookSecret: g("webhookSecret") || undefined,
      pickup: { name: g("pickupName"), phone: g("pickupPhone"), city: g("pickupCity"), district: g("pickupDistrict") || undefined, details: g("pickupDetails") || undefined },
    });
  } catch (e) {
    redirect(`/admin/settings?error=${encodeURIComponent(e instanceof AppError ? e.userMessage : "تعذر حفظ إعدادات الشحن")}`);
  }
  revalidatePath("/admin/settings");
  redirect("/admin/settings?saved=1");
}

export const dynamic = "force-dynamic";

async function saveCodAction(form: FormData) {
  "use server";
  const ctx = await requireCtx("settings.store");
  const sar = (k: string) => Math.round(Number(String(form.get(k) ?? "0").replace(",", ".")) * 100);
  try {
    await saveCodSettings(ctx, { enabled: form.get("enabled") === "on", feeHalalas: sar("fee"), maxHalalas: sar("max") });
  } catch (e) {
    redirect(`/admin/settings?error=${encodeURIComponent(e instanceof AppError ? e.userMessage : "تحقق من المبالغ: الرسوم حتى 100 ر.س والحد الأعلى بين 10 و50,000 ر.س")}#cod`);
  }
  revalidatePath("/admin/settings");
  redirect("/admin/settings?saved=1#cod");
}

async function saveAction(form: FormData) {
  "use server";
  const ctx = await requireCtx("payments.keys");
  const g = (k: string) => String(form.get(k) ?? "").trim();
  try {
    await saveConnection(ctx, {
      provider: "moyasar",
      mode: g("mode") === "live" ? "live" : "test",
      publishableKey: g("publishableKey"),
      secretKey: g("secretKey"),
      webhookSecret: g("webhookSecret"),
      providerAccountId: g("accountName"),
    });
  } catch (e) {
    redirect(`/admin/settings?error=${encodeURIComponent(e instanceof AppError ? e.userMessage : "تعذر الحفظ")}`);
  }
  revalidatePath("/admin/settings");
  redirect("/admin/settings?saved=1");
}

const SECTIONS = [
  { id: "payments", label: "الدفع" },
  { id: "cod", label: "الدفع عند الاستلام" },
  { id: "shipping", label: "الشحن" },
  { id: "integrations", label: "الرسائل والخرائط" },
  { id: "ai", label: "الذكاء الاصطناعي" },
];

export default async function Settings({ searchParams }: { searchParams: Promise<{ error?: string; saved?: string; k?: string }> }) {
  const ctx = await requireCtx("payments.keys");
  const { error: rawError, saved: rawSaved, k } = await searchParams;
  // Integration cards show their own messages.
  const error = k ? undefined : rawError;
  const saved = k ? undefined : rawSaved;
  const s = await dashboardSummary(ctx);
  const shippingConnected = await hasShippingConnection(ctx.storeId);
  const ai = await getStoreAiSetting(ctx.storeId);
  const aiUsage = await usageThisMonth(ctx.storeId);
  const cod = await getCodSettings(ctx.storeId);
  return (
    <div className="grid gap-5">
      <header className="grid gap-3">
        <h1 className="page-title">الإعدادات</h1>
        <nav aria-label="أقسام الإعدادات" className="flex flex-wrap gap-2">
          <a href="/admin/settings/store" className="btn-secondary min-h-9 py-1 text-sm">بيانات المتجر والسياسات</a>
          {SECTIONS.map((x) => <a key={x.id} href={`#${x.id}`} className="btn-secondary min-h-9 py-1 text-sm">{x.label}</a>)}
        </nav>
      </header>
      <h2 id="payments" className="section-title scroll-mt-28">حساب الدفع (ميسر)</h2>
      <p className="text-sm text-stone-600">
        الحالة الحالية: {s.paymentMode === "live" ? "وضع التشغيل" : s.paymentMode === "test" ? "وضع الاختبار" : "غير مربوط"}. المفاتيح تُشفَّر ولا تُعرض بعد الحفظ.
      </p>
      <p className="text-sm">رابط الـ Webhook لإضافته في لوحة ميسر: <code dir="ltr" className="break-all">{`${env().PLATFORM_URL}/api/webhooks/moyasar/${ctx.storeId}`}</code></p>
      {error && <p role="alert" className="alert-error">{error}</p>}
      {saved && <p className="alert-ok">تم الحفظ.</p>}
      <form action={saveAction} className="card grid gap-3 sm:grid-cols-2">
        <label className="block"><span className="label">البيئة</span><select name="mode" className="input"><option value="test">اختبار</option><option value="live">تشغيل</option></select></label>
        <label className="block"><span className="label">اسم الحساب لدى ميسر (account_name)</span><input name="accountName" className="input" required dir="ltr" /></label>
        <label className="block"><span className="label">المفتاح العام</span><input name="publishableKey" className="input" required dir="ltr" placeholder="pk_test_…" /></label>
        <label className="block"><span className="label">المفتاح السري</span><input name="secretKey" type="password" className="input" required dir="ltr" placeholder="sk_test_…" /></label>
        <label className="block sm:col-span-2"><span className="label">سر الـ Webhook</span><input name="webhookSecret" type="password" className="input" required dir="ltr" /></label>
        <button className="btn sm:col-span-2">حفظ</button>
      </form>

      <h2 id="cod" className="section-title mt-4 scroll-mt-28">الدفع عند الاستلام</h2>
      <p className="text-sm text-stone-600">
        {cod.enabled ? `مفعّل للطلبات حتى ${formatSar(cod.maxHalalas)}.` : "غير مفعّل."} يظهر للطلبات المادية فقط، ويتحقق العميل من جواله برمز قبل التأكيد. يُخصم المخزون فور التأكيد ويعود عند الإلغاء.
      </p>
      <form action={saveCodAction} className="card grid gap-3 sm:grid-cols-2">
        <label className="flex items-center gap-2 sm:col-span-2"><input type="checkbox" name="enabled" defaultChecked={cod.enabled} /> تفعيل الدفع عند الاستلام</label>
        <label className="block"><span className="label">رسوم إضافية (ر.س)</span><input name="fee" className="input num" inputMode="decimal" defaultValue={cod.feeHalalas / 100} dir="ltr" /></label>
        <label className="block"><span className="label">أعلى قيمة للطلب (ر.س)</span><input name="max" className="input num" inputMode="decimal" defaultValue={cod.maxHalalas / 100} dir="ltr" /></label>
        <button className="btn sm:col-span-2">حفظ</button>
      </form>

      <h2 id="shipping" className="section-title mt-4 scroll-mt-28">الشحن</h2>
      <p className="text-sm text-stone-600">
        {shippingConnected ? "مزود الشحن مربوط." : "لا يوجد مزود شحن مربوط: الطلبات تُشحن يدويًا وتُسجّل أرقام التتبع من صفحة الطلب."} رابط تحديثات التتبع:{" "}
        <code dir="ltr" className="break-all">{`${env().PLATFORM_URL}/api/webhooks/shipping/torod/${ctx.storeId}`}</code>
      </p>
      <form action={saveShippingAction} className="card grid gap-3 sm:grid-cols-2">
        <label className="block sm:col-span-2"><span className="label">المزود</span>
          <select name="provider" className="input"><option value="sandbox">محاكاة (للتجربة)</option><option value="torod">طرود (بعد استلام بيانات الربط)</option></select>
        </label>
        <label className="block"><span className="label">Client ID</span><input name="clientId" className="input" dir="ltr" /></label>
        <label className="block"><span className="label">Client Secret</span><input name="clientSecret" type="password" className="input" dir="ltr" /></label>
        <label className="block sm:col-span-2"><span className="label">سر الـ Webhook</span><input name="webhookSecret" type="password" className="input" dir="ltr" /></label>
        <label className="block"><span className="label">اسم المستودع أو المرسل</span><input name="pickupName" className="input" required /></label>
        <label className="block"><span className="label">جوال الاستلام</span><input name="pickupPhone" className="input" required dir="ltr" /></label>
        <label className="block"><span className="label">مدينة الاستلام</span><input name="pickupCity" className="input" required /></label>
        <label className="block"><span className="label">الحي</span><input name="pickupDistrict" className="input" /></label>
        <label className="block sm:col-span-2"><span className="label">تفاصيل العنوان</span><input name="pickupDetails" className="input" /></label>
        <button className="btn sm:col-span-2">حفظ إعدادات الشحن</button>
      </form>

      <div className="mt-4">
        <IntegrationsSection storeId={ctx.storeId} error={k ? rawError : undefined} saved={k ? rawSaved : undefined} kind={k} />
      </div>

      <h2 id="ai" className="section-title mt-4 scroll-mt-28">الذكاء الاصطناعي (كتابة صفحات المنتجات)</h2>
      <p className="text-sm text-stone-600">
        {ai
          ? `مربوط بحسابك لدى ${PROVIDER_LABELS[ai.provider] ?? ai.provider}، المفتاح المنتهي بـ ${ai.keyHint}. الاستهلاك يُحتسب على حسابك لدى المزود.`
          : `تستخدم الآن رصيد المنصة: ${aiUsage.calls} من ${aiUsage.limit} مسودة هذا الشهر. أضف مفتاحك لتستخدم حسابك بلا حد.`}{" "}
        المفتاح يُشفَّر ولا يُعرض بعد الحفظ، ونتحقق منه لدى المزود قبل حفظه.
      </p>
      <form action={saveAiAction} className="card grid gap-3 sm:grid-cols-2">
        <label className="block"><span className="label">المزود</span>
          <select name="provider" className="input" defaultValue={ai?.provider ?? "anthropic"}>
            {Object.keys(providers).map((p) => <option key={p} value={p}>{PROVIDER_LABELS[p] ?? p}</option>)}
          </select>
        </label>
        <label className="block"><span className="label">النموذج</span>
          <select name="model" className="input" defaultValue={ai?.model ?? "claude-opus-5-5"}>
            {Object.entries(providers).map(([id, p]) => (
              <optgroup key={id} label={PROVIDER_LABELS[id] ?? id}>
                {(p.models ?? []).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
        <label className="block sm:col-span-2"><span className="label">مفتاح API {ai && "(اتركه فارغًا لتغيير النموذج فقط)"}</span>
          <input name="apiKey" type="password" className="input" dir="ltr" autoComplete="off" placeholder={ai ? `••••${ai.keyHint}` : "sk-ant-… أو AIza…"} required={!ai} />
        </label>
        <p className="hint sm:col-span-2">اختر نموذجًا من نفس المزود. مفتاح Anthropic من console.anthropic.com، ومفتاح Gemini من aistudio.google.com.</p>
        <button className="btn sm:col-span-2">حفظ إعدادات الذكاء الاصطناعي</button>
      </form>
      {ai && (
        <form action={removeAiAction}>
          <button className="btn-secondary">حذف المفتاح والعودة لرصيد المنصة</button>
        </form>
      )}
    </div>
  );
}
