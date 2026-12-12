import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireCtx } from "../../../_lib/session";
import {
  addProductImage,
  adjustStock,
  attachDigitalFile,
  deleteVariant,
  getProductForEdit,
  removeProductImage,
  reorderProductImages,
  setProductStatus,
  updateProduct,
  upsertVariant,
} from "@/modules/catalog";
import { can } from "@/modules/auth/permissions";
import { AppError } from "@/lib/errors";
import { formatSar, sarToHalalas } from "@/lib/money";
import { storeBaseUrl } from "@/modules/fulfillment";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; saved?: string; created?: string }> };

const page = (id: string) => `/admin/products/${id}`;

/** Runs a dashboard change, then returns to the edit page with a saved note or the error in Arabic. */
async function run(id: string, note: string, fn: () => Promise<unknown>) {
  let msg = "";
  try {
    await fn();
  } catch (e) {
    msg = e instanceof AppError ? e.userMessage : e && typeof e === "object" && "issues" in e ? "تحقق من الحقول" : "حدث خطأ";
  }
  revalidatePath(page(id));
  revalidatePath("/admin/products");
  redirect(msg ? `${page(id)}?error=${encodeURIComponent(msg)}` : `${page(id)}?saved=${encodeURIComponent(note)}`);
}

const sar = (v: FormDataEntryValue | null) => {
  const s = String(v ?? "").trim();
  return s === "" ? null : sarToHalalas(Number(s.replace(/,/g, "")));
};

async function saveDetails(id: string, optionCount: number, form: FormData) {
  "use server";
  const ctx = await requireCtx("catalog.write");
  await run(id, "حُفظت بيانات المنتج", () =>
    updateProduct(ctx, id, {
      title: { ar: String(form.get("title") ?? "").trim(), en: String(form.get("titleEn") ?? "").trim() || undefined },
      description: { ar: String(form.get("description") ?? "") },
      slug: String(form.get("slug") ?? "").trim().toLowerCase(),
      ...(optionCount ? { options: Array.from({ length: optionCount }, (_, i) => ({ ar: String(form.get(`option${i}`) ?? "").trim() })) } : {}),
    }),
  );
}

async function saveVariant(id: string, variantId: string | null, optionCount: number, form: FormData) {
  "use server";
  const ctx = await requireCtx("catalog.write");
  const price = sar(form.get("price"));
  await run(id, variantId ? "حُفظ الخيار" : "أُضيف الخيار", async () => {
    if (price === null || Number.isNaN(price)) throw new AppError("bad_price", "اكتب السعر");
    const compare = sar(form.get("compareAt"));
    const stock = String(form.get("stock") ?? "").trim();
    await upsertVariant(ctx, id, {
      ...(variantId ? { id: variantId } : {}),
      sku: String(form.get("sku") ?? "").trim(),
      optionValues: Array.from({ length: optionCount }, (_, i) => String(form.get(`value${i}`) ?? "").trim()),
      priceHalalas: price,
      compareAtHalalas: compare,
      ...(!variantId && stock ? { stockOnHand: Number(stock) } : {}),
    });
  });
}

async function stockAction(id: string, variantId: string, form: FormData) {
  "use server";
  const ctx = await requireCtx("catalog.write");
  const delta = Number(form.get("delta")) * (form.get("dir") === "out" ? -1 : 1);
  await run(id, "حُدّث المخزون", () => adjustStock(ctx, variantId, delta, String(form.get("reason") ?? "")));
}

async function removeVariant(id: string, variantId: string) {
  "use server";
  const ctx = await requireCtx("catalog.write");
  await run(id, "حُذف الخيار", () => deleteVariant(ctx, variantId));
}

async function statusAction(id: string, status: "active" | "draft" | "archived") {
  "use server";
  const ctx = await requireCtx("catalog.write");
  await run(id, status === "active" ? "نُشر المنتج" : status === "draft" ? "أُخفي المنتج" : "أُرشف المنتج", () => setProductStatus(ctx, id, status));
}

async function uploadImage(id: string, form: FormData) {
  "use server";
  const ctx = await requireCtx("catalog.write");
  const f = form.get("image");
  await run(id, "أُضيفت الصورة، وتجهز نسخها خلال ثوانٍ", async () => {
    if (!(f instanceof File) || f.size === 0) throw new AppError("no_image", "اختر صورة");
    await addProductImage(ctx, id, Buffer.from(await f.arrayBuffer()), f.type, { ar: String(form.get("alt") ?? "").trim() });
  });
}

