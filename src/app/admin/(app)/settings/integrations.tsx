import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireCtx } from "../../_lib/session";
import { AppError } from "@/lib/errors";
import { env } from "@/lib/env";
import { INTEGRATION_LABELS, listIntegrations, removeIntegration, saveIntegration, type IntegrationKind, type IntegrationStatus } from "@/modules/integrations";

const back = (kind: string, q: string) => `/admin/settings?${q}#int-${kind}`;
const errMsg = (e: unknown) =>
  e instanceof AppError ? e.userMessage : e && typeof e === "object" && "issues" in e ? ((e as { issues: { message: string }[] }).issues[0]?.message ?? "تحقق من الحقول") : "تعذر الحفظ";

async function saveAction(kind: IntegrationKind, form: FormData) {
  "use server";
  const ctx = await requireCtx("integrations.manage");
  const g = (k: string) => String(form.get(k) ?? "").trim();
  try {
    if (kind === "whatsapp") {
      await saveIntegration(ctx, "whatsapp", { phoneNumberId: g("phoneNumberId"), token: g("token"), appSecret: g("appSecret"), template: g("template") || undefined, lang: g("lang") || undefined });
    } else if (kind === "taqnyat") {
      await saveIntegration(ctx, "taqnyat", { token: g("token"), sender: g("sender") });
    } else {
      await saveIntegration(ctx, "google_maps", { apiKey: g("apiKey") });
    }
  } catch (e) {
    redirect(back(kind, `error=${encodeURIComponent(errMsg(e))}&k=${kind}`));
  }
  revalidatePath("/admin/settings");
  redirect(back(kind, `saved=1&k=${kind}`));
}

async function removeAction(kind: IntegrationKind) {
  "use server";
  const ctx = await requireCtx("integrations.manage");
  await removeIntegration(ctx, kind);
  revalidatePath("/admin/settings");
  redirect(back(kind, `saved=1&k=${kind}`));
}

function Status({ s }: { s: IntegrationStatus }) {
  if (s.source === "store")
    return <span className="badge bg-teal-50 text-teal-800">مربوط بحسابك · ••••{s.keyHint}</span>;
  if (s.source === "platform") return <span className="badge">يستخدم حساب المنصة</span>;
  return <span className="badge bg-amber-50 text-amber-800">غير مربوط</span>;
}

function Secret({ name, label, saved, placeholder, required }: { name: string; label: string; saved?: string; placeholder?: string; required?: boolean }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      <input name={name} type="password" className="input" dir="ltr" autoComplete="off" placeholder={saved != null ? `محفوظ${saved ? ` ••••${saved}` : ""}، اتركه فارغًا للإبقاء عليه` : placeholder} required={required && saved == null} />
    </label>
  );
}

