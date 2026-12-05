import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireCtx } from "../../_lib/session";
import { addProductImage, attachDigitalFile, createProduct, listProducts, setProductStatus } from "@/modules/catalog";
import { can } from "@/modules/auth/permissions";
import { AppError } from "@/lib/errors";
import { formatSar, sarToHalalas } from "@/lib/money";
import { storeBaseUrl } from "@/modules/fulfillment";
import { composeDescription, draftImage, draftProductCopy, getDraft, usageThisMonth } from "@/modules/ai";

export const dynamic = "force-dynamic";

const fail = (e: unknown) => redirect(`/admin/products?error=${encodeURIComponent(e instanceof AppError ? e.userMessage : e && typeof e === "object" && "issues" in e ? "تحقق من الحقول" : "حدث خطأ")}`);

async function createAction(form: FormData) {
  "use server";
  const ctx = await requireCtx("catalog.write");
  const type = form.get("type") === "digital" ? "digital" : "physical";
  const optionName = String(form.get("optionName") ?? "").trim();
  const values = String(form.get("optionValues") ?? "").split(/[,،]/).map((s) => s.trim()).filter(Boolean);
  const price = sarToHalalas(Number(form.get("price")));
  const stock = Number(form.get("stock") ?? 0);
  const slug = String(form.get("slug")).trim().toLowerCase();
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
  } catch (e) {
    fail(e);
  }
  revalidatePath("/admin/products");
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
  redirect(`/admin/products?draft=${id!}#new-product`);
}

async function statusAction(productId: string, status: "active" | "draft") {
  "use server";
  const ctx = await requireCtx("catalog.write");
  try {
    await setProductStatus(ctx, productId, status);
  } catch (e) {
    fail(e);
  }
  revalidatePath("/admin/products");
}

export default async function Products({ searchParams }: { searchParams: Promise<{ error?: string; draft?: string }> }) {
  const ctx = await requireCtx("catalog.read");
  const { error, draft: draftId } = await searchParams;
  const draft = draftId ? await getDraft(ctx.storeId, draftId) : null;
  const d = draft?.draft;
  const aiUsage = await usageThisMonth(ctx.storeId);
  const products = await listProducts(ctx.storeId);
  const base = storeBaseUrl(ctx.stores.find((s) => s.id === ctx.storeId)!.slug);
  const canWrite = can(ctx.role, "catalog.write");
  return (
    <div className="grid gap-6">
      <h1 className="text-2xl font-bold">المنتجات</h1>
      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-800">{error}</p>}
      <div className="card overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead className="bg-stone-50 text-right"><tr><th className="p-3">المنتج</th><th>النوع</th><th>السعر</th><th>المخزون</th><th>الحالة</th><th></th></tr></thead>
          <tbody>
            {products.map((p) => (
              <tr key={p.id} className="border-t border-stone-100">
                <td className="p-3"><a href={`${base}/p/${p.slug}`} className="underline">{p.title.ar}</a></td>
                <td>{p.type === "digital" ? "رقمي" : "عيني"}</td>
                <td>{formatSar(p.variants[0]?.priceHalalas ?? 0)}</td>
                <td>{p.type === "digital" ? "—" : p.variants.map((v) => `${v.optionValues.join("/") || "الكل"}: ${v.stockOnHand - v.stockReserved}`).join(" · ")}</td>
                <td><span className="badge">{p.status === "active" ? "منشور" : p.status === "draft" ? "مسودة" : "مؤرشف"}</span></td>
                <td className="p-2">
                  {canWrite && (
                    <form action={statusAction.bind(null, p.id, p.status === "active" ? "draft" : "active")}>
                      <button className="btn-secondary py-1 text-xs">{p.status === "active" ? "إخفاء" : "نشر"}</button>
                    </form>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canWrite && (
        <form action={draftAction} className="card grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <h2 className="font-semibold">اكتب صفحة المنتج بالذكاء الاصطناعي</h2>
            <p className="text-sm text-stone-600">اكتب كلمات مفتاحية أو وصفاً مختصراً بكلماتك، ونبني عليها الاسم والوصف والمزايا وحقول محركات البحث. تراجع المسودة وتعدلها قبل الحفظ. ({aiUsage.calls} من {aiUsage.limit} هذا الشهر)</p>
          </div>
          <label className="block sm:col-span-2"><span className="label">الكلمات المفتاحية</span><input name="aiKeywords" className="input" placeholder="عباية، كريب، سوداء، واسعة، يومية" /></label>
          <label className="block sm:col-span-2"><span className="label">وصف مختصر</span><textarea name="aiBrief" className="input" rows={3} placeholder="عباية كريب سوداء بقصة واسعة وأكمام مطرزة، مناسبة للدوام والمشاوير" /></label>
          <label className="block"><span className="label">اسم مبدئي (اختياري)</span><input name="aiName" className="input" /></label>
          <label className="block"><span className="label">النوع</span><select name="aiType" className="input"><option value="physical">عيني</option><option value="digital">رقمي</option></select></label>
          <label className="block sm:col-span-2"><span className="label">صورة المنتج (اختيارية، تساعد في التفاصيل ونص الصورة وتُرفق بالمنتج)</span><input name="aiImage" type="file" accept="image/jpeg,image/png,image/webp" className="input" /></label>
          <button className="btn-secondary sm:col-span-2">اكتب المسودة</button>
        </form>
      )}
      {canWrite && (
        <form action={createAction} id="new-product" key={draft?.id ?? "blank"} className="card grid gap-3 sm:grid-cols-2">
          <h2 className="font-semibold sm:col-span-2">منتج جديد</h2>
          {d && (
            <div className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900 sm:col-span-2" role="status">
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
          <label className="block sm:col-span-2"><span className="label">الوصف</span><textarea name="description" className="input" rows={d ? 8 : 3} defaultValue={d ? composeDescription(d) : undefined} /></label>
          <label className="block"><span className="label">السعر (ر.س شامل الضريبة)</span><input name="price" className="input" required inputMode="decimal" /></label>
          <label className="block"><span className="label">المخزون لكل متغير</span><input name="stock" className="input" defaultValue={0} inputMode="numeric" /></label>
          <label className="block"><span className="label">اسم الخيار (مثل المقاس)</span><input name="optionName" className="input" /></label>
          <label className="block"><span className="label">القيم مفصولة بفاصلة (S, M, L)</span><input name="optionValues" className="input" /></label>
          <label className="block"><span className="label">صورة المنتج</span><input name="image" type="file" accept="image/jpeg,image/png,image/webp" className="input" /></label>
          <label className="block"><span className="label">ملف المنتج الرقمي</span><input name="file" type="file" className="input" /></label>
          <button className="btn sm:col-span-2">حفظ كمسودة</button>
        </form>
      )}
    </div>
  );
}
