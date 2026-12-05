import Link from "next/link";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireCtx } from "../../_lib/session";
import { AppError } from "@/lib/errors";
import { listProducts } from "@/modules/catalog";
import { storeBaseUrl } from "@/modules/fulfillment";
import { getStore } from "@/modules/tenancy";
import { getStoreSeo, getSuggestion, LIMITS, productSeoReport, saveStoreSeo, suggestStoreSeo, type StoreSeoSuggestion } from "@/modules/seo";
import { FaqEditor, LengthHint, parseFaq, ScoreBadge, SerpPreview } from "./_parts";

export const dynamic = "force-dynamic";

const msg = (e: unknown, fallback: string) =>
  e instanceof AppError ? e.userMessage : e && typeof e === "object" && "issues" in e ? "تحقق من الحقول: الأسئلة والأجوبة ورموز التحقق" : fallback;

async function saveAction(form: FormData) {
  "use server";
  const ctx = await requireCtx("seo.manage");
  const g = (k: string) => String(form.get(k) ?? "").trim();
  try {
    await saveStoreSeo(ctx, {
      title: g("title"),
      description: g("description"),
      about: g("about"),
      googleVerification: g("googleVerification"),
      bingVerification: g("bingVerification"),
      allowAiCrawlers: form.get("allowAiCrawlers") === "on",
      faq: parseFaq(form),
    });
  } catch (e) {
    redirect(`/admin/seo?error=${encodeURIComponent(msg(e, "تعذر الحفظ"))}`);
  }
  revalidatePath("/admin/seo");
  redirect("/admin/seo?saved=1");
}

async function suggestAction(form: FormData) {
  "use server";
  const ctx = await requireCtx("seo.manage");
  let id: string;
  try {
    id = (await suggestStoreSeo(ctx, { notes: String(form.get("notes") ?? "") })).id;
  } catch (e) {
    redirect(`/admin/seo?error=${encodeURIComponent(msg(e, "تعذر توليد الاقتراح"))}`);
  }
  redirect(`/admin/seo?s=${id!}#store-seo`);
}

