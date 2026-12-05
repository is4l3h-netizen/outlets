import { NavLinks } from "@/app/_ui/nav-links";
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
    { href: "/admin/analytics", label: "التحليلات", show: active.kind === "commerce" && can(ctx.role, "marketing.manage") },
    { href: "/admin/orders", label: active.kind === "charity" ? "التبرعات" : "الطلبات", show: can(ctx.role, "orders.read") },
    { href: "/admin/team", label: "الفريق", show: can(ctx.role, "team.manage") },
    { href: "/admin/settings", label: "الإعدادات", show: can(ctx.role, "payments.keys") },
    { href: "/admin/audit", label: "سجل التدقيق", show: can(ctx.role, "audit.read") },
  ];
  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-20 border-b border-stone-200 bg-white/90 backdrop-blur">
        <div className="mx-auto max-w-6xl px-4">
          <div className="flex flex-wrap items-center gap-3 pt-3">
            <form action={switchAction} className="flex items-center gap-2">
              <label className="sr-only" htmlFor="store-switch">المتجر</label>
              <select id="store-switch" name="storeId" defaultValue={ctx.storeId} className="min-h-10 rounded-xl border border-stone-300 bg-white px-3 font-semibold">
                {ctx.stores.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
              {ctx.stores.length > 1 && <button className="btn-secondary min-h-10 py-1">تبديل</button>}
            </form>
            <span className="badge">{ROLE_LABELS[ctx.role]}</span>
            <form action={logoutAction} className="ms-auto">
              <button className="btn-ghost min-h-10 text-sm">خروج</button>
            </form>
          </div>
          <NavLinks root="/admin" items={nav.filter((n) => n.show)} />
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-8">{children}</main>
    </div>
  );
}
