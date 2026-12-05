import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireCtx } from "../../../../_lib/session";
import { AppError } from "@/lib/errors";
import { listProducts } from "@/modules/catalog";
import { storeBaseUrl } from "@/modules/fulfillment";
import { getStore } from "@/modules/tenancy";
import { getSuggestion, LIMITS, productSeoReport, saveProductSeo, suggestProductSeo, type ProductSeoSuggestion } from "@/modules/seo";
import { FaqEditor, LengthHint, parseFaq, ScoreBadge, SerpPreview } from "../../_parts";

export const dynamic = "force-dynamic";

const msg = (e: unknown, fallback: string) => (e instanceof AppError ? e.userMessage : e && typeof e === "object" && "issues" in e ? "تحقق من الحقول" : fallback);

async function saveAction(id: string, form: FormData) {
  "use server";
  const ctx = await requireCtx("seo.manage");
  const g = (k: string) => String(form.get(k) ?? "").trim();
  try {
    await saveProductSeo(ctx, id, { title: g("title"), description: g("description"), keywords: g("keywords"), faq: parseFaq(form) });
  } catch (e) {
    redirect(`/admin/seo/p/${id}?error=${encodeURIComponent(msg(e, "تعذر الحفظ"))}`);
  }
  revalidatePath(`/admin/seo/p/${id}`);
  redirect(`/admin/seo/p/${id}?saved=1`);
}

async function suggestAction(id: string) {
  "use server";
  const ctx = await requireCtx("seo.manage");
  let sid: string;
  try {
    sid = (await suggestProductSeo(ctx, id)).id;
  } catch (e) {
    redirect(`/admin/seo/p/${id}?error=${encodeURIComponent(msg(e, "تعذر توليد الاقتراح"))}`);
  }
  redirect(`/admin/seo/p/${id}?s=${sid!}`);
}

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; saved?: string; s?: string }> };

export default async function ProductSeoPage({ params, searchParams }: Props) {
  const ctx = await requireCtx("seo.manage");
  const { id } = await params;
  const { error, saved, s } = await searchParams;
  const p = (await listProducts(ctx.storeId)).find((x) => x.id === id);
  if (!p) notFound();
  const store = await getStore(ctx.storeId);
  const sug = s ? await getSuggestion<ProductSeoSuggestion>(ctx.storeId, s, "product_seo") : null;
  const v = sug ? { ...p.seo, ...sug.output } : p.seo;
  const report = productSeoReport({ ...p, seo: v });
  const url = `${storeBaseUrl(store!.slug)}/p/${p.slug}`;

  return (
    <div className="grid gap-6">
      <nav className="text-sm text-stone-600"><Link href="/admin/seo" className="underline">الظهور في البحث</Link> / {p.title.ar}</nav>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">{p.title.ar}</h1>
        <ScoreBadge score={report.score} />
      </header>
      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-800">{error}</p>}
      {saved && <p role="status" className="rounded-xl bg-teal-50 p-3 text-teal-900">تم الحفظ.</p>}

      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="grid content-start gap-4">
          <form action={suggestAction.bind(null, p.id)} className="card flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-stone-600">نقترح العنوان والوصف والكلمات المفتاحية وأسئلة شائعة من بيانات المنتج نفسها، ثم تراجعها.</p>
            <button className="btn-secondary">اقترح بالذكاء الاصطناعي</button>
          </form>
          {sug && <p role="status" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">عبّأنا الحقول باقتراح ({sug.model}). راجعها ثم احفظ.</p>}
          <SerpPreview title={v.title || `${p.title.ar} | ${store!.name.ar}`} description={v.description || ""} url={url} />
          <form action={saveAction.bind(null, p.id)} key={sug?.id ?? "saved"} className="card grid gap-4">
            <label className="block"><span className="label">عنوان البحث</span>
              <input name="title" className="input" maxLength={120} defaultValue={v.title} placeholder={p.title.ar} />
              <LengthHint value={v.title ?? ""} min={LIMITS.titleMin} max={LIMITS.titleMax} />
            </label>
            <label className="block"><span className="label">وصف البحث</span>
              <textarea name="description" className="input" rows={2} maxLength={300} defaultValue={v.description} />
              <LengthHint value={v.description ?? ""} min={LIMITS.descMin} max={LIMITS.descMax} />
            </label>
            <label className="block"><span className="label">الكلمات المفتاحية (مفصولة بفاصلة، الأولى هي الأهم)</span>
              <input name="keywords" className="input" maxLength={300} defaultValue={v.keywords} />
            </label>
            <FaqEditor faq={v.faq ?? []} />
            <button className="btn">حفظ</button>
          </form>
        </div>
        <aside className="card grid content-start gap-2" aria-labelledby="checklist">
          <h2 id="checklist" className="font-semibold">قائمة التحقق</h2>
          <ul className="grid gap-2 text-sm">
            {report.checks.map((c) => (
              <li key={c.id} className="flex gap-2">
                <span aria-hidden className={c.ok ? "text-teal-700" : "text-amber-600"}>{c.ok ? "✓" : "!"}</span>
                <span>
                  <span className="sr-only">{c.ok ? "مكتمل: " : "ينقص: "}</span>
                  {c.label}
                  {c.hint && <span className="block text-xs text-stone-500">{c.hint}</span>}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-stone-500">الوصف والصور تُعدّل من صفحة المنتجات.</p>
        </aside>
      </div>
    </div>
  );
}