/** Dashboard section: the store's own WhatsApp, SMS and Maps keys. */
export async function IntegrationsSection({ storeId, error, saved, kind }: { storeId: string; error?: string; saved?: string; kind?: string }) {
  const list = await listIntegrations(storeId);
  const by = Object.fromEntries(list.map((s) => [s.kind, s])) as Record<IntegrationKind, IntegrationStatus>;
  const wa = by.whatsapp;
  const webhookUrl = `${env().PLATFORM_URL}/api/webhooks/whatsapp/${storeId}`;
  const note = (k: IntegrationKind) =>
    kind === k && (error ? <p role="alert" className="alert-error">{error}</p> : saved ? <p role="status" className="alert-ok">تم الحفظ.</p> : null);
  const header = (k: IntegrationKind, desc: string) => (
    <header className="grid gap-1">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-bold">{INTEGRATION_LABELS[k]}</h3>
        <Status s={by[k]} />
      </div>
      <p className="text-sm text-stone-600">{desc}</p>
    </header>
  );
  const remove = (k: IntegrationKind) =>
    by[k].source === "store" && (
      <form action={removeAction.bind(null, k)}>
        <button className="btn-ghost text-sm text-red-700 hover:bg-red-50">حذف المفاتيح</button>
      </form>
    );

  return (
    <section aria-labelledby="integrations" className="grid gap-4">
      <div className="grid gap-1">
        <h2 id="integrations" className="section-title">الربط: الرسائل والخرائط</h2>
        <p className="text-sm text-stone-600">مفاتيح حساباتك أنت. تُشفَّر ولا تُعرض بعد الحفظ، ونتحقق منها لدى المزود قبل حفظها.</p>
      </div>

      <div id="int-whatsapp" className="card grid gap-4 scroll-mt-28">
        {header("whatsapp", "يرسل رمز الدخول لعملائك من رقم متجرك على واتساب. يحتاج قالب مصادقة معتمدًا باسم القالب أدناه.")}
        {note("whatsapp")}
        <form action={saveAction.bind(null, "whatsapp")} className="grid gap-3 sm:grid-cols-2">
          <label className="block"><span className="label">معرّف رقم الهاتف (Phone number ID)</span>
            <input name="phoneNumberId" className="input" dir="ltr" inputMode="numeric" required defaultValue={wa.config.phoneNumberId} />
          </label>
          <Secret name="token" label="رمز الوصول الدائم (System user token)" saved={wa.source === "store" ? wa.keyHint : undefined} placeholder="EAAG…" required />
          <label className="block"><span className="label">اسم قالب المصادقة</span>
            <input name="template" className="input" dir="ltr" defaultValue={wa.config.template ?? "verification_code"} />
          </label>
          <label className="block"><span className="label">لغة القالب</span>
            <input name="lang" className="input" dir="ltr" defaultValue={wa.config.lang ?? "ar"} />
          </label>
          <div className="sm:col-span-2">
            <Secret name="appSecret" label="App secret (لتأكيد وصول الرسالة وإلغاء الـ SMS الاحتياطية)" saved={wa.hasAppSecret ? "" : undefined} />
            <span className="hint">اختياري. بدونه تُرسل رسالة SMS احتياطية بعد 20 ثانية حتى لو وصلت رسالة واتساب.</span>
          </div>
          <button className="btn sm:col-span-2 sm:justify-self-start">حفظ ربط واتساب</button>
        </form>
        {wa.source === "store" && (
          <div className="grid gap-1 rounded-xl bg-stone-50 p-3 text-sm">
            <p className="font-medium">في إعدادات Webhooks لتطبيقك في Meta:</p>
            <p>Callback URL: <code dir="ltr" className="break-all">{webhookUrl}</code></p>
            <p>Verify token: <code dir="ltr" className="break-all">{wa.config.verifyToken}</code></p>
            <p className="text-stone-500">واشترك في حقل messages.</p>
          </div>
        )}
        {remove("whatsapp")}
      </div>

      <div id="int-taqnyat" className="card grid gap-4 scroll-mt-28">
        {header("taqnyat", "رسالة نصية احتياطية إذا لم تصل رسالة واتساب، باسم المرسل المسجل لمتجرك لدى تقنيات.")}
        {note("taqnyat")}
        <form action={saveAction.bind(null, "taqnyat")} className="grid gap-3 sm:grid-cols-2">
          <label className="block"><span className="label">اسم المرسل</span>
            <input name="sender" className="input" dir="ltr" maxLength={11} required defaultValue={by.taqnyat.config.sender} />
          </label>
          <Secret name="token" label="مفتاح API (Bearer token)" saved={by.taqnyat.source === "store" ? by.taqnyat.keyHint : undefined} required />
          <button className="btn sm:col-span-2 sm:justify-self-start">حفظ ربط تقنيات</button>
        </form>
        {remove("taqnyat")}
      </div>

      <div id="int-google_maps" className="card grid gap-4 scroll-mt-28">
        {header("google_maps", "يملأ العنوان من الموقع على الخريطة ويقرأ العنوان الوطني المختصر، ويُظهر زر «ابحث» عن العنوان المختصر في صفحة الدفع.")}
        {note("google_maps")}
        <form action={saveAction.bind(null, "google_maps")} className="grid gap-3">
          <Secret name="apiKey" label="مفتاح Google Maps (مع تفعيل Geocoding API)" saved={by.google_maps.source === "store" ? by.google_maps.keyHint : undefined} placeholder="AIza…" required />
          <button className="btn sm:justify-self-start">حفظ مفتاح الخرائط</button>
        </form>
        {remove("google_maps")}
      </div>
    </section>
  );
}