async function makeMain(id: string, order: string[], imageId: string) {
  "use server";
  const ctx = await requireCtx("catalog.write");
  await run(id, "تغيّرت الصورة الرئيسية", () => reorderProductImages(ctx, id, [imageId, ...order.filter((x) => x !== imageId)]));
}

async function deleteImage(id: string, imageId: string) {
  "use server";
  const ctx = await requireCtx("catalog.write");
  await run(id, "حُذفت الصورة", () => removeProductImage(ctx, imageId));
}

async function uploadFile(id: string, form: FormData) {
  "use server";
  const ctx = await requireCtx("catalog.write");
  const f = form.get("file");
  await run(id, "أُضيف الملف", async () => {
    if (!(f instanceof File) || f.size === 0) throw new AppError("no_file", "اختر ملفًا");
    await attachDigitalFile(ctx, id, { filename: f.name, contentType: f.type || "application/octet-stream", data: Buffer.from(await f.arrayBuffer()) });
  });
}

const STATUS = { active: "منشور", draft: "مسودة", archived: "مؤرشف" } as const;
const toSar = (h: number | null | undefined) => (h == null ? "" : String(h / 100));

export default async function EditProduct({ params, searchParams }: Props) {
  const ctx = await requireCtx("catalog.read");
  const { id } = await params;
  const { error, saved, created } = await searchParams;
  const p = await getProductForEdit(ctx.storeId, id);
  if (!p) notFound();
  const canWrite = can(ctx.role, "catalog.write");
  const base = storeBaseUrl(ctx.stores.find((s) => s.id === ctx.storeId)!.slug);
  const digital = p.type === "digital";
  const n = p.options.length;
  const imageOrder = p.images.map((i) => i.id);
  const disabled = !canWrite;

  return (
    <div className="grid gap-5">
      <div className="grid gap-2">
        <Link href="/admin/products" className="w-fit text-sm text-stone-500 hover:text-stone-900">→ المنتجات</Link>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <h1 className="page-title truncate">{p.title.ar}</h1>
            <span className={`status shrink-0 ${p.status === "active" ? "status-paid" : ""}`}>{STATUS[p.status]}</span>
          </div>
          <div className="flex flex-wrap gap-2">
            <a href={`${base}/p/${p.slug}`} target="_blank" rel="noreferrer" className="btn-secondary min-h-10 px-4 text-sm">عرض في المتجر</a>
            {can(ctx.role, "seo.manage") && <Link href={`/admin/seo/p/${p.id}`} className="btn-secondary min-h-10 px-4 text-sm">الظهور في البحث</Link>}
            {canWrite && (
              <form action={statusAction.bind(null, p.id, p.status === "active" ? "draft" : "active")}>
                <button className="btn min-h-10 px-4 text-sm">{p.status === "active" ? "إخفاء من المتجر" : "نشر في المتجر"}</button>
              </form>
            )}
          </div>
        </div>
      </div>

      {created && <p role="status" className="alert-ok">أُنشئ المنتج كمسودة. راجع الخيارات والصور ثم انشره.</p>}
      {saved && <p role="status" className="alert-ok">{saved}</p>}
      {error && <p role="alert" className="alert-error">{error}</p>}

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="grid gap-4">
          {/* Details */}
          <form action={saveDetails.bind(null, p.id, n)} className="bento grid gap-4 p-5 sm:grid-cols-2 sm:p-6" aria-labelledby="details-title">
            <h2 id="details-title" className="font-semibold sm:col-span-2">بيانات المنتج</h2>
            <label className="block"><span className="label">الاسم بالعربية</span><input name="title" className="input" required defaultValue={p.title.ar} disabled={disabled} /></label>
            <label className="block"><span className="label">الاسم بالإنجليزية (اختياري)</span><input name="titleEn" className="input" dir="ltr" defaultValue={p.title.en ?? ""} disabled={disabled} /></label>
            <label className="block sm:col-span-2">
              <span className="label">الرابط</span>
              <span className="flex items-center gap-2" dir="ltr">
                <span className="hidden truncate text-sm text-stone-500 sm:block">{base.replace(/^https?:\/\//, "")}/p/</span>
                <input name="slug" className="input" required pattern="[a-z0-9-]+" defaultValue={p.slug} disabled={disabled} />
              </span>
              <span className="hint">تغييره يكسر الروابط القديمة المنشورة.</span>
            </label>
            <label className="block sm:col-span-2"><span className="label">الوصف</span><textarea name="description" className="input" rows={6} defaultValue={p.description.ar} disabled={disabled} /></label>
            {p.options.map((o, i) => (
              <label key={i} className="block"><span className="label">اسم الخيار {n > 1 ? i + 1 : ""}</span><input name={`option${i}`} className="input" required defaultValue={o.ar} disabled={disabled} /></label>
            ))}
            {canWrite && <div className="sm:col-span-2"><button className="btn min-h-10 px-5">حفظ البيانات</button></div>}
          </form>

          {/* Variants */}
          <section className="bento grid gap-3 p-5 sm:p-6" aria-labelledby="variants-title">
            <div className="grid gap-0.5">
              <h2 id="variants-title" className="font-semibold">{n ? "الخيارات والأسعار والمخزون" : "السعر والمخزون"}</h2>
              <p className="text-sm text-stone-500">الأسعار بالريال شاملة الضريبة. «السعر قبل الخصم» اختياري ويظهر مشطوبًا.</p>
            </div>
            <ul className="grid gap-3">
              {p.variants.map((v) => {
                const avail = v.stockOnHand - v.stockReserved;
                return (
                  <li key={v.id} className="grid gap-3 rounded-2xl border border-stone-200 p-4">
                    <form action={saveVariant.bind(null, p.id, v.id, n)} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      {p.options.map((o, i) => (
                        <label key={i} className="block"><span className="label">{o.ar}</span><input name={`value${i}`} className="input" required defaultValue={v.optionValues[i] ?? ""} disabled={disabled} /></label>
                      ))}
                      <label className="block"><span className="label">السعر</span><input name="price" className="input num" inputMode="decimal" required defaultValue={toSar(v.priceHalalas)} disabled={disabled} /></label>
                      <label className="block"><span className="label">السعر قبل الخصم</span><input name="compareAt" className="input num" inputMode="decimal" defaultValue={toSar(v.compareAtHalalas)} disabled={disabled} /></label>
                      <label className="block"><span className="label">رمز المنتج (SKU)</span><input name="sku" className="input" dir="ltr" required defaultValue={v.sku} disabled={disabled} /></label>
                      {canWrite && (
                        <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-4">
                          <button className="btn-secondary min-h-10 px-4 text-sm">حفظ</button>
                          {p.variants.length > 1 && (
                            <button formAction={removeVariant.bind(null, p.id, v.id)} className="btn-ghost min-h-10 px-3 text-sm text-red-700 hover:bg-red-50 hover:text-red-800">حذف الخيار</button>
                          )}
                        </div>
                      )}
                    </form>
                    {!digital && (
                      <div className="flex flex-wrap items-center gap-3 border-t border-stone-100 pt-3">
                        <p className="text-sm">
                          المتوفر <b className={`num ${avail <= 0 ? "text-red-700" : avail <= 5 ? "text-amber-700" : ""}`}>{avail}</b>
                          {v.stockReserved > 0 && <span className="text-stone-500"> · {v.stockReserved} محجوزة لطلبات مفتوحة</span>}
                        </p>
                        {canWrite && (
                          <form action={stockAction.bind(null, p.id, v.id)} className="ms-auto flex items-center gap-2">
                            <label className="sr-only" htmlFor={`d-${v.id}`}>الكمية</label>
                            <input id={`d-${v.id}`} name="delta" className="input num min-h-10 w-20 py-1.5" inputMode="numeric" required pattern="[0-9]+" placeholder="0" />
                            <button name="dir" value="in" className="btn-secondary min-h-10 px-3 text-sm">إضافة</button>
                            <button name="dir" value="out" className="btn-ghost min-h-10 px-3 text-sm">خصم</button>
                          </form>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            {canWrite && n > 0 && (
              <details className="rounded-2xl border border-dashed border-stone-300">
                <summary className="flex min-h-12 cursor-pointer items-center px-4 text-sm font-medium" style={{ color: "var(--brand)" }}>+ إضافة خيار جديد</summary>
                <form action={saveVariant.bind(null, p.id, null, n)} className="grid gap-3 p-4 pt-0 sm:grid-cols-2 lg:grid-cols-4">
                  {p.options.map((o, i) => (
                    <label key={i} className="block"><span className="label">{o.ar}</span><input name={`value${i}`} className="input" required /></label>
                  ))}
                  <label className="block"><span className="label">السعر</span><input name="price" className="input num" inputMode="decimal" required defaultValue={toSar(p.variants[0]?.priceHalalas)} /></label>
                  <label className="block"><span className="label">السعر قبل الخصم</span><input name="compareAt" className="input num" inputMode="decimal" /></label>
                  <label className="block"><span className="label">رمز المنتج (SKU)</span><input name="sku" className="input" dir="ltr" required defaultValue={`${p.slug}-${p.variants.length + 1}`} /></label>
                  {!digital && <label className="block"><span className="label">المخزون</span><input name="stock" className="input num" inputMode="numeric" defaultValue={0} /></label>}
                  <div className="sm:col-span-2 lg:col-span-4"><button className="btn-secondary min-h-10 px-4 text-sm">إضافة الخيار</button></div>
                </form>
              </details>
            )}
          </section>
        </div>

        <div className="grid gap-4 lg:sticky lg:top-6">
          {/* Images */}
          <section className="bento grid gap-3 p-5" aria-labelledby="images-title">
            <h2 id="images-title" className="font-semibold">الصور <span className="num text-sm font-normal text-stone-500">({p.images.length})</span></h2>
            {p.images.length === 0 && <p className="text-sm text-stone-500">لا توجد صور. الصورة الأولى تظهر في المتجر ونتائج البحث.</p>}
            <ul className="grid grid-cols-3 gap-2">
              {p.images.map((img, i) => {
                const src = img.renditions["w320.webp"];
                return (
                  <li key={img.id} className="group relative overflow-hidden rounded-xl border border-stone-200 bg-stone-50">
                    {src ? <img src={`${base}/media/${src}`} alt={img.alt.ar} width={160} height={160} className="aspect-square w-full object-cover" /> : <div className="grid aspect-square place-items-center text-[0.6875rem] text-stone-500">تُجهَّز…</div>}
                    {i === 0 && <span className="badge-on-image absolute right-1 top-1 text-[0.625rem]">الرئيسية</span>}
                    {canWrite && (
                      <div className="flex border-t border-stone-200 bg-white text-[0.6875rem]">
                        {i > 0 && <form action={makeMain.bind(null, p.id, imageOrder, img.id)} className="flex-1"><button className="min-h-9 w-full hover:bg-stone-50">رئيسية</button></form>}
                        <form action={deleteImage.bind(null, p.id, img.id)} className="flex-1"><button className="min-h-9 w-full text-red-700 hover:bg-red-50" aria-label={`حذف الصورة ${i + 1}`}>حذف</button></form>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            {canWrite && (
              <form action={uploadImage.bind(null, p.id)} className="grid gap-2 border-t border-stone-100 pt-3">
                <label className="block"><span className="label">إضافة صورة</span><input name="image" type="file" accept="image/jpeg,image/png,image/webp" className="input text-sm" required /></label>
                <label className="block"><span className="label">وصف الصورة (لقارئات الشاشة والبحث)</span><input name="alt" className="input" placeholder={p.title.ar} /></label>
                <button className="btn-secondary min-h-10 text-sm">رفع الصورة</button>
              </form>
            )}
          </section>

          {/* Digital file */}
          {digital && (
            <section className="bento grid gap-3 p-5" aria-labelledby="file-title">
              <h2 id="file-title" className="font-semibold">ملف المنتج</h2>
              {p.files.length === 0 ? (
                <p className="alert-warn">أضف ملف المنتج قبل النشر.</p>
              ) : (
                <ul className="grid gap-1 text-sm">
                  {p.files.map((f) => (
                    <li key={f.id} className="flex justify-between gap-2"><span className="truncate" dir="ltr">{f.filename}</span><span className="num shrink-0 text-stone-500">{(f.sizeBytes / 1024 / 1024).toFixed(1)} م.ب</span></li>
                  ))}
                </ul>
              )}
              {canWrite && (
                <form action={uploadFile.bind(null, p.id)} className="grid gap-2">
                  <input name="file" type="file" className="input text-sm" required aria-label="ملف المنتج" />
                  <button className="btn-secondary min-h-10 text-sm">رفع الملف</button>
                </form>
              )}
            </section>
          )}

          {/* Summary */}
          <section className="bento grid gap-2 p-5 text-sm" aria-label="ملخص">
            <div className="flex justify-between"><span className="text-stone-500">النوع</span><span>{digital ? "رقمي" : "عيني"}</span></div>
            <div className="flex justify-between"><span className="text-stone-500">السعر</span><span className="num">{formatSar(Math.min(...p.variants.map((v) => v.priceHalalas)))}</span></div>
            <div className="flex justify-between"><span className="text-stone-500">آخر تحديث</span><span>{p.updatedAt.toLocaleDateString("ar-SA-u-nu-latn", { day: "numeric", month: "short", year: "numeric" })}</span></div>
            {canWrite && p.status !== "archived" && (
              <form action={statusAction.bind(null, p.id, "archived")} className="border-t border-stone-100 pt-2">
                <button className="btn-ghost min-h-9 w-full text-sm text-stone-500">أرشفة المنتج</button>
              </form>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
