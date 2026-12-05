import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getDashboardContext, type DashboardContext } from "@/modules/auth";
import { can, type Permission } from "@/modules/auth/permissions";

export const COOKIE = "sid";

export async function sessionToken() {
  return (await cookies()).get(COOKIE)?.value;
}

export async function requireCtx(permission?: Permission): Promise<DashboardContext> {
  const ctx = await getDashboardContext(await sessionToken());
  if (!ctx) redirect("/admin/login");
  if (permission && !can(ctx.role, permission)) redirect("/admin?denied=1");
  return ctx;
}

export async function setSessionCookie(token: string) {
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 12 * 3600,
  });
}
