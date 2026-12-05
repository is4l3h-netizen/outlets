import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireCtx } from "../../_lib/session";
import { saveConnection } from "@/modules/payments";
import { dashboardSummary } from "@/modules/backoffice";
import { AppError } from "@/lib/errors";
import { env } from "@/lib/env";
import { hasShippingConnection, saveShippingConnection } from "@/modules/shipping";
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

export default async function Settings({ searchParams }: { searchParams: Promise<{ error?: string; saved?: string }> }) {
  const ctx = await requireCtx("payments.keys");
  const { error, saved } = await searchParams;
  const s = await dashboardSummary(ctx);
  const shippingConnected = await hasShippingConnection(ctx.storeId);
  const ai = await getStoreAiSetting(ctx.storeId);
  const aiUsage = await usageThisMonth(ctx.storeId);
  return (
    <div className="grid gap-5">
      <h1 className="text-2xl font-bold">حساب الدفع (ميسر)</h1>
      <p className="text-sm text-stone-600">
        الحالة الحالية: {s.paymentMode === "live" ? "وضع التشغيل" : s.paymentMode === "test" ? "وضع الاختبار" : "غير مربوط"}. المفاتيح تُشفَّر ولا تُعرض بعد الحفظ.
      </p>
      <p className="text-sm">رابط الـ Webhook لإضافته في لوحة ميسر: <code dir="ltr" className="break-all">{`${env().PLATFORM_URL}/api/webhooks/moyasar/${ctx.storeId}`}</code></p>
      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-800">{error}</p>}
      {saved && <p className="rounded-xl bg-teal-50 p-3">تم الحفظ.</p>}
      <form action={saveAction} className="card grid gap-3 sm:grid-cols-2">
        <label className="block"><span className="label">البيئة</span><select name="mode" className="input"><option value="test">اختبار</option><option value="live">تشغيل</option></select></label>
        <label className="block"><span className="label">اسم الحساب لدى ميسر (account_name)</span><input name="accountName" className="input" required dir="ltr" /></label>
        <label className="block"><span className="label">المفتاح العام</span><input name="publishableKey" className="input" required dir="ltr" placeholder="pk_test_…" /></label>
        <label className="block"><span className="label">المفتاح السري</span><input name="secretKey" type="password" className="input" required dir="ltr" placeholder="sk_test_…" /></label>
        <label className="block sm:col-span-2"><span className="label">سر الـ Webhook</span><input name="webhookSecret" type="password" className="input" required dir="ltr" /></label>
        <button className="btn sm:col-span-2">حفظ</button>
      </form>

      <h2 className="mt-4 text-xl font-bold">الشحن</h2>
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

      <h2 id="ai" className="mt-4 text-xl font-bold">الذكاء الاصطناعي (كتابة صفحات المنتجات)</h2>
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
            {Object.values(providers).flatMap((p) => p.models ?? []).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
        </label>
        <label className="block sm:col-span-2"><span className="label">مفتاح API {ai && "(اتركه فارغًا لتغيير النموذج فقط)"}</span>
          <input name="apiKey" type="password" className="input" dir="ltr" autoComplete="off" placeholder={ai ? `••••${ai.keyHint}` : "sk-ant-…"} required={!ai} />
        </label>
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
