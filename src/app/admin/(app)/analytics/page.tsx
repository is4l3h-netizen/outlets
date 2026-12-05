import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireCtx } from "../../_lib/session";
import { AppError } from "@/lib/errors";
import { getAnalytics, saveAnalytics } from "@/modules/analytics";

export const dynamic = "force-dynamic";
export const metadata = { title: "التحليلات" };

async function saveAction(form: FormData) {
  "use server";
  const ctx = await requireCtx("marketing.manage");
  try {
    await saveAnalytics(ctx, { ga4Id: String(form.get("ga4Id") ?? ""), metaPixelId: String(form.get("metaPixelId") ?? "") });
  } catch (e) {
    const issue = e && typeof e === "object" && "issues" in e ? (e as { issues: { message: string }[] }).issues[0]?.message : undefined;
    redirect(`/admin/analytics?error=${encodeURIComponent(e instanceof AppError ? e.userMessage : issue ?? "تعذر الحفظ")}`);
  }
  revalidatePath("/admin/analytics");
  redirect("/admin/analytics?saved=1");
}

const EVENTS = [
  ["عرض منتج", "view_item", "ViewContent"],
  ["بدء الشراء", "begin_checkout", "InitiateCheckout"],
  ["شراء مكتمل (ومنه الدفع عند الاستلام)", "purchase", "Purchase"],
];

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<{ error?: string; saved?: string }> }) {
  const ctx = await requireCtx("marketing.manage");
  const { error, saved } = await searchParams;
  const a = await getAnalytics(ctx.storeId);
  return (
    <div className="grid gap-5">
      <header className="grid gap-1">
        <h1 className="page-title">التحليلات</h1>
        <p className="text-sm text-stone-600">اربط Google Analytics 4 وبكسل ميتا لقياس الزيارات والمبيعات. لا تعمل إلا بعد موافقة الزائر من شريط الموافقة في المتجر.</p>
      </header>
      {error && <p role="alert" className="alert-error">{error}</p>}
      {saved && <p className="alert-ok">تم الحفظ.</p>}
      <form action={saveAction} className="card grid gap-4 sm:grid-cols-2">
        <label className="block">
          <span className="label">معرّف القياس في GA4</span>
          <input name="ga4Id" className="input" dir="ltr" placeholder="G-XXXXXXXXXX" defaultValue={a.ga4Id ?? ""} />
          <span className="hint">من Google Analytics: المشرف ← مصادر البيانات ← مصدر الويب.</span>
        </label>
        <label className="block">
          <span className="label">معرّف بكسل ميتا</span>
          <input name="metaPixelId" className="input num" dir="ltr" inputMode="numeric" placeholder="1234567890123456" defaultValue={a.metaPixelId ?? ""} />
          <span className="hint">من مدير الأحداث في ميتا ← مصادر البيانات.</span>
        </label>
        <p className="hint sm:col-span-2">اترك الحقل فارغًا لإيقاف الأداة.</p>
        <button className="btn sm:col-span-2">حفظ</button>
      </form>
      <section className="card grid gap-3 text-sm">
        <h2 className="section-title">الأحداث المرسلة</h2>
        <table className="table">
          <thead><tr><th>الحدث</th><th>GA4</th><th>ميتا</th></tr></thead>
          <tbody>
            {EVENTS.map(([ar, g, m]) => (
              <tr key={g}><td>{ar}</td><td dir="ltr" className="text-right"><code>{g}</code></td><td dir="ltr" className="text-right"><code>{m}</code></td></tr>
            ))}
          </tbody>
        </table>
        <p className="text-stone-600">حدث الشراء يحمل رقم الطلب، فلا يُحتسب مرتين عند إعادة فتح صفحة الطلب.</p>
      </section>
    </div>
  );
}
