import { redirect } from "next/navigation";
import { acceptInvitation } from "@/modules/auth";
import { AppError } from "@/lib/errors";

async function acceptAction(token: string, form: FormData) {
  "use server";
  try {
    await acceptInvitation(token, { name: String(form.get("name")), password: String(form.get("password")) });
  } catch (e) {
    redirect(`/invite/${token}?error=${encodeURIComponent(e instanceof AppError ? e.userMessage : "تعذر قبول الدعوة")}`);
  }
  redirect("/admin/login");
}

export default async function Invite({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ error?: string }> }) {
  const { token } = await params;
  const { error } = await searchParams;
  return (
    <main className="mx-auto grid max-w-sm gap-4 p-6 pt-16">
      <h1 className="text-2xl font-bold">قبول الدعوة</h1>
      <form action={acceptAction.bind(null, token)} className="card grid gap-3">
        <label className="label" htmlFor="name">الاسم</label>
        <input className="input" id="name" name="name" required />
        <label className="label" htmlFor="password">كلمة المرور (10 أحرف على الأقل، أو كلمة مرورك الحالية)</label>
        <input className="input" id="password" name="password" type="password" minLength={10} required dir="ltr" />
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <button className="btn">انضمام</button>
      </form>
    </main>
  );
}
