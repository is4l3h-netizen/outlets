import { redirect } from "next/navigation";
import { verifyLoginTotp } from "@/modules/auth";
import { sessionToken } from "../_lib/session";
import { AppError } from "@/lib/errors";

async function verifyAction(form: FormData) {
  "use server";
  const token = await sessionToken();
  try {
    await verifyLoginTotp(token ?? "", String(form.get("code")).trim());
  } catch (e) {
    if (e instanceof AppError && e.code === "no_session") redirect(`/admin/login?error=${encodeURIComponent(e.userMessage)}`);
    redirect("/admin/totp?error=1");
  }
  redirect("/admin");
}

export default async function Totp({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <main className="mx-auto grid max-w-sm gap-4 p-6 pt-16">
      <h1 className="page-title">رمز التحقق</h1>
      <form action={verifyAction} className="card grid gap-3">
        <label className="label" htmlFor="code">الرمز من تطبيق المصادقة</label>
        <input className="input text-center text-2xl tracking-widest" id="code" name="code" inputMode="numeric" pattern="\d{6}" maxLength={6} required autoComplete="one-time-code" dir="ltr" />
        {error && <p role="alert" className="text-sm text-red-700">الرمز غير صحيح</p>}
        <button className="btn">تحقق</button>
      </form>
    </main>
  );
}
