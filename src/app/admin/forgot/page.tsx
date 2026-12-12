import Link from "next/link";
import { redirect } from "next/navigation";
import { requestPasswordReset } from "@/modules/auth";
import { clientIp } from "@/app/_lib/storefront";

export const metadata = { title: "نسيت كلمة المرور", robots: { index: false } };

async function requestAction(form: FormData) {
  "use server";
  try {
    await requestPasswordReset(String(form.get("email") ?? ""), { ip: await clientIp() });
  } catch (e) {
    console.error("[password-reset]", e);
  }
  // Same answer whether or not the email has an account.
  redirect("/admin/forgot?sent=1");
}

export default async function Forgot({ searchParams }: { searchParams: Promise<{ sent?: string }> }) {
  const { sent } = await searchParams;
  return (
    <main className="mx-auto grid max-w-sm gap-4 p-6 pt-16">
      <h1 className="page-title">نسيت كلمة المرور</h1>
      {sent ? (
        <p className="alert-ok">إذا كان البريد مسجّلًا لدينا فستصلك رسالة برابط لتعيين كلمة مرور جديدة خلال دقائق. الرابط صالح 30 دقيقة.</p>
      ) : (
        <form action={requestAction} className="card grid gap-3">
          <label className="label" htmlFor="email">البريد الإلكتروني</label>
          <input className="input" id="email" name="email" type="email" required dir="ltr" autoComplete="username" />
          <button className="btn">أرسل رابط التعيين</button>
        </form>
      )}
      <Link href="/admin/login" className="text-center text-sm text-stone-600 underline underline-offset-4">العودة لتسجيل الدخول</Link>
    </main>
  );
}
