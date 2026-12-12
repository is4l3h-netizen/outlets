import { redirect } from "next/navigation";
import { login } from "@/modules/auth";
import { AppError } from "@/lib/errors";
import { setSessionCookie } from "../_lib/session";
import { clientIp } from "@/app/_lib/storefront";
import Link from "next/link";

async function loginAction(form: FormData) {
  "use server";
  let next: string;
  try {
    const r = await login(String(form.get("email")), String(form.get("password")), { ip: await clientIp() });
    await setSessionCookie(r.token);
    next = r.next === "done" ? "/admin" : r.next === "totp" ? "/admin/totp" : "/admin/enroll";
  } catch (e) {
    redirect(`/admin/login?error=${encodeURIComponent(e instanceof AppError ? e.userMessage : "تعذر الدخول")}`);
  }
  redirect(next);
}

export default async function Login({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <main className="mx-auto grid max-w-sm gap-4 p-6 pt-16">
      <h1 className="page-title">الدخول إلى لوحة التحكم</h1>
      <form action={loginAction} className="card grid gap-3">
        <label className="label" htmlFor="email">البريد الإلكتروني</label>
        <input className="input" id="email" name="email" type="email" required dir="ltr" autoComplete="username" />
        <label className="label" htmlFor="password">كلمة المرور</label>
        <input className="input" id="password" name="password" type="password" required dir="ltr" autoComplete="current-password" />
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <button className="btn">دخول</button>
      </form>
      <Link href="/admin/forgot" className="text-center text-sm text-stone-600 underline underline-offset-4">نسيت كلمة المرور؟</Link>
    </main>
  );
}
