import { headers } from "next/headers";
import { requireCtx } from "../../_lib/session";
import { inviteMember } from "@/modules/auth";
import { ROLE_LABELS, ROLES, type Role } from "@/modules/auth/permissions";
import { listMembers } from "@/modules/backoffice";
import { AppError } from "@/lib/errors";
import { env } from "@/lib/env";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

async function inviteAction(form: FormData) {
  "use server";
  const ctx = await requireCtx("team.manage");
  let token: string;
  try {
    token = await inviteMember(ctx, String(form.get("email")), String(form.get("role")) as Role);
  } catch (e) {
    redirect(`/admin/team?error=${encodeURIComponent(e instanceof AppError ? e.userMessage : "تعذر إرسال الدعوة")}`);
  }
  // Until transactional email is wired for staff, the owner shares this link (valid 7 days).
  redirect(`/admin/team?invite=${encodeURIComponent(`${env().PLATFORM_URL}/invite/${token}`)}`);
}

export default async function Team({ searchParams }: { searchParams: Promise<{ invite?: string; error?: string }> }) {
  const ctx = await requireCtx("team.manage");
  await headers();
  const { invite, error } = await searchParams;
  const members = await listMembers(ctx);
  return (
    <div className="grid gap-5">
      <h1 className="text-2xl font-bold">الفريق</h1>
      {invite && <p className="rounded-xl bg-teal-50 p-3 text-sm">أرسل رابط الدعوة للعضو (صالح 7 أيام): <code dir="ltr" className="break-all">{invite}</code></p>}
      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-800">{error}</p>}
      <div className="card p-0">
        <table className="w-full text-sm">
          <thead className="bg-stone-50 text-right"><tr><th className="p-3">الاسم</th><th>البريد</th><th>الدور</th><th>التحقق الثنائي</th></tr></thead>
          <tbody>
            {members.map((m) => (
              <tr key={m.id} className="border-t border-stone-100">
                <td className="p-3">{m.account.name}</td><td dir="ltr" className="text-right">{m.account.email}</td><td>{ROLE_LABELS[m.role]}</td><td>{m.account.totp ? "مفعّل" : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <form action={inviteAction} className="card grid gap-3 sm:grid-cols-3">
        <h2 className="font-semibold sm:col-span-3">دعوة عضو</h2>
        <input name="email" type="email" className="input" placeholder="البريد الإلكتروني" required dir="ltr" />
        <select name="role" className="input">
          {ROLES.filter((r) => r !== "owner").map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
        </select>
        <button className="btn">إرسال الدعوة</button>
      </form>
    </div>
  );
}
