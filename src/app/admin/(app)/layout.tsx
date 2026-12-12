import { BottomNav, SideNav, type NavItem } from "../_ui/admin-nav";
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
  const commerce = active.kind === "commerce";
  const nav: (NavItem & { show: boolean })[] = [
    { href: "/admin", label: "الرئيسية", icon: "home", group: "main", show: true },
    { href: "/admin/orders", label: commerce ? "الطلبات" : "التبرعات", icon: "receipt", group: "main", show: can(ctx.role, "orders.read") },
    { href: "/admin/products", label: "المنتجات", icon: "box", group: "main", show: commerce && can(ctx.role, "catalog.read") },
    { href: "/admin/campaigns", label: "الحملات", icon: "heart", group: "main", show: !commerce && can(ctx.role, "campaigns.manage") },
    { href: "/admin/seo", label: "الظهور في البحث", icon: "search", group: "grow", show: commerce && can(ctx.role, "seo.manage") },
    { href: "/admin/analytics", label: "التحليلات", icon: "chart", group: "grow", show: commerce && can(ctx.role, "marketing.manage") },
    { href: "/admin/team", label: "الفريق", icon: "users", group: "manage", show: can(ctx.role, "team.manage") },
    { href: "/admin/settings", label: "الإعدادات", icon: "settings", group: "manage", show: can(ctx.role, "payments.keys") },
    { href: "/admin/audit", label: "سجل التدقيق", icon: "log", group: "manage", show: can(ctx.role, "audit.read") },
  ];
  const items = nav.filter((n) => n.show).map(({ show: _s, ...n }) => n);
  const storeSwitch = (
    <form action={switchAction} className="grid gap-2">
      <label className="sr-only" htmlFor="store-switch">المتجر</label>
      <select id="store-switch" name="storeId" defaultValue={ctx.storeId} className="input min-h-11 font-semibold">
        {ctx.stores.map((s) => (
          <option key={s.id} value={s.id}>{s.name}</option>
        ))}
      </select>
      {ctx.stores.length > 1 && <button className="btn-secondary min-h-10 py-1 text-sm">تبديل المتجر</button>}
    </form>
  );
  const account = (
    <div className="flex items-center justify-between gap-2">
      <span className="badge">{ROLE_LABELS[ctx.role]}</span>
      <form action={logoutAction}>
        <button className="btn-ghost min-h-10 text-sm">تسجيل الخروج</button>
      </form>
    </div>
  );
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[16rem_minmax(0,1fr)]">
      <aside className="sticky top-0 hidden h-dvh flex-col gap-6 overflow-y-auto border-e border-stone-200 bg-white p-4 lg:flex">
        <div className="flex items-center gap-2 px-1 pt-1">
          <span aria-hidden className="grid size-8 place-items-center rounded-xl text-sm font-bold text-white" style={{ background: "var(--brand)" }}>
            {active.name.trim().charAt(0)}
          </span>
          <span className="font-bold">لوحة التحكم</span>
        </div>
        {storeSwitch}
        <SideNav items={items} />
        <div className="mt-auto border-t border-stone-100 pt-4">{account}</div>
      </aside>
      <div className="min-w-0">
        <header className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-stone-200 bg-white/90 px-4 py-2.5 backdrop-blur lg:hidden">
          <span className="flex min-w-0 items-center gap-2 font-bold">
            <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-xl text-sm text-white" style={{ background: "var(--brand)" }}>
              {active.name.trim().charAt(0)}
            </span>
            <span className="truncate">{active.name}</span>
          </span>
          <span className="badge shrink-0">{ROLE_LABELS[ctx.role]}</span>
        </header>
        <main className="mx-auto max-w-6xl px-4 pb-28 pt-6 sm:px-6 lg:px-8 lg:py-8">{children}</main>
      </div>
      <BottomNav items={items}>
        {storeSwitch}
        {account}
      </BottomNav>
    </div>
  );
}
