import { redirect } from "next/navigation";
import { beginTotpEnrollment, confirmTotpEnrollment } from "@/modules/auth";
import { totpUri } from "@/lib/totp";
import { sessionToken } from "../_lib/session";

export const dynamic = "force-dynamic";

async function confirmAction(form: FormData) {
  "use server";
  try {
    await confirmTotpEnrollment((await sessionToken()) ?? "", String(form.get("code")).trim());
  } catch {
    redirect("/admin/enroll?error=1");
  }
  redirect("/admin");
}

/** Owners and platform admins must set up TOTP before reaching the dashboard. */
export default async function Enroll({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const token = await sessionToken();
  if (!token) redirect("/admin/login");
  let secret: string, email: string;
  try {
    ({ secret, email } = await beginTotpEnrollment(token));
  } catch {
    redirect("/admin");
  }
  return (
    <main className="mx-auto grid max-w-md gap-4 p-6 pt-12">
      <h1 className="text-2xl font-bold">تفعيل التحقق الثنائي</h1>
      <p className="text-stone-600">التحقق الثنائي إلزامي لمالك المتجر. أضف هذا المفتاح في تطبيق المصادقة (Google Authenticator أو Microsoft Authenticator) ثم أدخل الرمز.</p>
      <div className="card grid gap-2">
        <p className="label">المفتاح</p>
        <code className="break-all rounded-lg bg-stone-100 p-3 text-center text-lg" dir="ltr">{secret}</code>
        <a className="text-sm text-teal-800 underline" href={totpUri(secret, email)} dir="ltr">فتح في تطبيق المصادقة</a>
      </div>
      <form action={confirmAction} className="card grid gap-3">
        <label className="label" htmlFor="code">الرمز المكوّن من 6 أرقام</label>
        <input className="input text-center text-2xl tracking-widest" id="code" name="code" inputMode="numeric" maxLength={6} required dir="ltr" />
        {error && <p role="alert" className="text-sm text-red-700">الرمز غير صحيح، حاول مرة أخرى</p>}
        <button className="btn">تفعيل</button>
      </form>
    </main>
  );
}
