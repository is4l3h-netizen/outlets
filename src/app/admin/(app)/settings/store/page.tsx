import Link from "next/link";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requireCtx } from "../../../_lib/session";
import { AppError } from "@/lib/errors";
import { getStoreLegal, missingLegal, POLICY_KINDS, POLICY_TITLES, policyText, saveStoreLegal, saveStorePolicies } from "@/modules/legal";
import { getStore } from "@/modules/tenancy";
import { storeBaseUrl } from "@/modules/fulfillment";

export const dynamic = "force-dynamic";
export const metadata = { title: "بيانات المتجر والسياسات" };

const msg = (e: unknown, fallback: string) =>
  e instanceof AppError ? e.userMessage : e instanceof ZodError ? (e.issues[0]?.message ?? fallback) : fallback;

async function saveLegalAction(form: FormData) {
  "use server";
  const ctx = await requireCtx("settings.store");
  const g = (k: string) => String(form.get(k) ?? "");
  try {
    await saveStoreLegal(ctx, {
      legalName: g("legalName"),
      crKind: g("crKind") === "freelance" ? "freelance" : "cr",
      crNumber: g("crNumber"),
      vatNumber: g("vatNumber"),
      businessCenterUrl: g("businessCenterUrl"),
      address: g("address"),
      phone: g("phone"),
      email: g("email"),
    });
  } catch (e) {
    redirect(`/admin/settings/store?error=${encodeURIComponent(msg(e, "تعذر حفظ بيانات المتجر"))}#legal`);
  }
  revalidatePath("/admin/settings/store");
  redirect("/admin/settings/store?saved=legal#legal");
}

async function savePoliciesAction(form: FormData) {
  "use server";
  const ctx = await requireCtx("settings.store");
  const store = await getStore(ctx.storeId);
  const { legal } = await getStoreLegal(ctx.storeId);
  // A text left exactly as the default is not stored, so it keeps following store details.
  const entries = POLICY_KINDS.map((k) => {
    const v = String(form.get(k) ?? "").trim();
    const def = policyText(k, { storeName: store!.name.ar, legal, policies: {} }).text.trim();
    return [k, v === def ? "" : v];
  });
  try {
    await saveStorePolicies(ctx, Object.fromEntries(entries));
  } catch (e) {
    redirect(`/admin/settings/store?error=${encodeURIComponent(msg(e, "تعذر حفظ السياسات"))}#policies`);
  }
  revalidatePath("/admin/settings/store");
  redirect("/admin/settings/store?saved=policies#policies");
}

export default async function StoreLegalSettings({ searchParams }: { searchParams: Promise<{ error?: string; saved?: string }> }) {
  const ctx = await requireCtx("settings.store");
  const { error, saved } = await searchParams;
  const store = (await getStore(ctx.storeId))!;
  const { legal, policies, vatNumber } = await getStoreLegal(ctx.storeId);
  const missing = missingLegal(legal);
  const base = storeBaseUrl(store.slug);
  return (
    <div className="grid gap-5">
      <header className="grid gap-2">
        <Link href="/admin/settings" className="text-sm text-stone-600">→ الإعدادات</Link>
        <h1 className="page-title">بيانات المتجر والسياسات</h1>
        <p className="text-sm text-stone-600">
          نظام التجارة الإلكترونية يلزم المتجر بإظهار اسمه النظامي وسجله وعنوانه ووسيلة تواصل، وتظهر هذه البيانات أسفل كل صفحة في المتجر.
        </p>
      </header>
      {error && <p role="alert" className="alert-error">{error}</p>}
      {missing.length > 0 && <p className="alert-warn">ينقص قبل البيع: {missing.join("، ")}.</p>}

      <h2 id="legal" className="section-title scroll-mt-28">بيانات المتجر النظامية</h2>
      {saved === "legal" && <p className="alert-ok">تم الحفظ.</p>}
      <form action={saveLegalAction} className="card grid gap-3 sm:grid-cols-2">
        <label className="block sm:col-span-2"><span className="label">الاسم النظامي (كما في السجل)</span><input name="legalName" className="input" defaultValue={legal.legalName ?? ""} placeholder={store.name.ar} /></label>
        <label className="block"><span className="label">نوع الوثيقة</span>
          <select name="crKind" className="input" defaultValue={legal.crKind ?? "cr"}>
            <option value="cr">سجل تجاري</option>
            <option value="freelance">وثيقة العمل الحر</option>
          </select>
        </label>
        <label className="block"><span className="label">رقم السجل أو الوثيقة</span><input name="crNumber" className="input num" inputMode="numeric" dir="ltr" defaultValue={legal.crNumber ?? ""} /></label>
        <label className="block"><span className="label">الرقم الضريبي (اختياري)</span><input name="vatNumber" className="input num" inputMode="numeric" dir="ltr" maxLength={15} defaultValue={vatNumber ?? ""} placeholder="3xxxxxxxxxxxxx3" /></label>
        <label className="block"><span className="label">رابط التوثيق في المركز السعودي للأعمال (اختياري)</span><input name="businessCenterUrl" className="input" dir="ltr" defaultValue={legal.businessCenterUrl ?? ""} placeholder="https://" /></label>
        <label className="block sm:col-span-2"><span className="label">العنوان</span><input name="address" className="input" defaultValue={legal.address ?? ""} placeholder="المدينة، الحي، الشارع" /></label>
        <label className="block"><span className="label">جوال التواصل</span><input name="phone" className="input num" inputMode="tel" dir="ltr" defaultValue={legal.phone ?? ""} placeholder="+9665…" /></label>
        <label className="block"><span className="label">بريد التواصل</span><input name="email" type="email" className="input" dir="ltr" defaultValue={legal.email ?? ""} /></label>
        <button className="btn sm:col-span-2">حفظ البيانات</button>
      </form>

      <h2 id="policies" className="section-title mt-4 scroll-mt-28">السياسات</h2>
      <p className="text-sm text-stone-600">
        كل سياسة لها نص افتراضي مبني على نظام التجارة الإلكترونية ونظام حماية البيانات الشخصية، ويُكمَّل ببيانات التواصل أعلاه. راجعه وعدّله بما يناسب متجرك. تظهر الروابط أسفل كل صفحة في المتجر.
      </p>
      {saved === "policies" && <p className="alert-ok">تم الحفظ.</p>}
      <form action={savePoliciesAction} className="card grid gap-4">
        {POLICY_KINDS.map((k) => {
          const { text, isDefault } = policyText(k, { storeName: store.name.ar, legal, policies });
          return (
            <label key={k} className="block">
              <span className="label flex flex-wrap items-center gap-2">
                {POLICY_TITLES[k]}
                {isDefault && <span className="badge">النص الافتراضي</span>}
                <a href={`${base}/policies/${k}`} target="_blank" rel="noopener" className="text-xs text-teal-800 underline">معاينة</a>
              </span>
              <textarea name={k} className="input min-h-48 leading-7" defaultValue={text} />
            </label>
          );
        })}
        <p className="text-xs text-stone-500">لإرجاع سياسة إلى النص الافتراضي امسح حقلها واحفظ.</p>
        <button className="btn">حفظ السياسات</button>
      </form>
    </div>
  );
}