export default async function SeoPage({ searchParams }: { searchParams: Promise<{ error?: string; saved?: string; s?: string }> }) {
  const ctx = await requireCtx("seo.manage");
  const { error, saved, s } = await searchParams;
  const [store, seo, products] = await Promise.all([getStore(ctx.storeId), getStoreSeo(ctx.storeId), listProducts(ctx.storeId)]);
  const sug = s ? await getSuggestion<StoreSeoSuggestion>(ctx.storeId, s, "store_seo") : null;
  const v = sug ? { ...seo, ...sug.output } : seo;
  const base = storeBaseUrl(store!.slug);
  const rows = products.map((p) => ({ p, r: productSeoReport(p) })).sort((a, b) => a.r.score - b.r.score);
  const avg = rows.length ? Math.round(rows.reduce((n, x) => n + x.r.score, 0) / rows.length) : 0;

  return (
    <div className="grid gap-8">
      <header className="grid gap-1">
        <h1 className="text-2xl font-bold">الظهور في البحث ومحركات الإجابة</h1>
        <p className="text-stone-600">إعدادات SEO وAEO للمتجر ولكل منتج. نولّد البيانات المنظمة وخريطة الموقع وملف robots.txt وllms.txt تلقائيًا.</p>
      </header>
      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-800">{error}</p>}
      {saved && <p role="status" className="rounded-xl bg-teal-50 p-3 text-teal-900">تم الحفظ.</p>}

      <section aria-labelledby="products-seo" className="grid gap-3">
        <div className="flex items-center justify-between">
          <h2 id="products-seo" className="text-xl font-bold">تقرير المنتجات</h2>
          {rows.length > 0 && <p className="text-sm text-stone-600">المتوسط <ScoreBadge score={avg} /></p>}
        </div>
        {rows.length === 0 ? (
          <p className="card text-stone-600">لا توجد منتجات بعد.</p>
        ) : (
          <div className="card overflow-x-auto p-0">
            <table className="w-full text-sm">
              <thead className="bg-stone-50 text-right text-stone-600">
                <tr><th className="p-3">المنتج</th><th className="p-3">النتيجة</th><th className="p-3">ما ينقص</th><th className="p-3"></th></tr>
              </thead>
              <tbody>
                {rows.map(({ p, r }) => (
                  <tr key={p.id} className="border-t border-stone-100 align-top">
                    <td className="p-3 font-medium">{p.title.ar}</td>
                    <td className="p-3"><ScoreBadge score={r.score} /></td>
                    <td className="p-3 text-stone-600">{r.checks.filter((c) => !c.ok).map((c) => c.label).join("، ") || "مكتمل"}</td>
                    <td className="p-3"><Link className="btn-secondary whitespace-nowrap py-1 text-xs" href={`/admin/seo/p/${p.id}`}>تحسين</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section id="store-seo" aria-labelledby="store-seo-h" className="grid gap-3">
        <h2 id="store-seo-h" className="text-xl font-bold">الصفحة الرئيسية والمتجر</h2>
        <form action={suggestAction} className="card grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
          <label className="block"><span className="label">ملاحظات للذكاء الاصطناعي (اختياري): ماذا تبيع ولمن، سياسة الاستبدال، مدة التوصيل</span>
            <input name="notes" className="input" placeholder="عبايات يومية للعمل والجامعة، استبدال خلال 7 أيام، توصيل 2 إلى 5 أيام" />
          </label>
          <button className="btn-secondary">اقترح بالذكاء الاصطناعي</button>
        </form>
        {sug && <p role="status" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">عبّأنا الحقول باقتراح ({sug.model}). راجعها ثم احفظ.</p>}
        <SerpPreview title={v.title || store!.name.ar} description={v.description || ""} url={`${base}/`} />
        <form action={saveAction} key={sug?.id ?? "saved"} className="card grid gap-4">
          <label className="block"><span className="label">عنوان الصفحة الرئيسية</span>
            <input name="title" className="input" maxLength={120} defaultValue={v.title} placeholder={store!.name.ar} />
            <LengthHint value={v.title ?? ""} min={LIMITS.titleMin} max={LIMITS.titleMax} />
          </label>
          <label className="block"><span className="label">وصف الصفحة الرئيسية</span>
            <textarea name="description" className="input" rows={2} maxLength={300} defaultValue={v.description} />
            <LengthHint value={v.description ?? ""} min={LIMITS.descMin} max={LIMITS.descMax} />
          </label>
          <label className="block"><span className="label">عن المتجر (يظهر في الرئيسية ويُستخدم في البيانات المنظمة وllms.txt)</span>
            <textarea name="about" className="input" rows={3} maxLength={1500} defaultValue={v.about} />
          </label>
          <FaqEditor faq={v.faq ?? []} />
          <details className="rounded-xl border border-stone-200 p-3">
            <summary className="cursor-pointer font-semibold">إعدادات متقدمة</summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className="block"><span className="label">رمز تحقق Google Search Console</span><input name="googleVerification" className="input" dir="ltr" defaultValue={seo.googleVerification} /></label>
              <label className="block"><span className="label">رمز تحقق Bing Webmaster</span><input name="bingVerification" className="input" dir="ltr" defaultValue={seo.bingVerification} /></label>
              <label className="flex items-start gap-2 sm:col-span-2">
                <input type="checkbox" name="allowAiCrawlers" className="mt-1" defaultChecked={seo.allowAiCrawlers !== false} />
                <span>السماح لمحركات الإجابة بالذكاء الاصطناعي (ChatGPT وClaude وPerplexity وGemini) بقراءة المتجر والاستشهاد به</span>
              </label>
              <p className="text-xs text-stone-500 sm:col-span-2" dir="ltr">
                <a className="underline" href={`${base}/sitemap.xml`}>sitemap.xml</a> · <a className="underline" href={`${base}/robots.txt`}>robots.txt</a> · <a className="underline" href={`${base}/llms.txt`}>llms.txt</a>
              </p>
            </div>
          </details>
          <button className="btn">حفظ</button>
        </form>
      </section>
    </div>
  );
}
