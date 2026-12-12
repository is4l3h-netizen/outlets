import Link from "next/link";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireCtx } from "../../../_lib/session";
import { addProductImage, attachDigitalFile, createProduct } from "@/modules/catalog";
import { AppError } from "@/lib/errors";
import { sarToHalalas } from "@/lib/money";
import { composeDescription, draftImage, draftProductCopy, getDraft, usageThisMonth } from "@/modules/ai";

export const dynamic = "force-dynamic";

const fail = (e: unknown) => redirect(`/admin/products/new?error=${encodeURIComponent(e instanceof AppError ? e.userMessage : e && typeof e === "object" && "issues" in e ? "تحقق من الحقول" : "حدث خطأ")}`);

async function createAction(form: FormData) {
  "use server";
  const ctx = await requireCtx("catalog.write");
  const type = form.get("type") === "digital" ? "digital" : "physical";
  const optionName = String(form.get("optionName") ?? "").trim();
  const values = String(form.get("optionValues") ?? "").split(/[,،]/).map((s) => s.trim()).filter(Boolean);
  const price = sarToHalalas(Number(form.get("price")));
  const stock = Number(form.get("stock") ?? 0);
  const slug = String(form.get("slug")).trim().toLowerCase();
  let created: string;
  const draftForSeo = form.get("draftId") ? await getDraft(ctx.storeId, String(form.get("draftId"))) : null;
  try {
    const p = await createProduct(ctx, {
      seo: draftForSeo ? { title: draftForSeo.draft.seoTitleAr, description: draftForSeo.draft.seoDescriptionAr } : {},
      type,
      slug,
      title: { ar: String(form.get("title")), en: String(form.get("titleEn") || "") || undefined },
      description: { ar: String(form.get("description") ?? "") },
      options: optionName && values.length ? [{ ar: optionName }] : [],
      variants: optionName && values.length
        ? values.map((v, i) => ({ sku: `${slug}-${i + 1}`, optionValues: [v], priceHalalas: price, stockOnHand: stock }))
        : [{ sku: `${slug}-1`, priceHalalas: price, stockOnHand: stock }],
    });
    const file = form.get("file");
    if (type === "digital" && file instanceof File && file.size > 0) {
      await attachDigitalFile(ctx, p.id, { filename: file.name, contentType: file.type || "application/octet-stream", data: Buffer.from(await file.arrayBuffer()) });
    }
    const image = form.get("image");
    const draft = form.get("draftId") ? await getDraft(ctx.storeId, String(form.get("draftId"))) : null;
    const alt = draft ? { ar: draft.draft.imageAltAr } : undefined;
    if (image instanceof File && image.size > 0) await addProductImage(ctx, p.id, Buffer.from(await image.arrayBuffer()), image.type, alt);
    else if (draft?.imageKey) await addProductImage(ctx, p.id, await draftImage(ctx.storeId, draft.imageKey), "image/jpeg", alt);
    created = p.id;
  } catch (e) {
    fail(e);
  }
  revalidatePath("/admin/products");
  redirect(`/admin/products/${created!}?created=1`);
}

async function draftAction(form: FormData) {
  "use server";
  const ctx = await requireCtx("catalog.write");
  const image = form.get("aiImage");
  let id: string;
  try {
    const r = await draftProductCopy(ctx, {
      image: image instanceof File && image.size > 0 ? { data: Buffer.from(await image.arrayBuffer()), contentType: image.type } : undefined,
      keywords: String(form.get("aiKeywords") ?? ""),
      brief: String(form.get("aiBrief") ?? ""),
      name: String(form.get("aiName") ?? ""),
      type: form.get("aiType") === "digital" ? "digital" : "physical",
    });
    id = r.id;
  } catch (e) {
    fail(e);
  }
  redirect(`/admin/products/new?draft=${id!}#new-product`);
}

