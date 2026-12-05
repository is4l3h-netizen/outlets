import Link from "next/link";
import { redirect } from "next/navigation";
import { logout, switchStore } from "@/modules/auth";
import { can, ROLE_LABELS } from "@/modules/auth/permissions";
import { requireCtx, sessionToken } from "../_lib/session";

async function switchAction(form: FormData) {
  "use server";
  await switchStore((await sessionToken()) ?? "", String(form.get("storeId")));
  redirect("/admin");
}

async function logoutAction() {
  "use server";
  const t = await sessionToken();
  if (t) await logout(t);
  redirect("/admin/login");
}

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireCtx();
  const active = ctx.stores.find((s) => s.id === ctx.storeId)!;
  const nav = [
    { href: "/admin", label: "الرئيسية", show: true },
    { href: "/admin/products", label: "المنتجات", show: active.kind === "commerce" && can(ctx.role, "catalog.read") },
    { href: "/admin/campaigns", label: "الحملات", show: active.kind === "charity" && can(ctx.role, "campaigns.manage") },
    { href: "/admin/seo", label: "الظهور في البحث", show: active.kind === "commerce" && can(ctx.role, "seo.manage") },
    { href: "/admin/orders", label: active.kind === "charity" ? "التبرعات" : "الطلبات", show: can(ctx.role, "orders.read") },
    { href: "/admin/team", label: "الفريق", show: can(ctx.role, "team.manage") },
    { href: "/admin/settings", label: "الإعدادات", show: can(ctx.role, "payments.keys") },
    { href: "/admin/audit", label: "سجل التدقيق", show: can(ctx.role, "audit.read") },
  ];
  return (
    <div className="min-h-dvh">
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-3 px-4 py-3">
          <form action={switchAction} className="flex items-center gap-2">
            <select name="storeId" defaultValue={ctx.storeId} className="rounded-lg border border-stone-300 px-2 py-1">
              {ctx.stores.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
            {ctx.stores.length > 1 && <button className="btn-secondary py-1">تبديل</button>}
          </form>
          <span className="badge">{ROLE_LABELS[ctx.role]}</span>
          <nav className="flex flex-wrap gap-3 text-sm">
            {nav.filter((n) => n.show).map((n) => (
              <Link key={n.href} href={n.href} className="hover:underline">{n.label}</Link>
            ))}
          </nav>
          <form action={logoutAction} className="ms-auto">
            <button className="text-sm text-stone-500 hover:underline">خروج</button>
          </form>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6">{children}</main>
    </div>
  );
}
