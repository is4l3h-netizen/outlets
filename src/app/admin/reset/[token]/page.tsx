import Link from "next/link";
import { redirect } from "next/navigation";
import { checkResetToken, resetPassword } from "@/modules/auth";
import { AppError } from "@/lib/errors";

export const metadata = { title: "كلمة مرور جديدة", robots: { index: false } };
export const dynamic = "force-dynamic";

async function resetAction(token: string, form: FormData) {
  "use server";
  const pw = String(form.get("password") ?? "");
  if (pw !== String(form.get("confirm") ?? "")) redirect(`/admin/reset/${token}?error=${encodeURIComponent("كلمتا المرور غير متطابقتين")}`);
  try {
    await resetPassword(token, pw);
  } catch (e) {
    redirect(`/admin/reset/${token}?error=${encodeURIComponent(e instanceof AppError ? e.userMessage : "تعذر حفظ كلمة المرور")}`);
  }
  redirect(`/admin/login?error=${encodeURIComponent("تم تغيير كلمة المرور، سجّل الدخول بها الآن")}`);
}

export default async function Reset({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ error?: string }> }) {
  const { token } = await params;
  const { error } = await searchParams;
  const valid = await checkResetToken(token);
  return (
    <main className="mx-auto grid max-w-sm gap-4 p-6 pt-16">
      <h1 className="page-title">كلمة مرور جديدة</h1>
      {!valid ? (
        <>
          <p className="alert-error">الرابط غير صالح أو انتهت مدته.</p>
          <Link href="/admin/forgot" className="btn-secondary text-center">اطلب رابطًا جديدًا</Link>
        </>
      ) : (
        <form action={resetAction.bind(null, token)} className="card grid gap-3">
          <p className="text-sm text-stone-600" dir="ltr">{valid.email}</p>
          <label className="label" htmlFor="password">كلمة المرور الجديدة (10 أحرف على الأقل)</label>
          <input className="input" id="password" name="password" type="password" minLength={10} required dir="ltr" autoComplete="new-password" />
          <label className="label" htmlFor="confirm">أعد كتابتها</label>
          <input className="input" id="confirm" name="confirm" type="password" minLength={10} required dir="ltr" autoComplete="new-password" />
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          <button className="btn">حفظ كلمة المرور</button>
        </form>
      )}
    </main>
  );
}