export default async function NewProduct({ searchParams }: { searchParams: Promise<{ error?: string; draft?: string }> }) {
  const ctx = await requireCtx("catalog.write");
  const { error, draft: draftId } = await searchParams;
  const draft = draftId ? await getDraft(ctx.storeId, draftId) : null;
  const d = draft?.draft;
  const aiUsage = await usageThisMonth(ctx.storeId);
  return (
    <div className="grid gap-5">
      <div className="grid gap-1">
        <Link href="/admin/products" className="w-fit text-sm text-stone-500 hover:text-stone-900">→ المنتجات</Link>
        <h1 className="page-title">منتج جديد</h1>
      </div>
      {error && <p role="alert" className="alert-error">{error}</p>}
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <form action={createAction} id="new-product" key={draft?.id ?? "blank"} className="bento grid gap-4 p-5 sm:grid-cols-2 sm:p-6">
          <h2 className="font-semibold sm:col-span-2">بيانات المنتج</h2>
          {d && (
            <div className="alert-warn sm:col-span-2" role="status">
              مسودة مقترحة من الذكاء الاصطناعي ({draft.model}). راجع كل حقل قبل الحفظ.{draft.imageKey && " ستُرفق الصورة التي رفعتها تلقائياً ما لم تختر صورة أخرى."}
              <input type="hidden" name="draftId" value={draft.id} />
              <p className="mt-2"><b>عنوان البحث:</b> {d.seoTitleAr}</p>
              <p><b>وصف البحث:</b> {d.seoDescriptionAr}</p>
            </div>
          )}
          <label className="block"><span className="label">النوع</span><select name="type" className="input"><option value="physical">عيني</option><option value="digital">رقمي (ملف للتنزيل)</option></select></label>
          <label className="block"><span className="label">الرابط (بالإنجليزية)</span><input name="slug" className="input" required pattern="[a-z0-9-]+" dir="ltr" placeholder="black-abaya" defaultValue={d?.slug} /></label>
          <label className="block"><span className="label">الاسم بالعربية</span><input name="title" className="input" required defaultValue={d?.titleAr} /></label>
          <label className="block"><span className="label">الاسم بالإنجليزية (اختياري)</span><input name="titleEn" className="input" dir="ltr" defaultValue={d?.titleEn} /></label>
          <label className="block sm:col-span-2"><span className="label">الوصف</span><textarea name="description" className="input" rows={d ? 8 : 4} defaultValue={d ? composeDescription(d) : undefined} /></label>
          <label className="block"><span className="label">السعر (ر.س شامل الضريبة)</span><input name="price" className="input" required inputMode="decimal" /></label>
          <label className="block"><span className="label">المخزون لكل متغير</span><input name="stock" className="input" defaultValue={0} inputMode="numeric" /></label>
          <label className="block"><span className="label">اسم الخيار (مثل المقاس)</span><input name="optionName" className="input" /></label>
          <label className="block"><span className="label">القيم مفصولة بفاصلة (S, M, L)</span><input name="optionValues" className="input" /></label>
          <label className="block"><span className="label">صورة المنتج</span><input name="image" type="file" accept="image/jpeg,image/png,image/webp" className="input" /></label>
          <label className="block"><span className="label">ملف المنتج الرقمي</span><input name="file" type="file" className="input" /></label>
          <button className="btn sm:col-span-2">حفظ كمسودة</button>
        </form>
        <form action={draftAction} className="bento grid gap-3 p-5 lg:sticky lg:top-6" style={{ background: "color-mix(in srgb, var(--brand) 4%, white)" }}>
          <div className="grid gap-1">
            <h2 className="flex items-center gap-2 font-semibold"><span aria-hidden>✦</span>اكتب صفحة المنتج بالذكاء الاصطناعي</h2>
            <p className="text-sm leading-6 text-stone-600">اكتب كلمات مفتاحية أو وصفاً مختصراً، ونقترح الاسم والوصف والمزايا وحقول البحث لتراجعها قبل الحفظ. <span className="num">({aiUsage.calls} من {aiUsage.limit} هذا الشهر)</span></p>
          </div>
          <label className="block"><span className="label">الكلمات المفتاحية</span><input name="aiKeywords" className="input" placeholder="عباية، كريب، سوداء، واسعة" /></label>
          <label className="block"><span className="label">وصف مختصر</span><textarea name="aiBrief" className="input" rows={3} placeholder="عباية كريب سوداء بقصة واسعة وأكمام مطرزة" /></label>
          <label className="block"><span className="label">اسم مبدئي (اختياري)</span><input name="aiName" className="input" /></label>
          <label className="block"><span className="label">النوع</span><select name="aiType" className="input"><option value="physical">عيني</option><option value="digital">رقمي</option></select></label>
          <label className="block"><span className="label">صورة المنتج (اختيارية)</span><input name="aiImage" type="file" accept="image/jpeg,image/png,image/webp" className="input" /></label>
          <button className="btn-secondary">اكتب المسودة</button>
        </form>
      </div>
    </div>
  );
}
