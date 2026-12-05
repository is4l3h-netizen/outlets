/**
 * Routes each request by Host: the platform host serves the dashboard, the
 * webhook receiver and the sandbox provider; every other host is a storefront
 * (store subdomain or custom domain) and is rewritten to /s/<host>/…
 */
import { NextResponse, type NextRequest } from "next/server";

const platformHost = () => new URL(process.env.PLATFORM_URL ?? "http://localhost:3000").host;

export function proxy(req: NextRequest) {
  const host = (req.headers.get("host") ?? "").toLowerCase();
  const { pathname } = req.nextUrl;
  // Infrastructure endpoints answer on any host (Caddy and Docker call them by container name).
  if (pathname === "/api/health" || pathname === "/api/tls-check") return NextResponse.next();
  if (host === platformHost()) {
    if (pathname.startsWith("/s/")) return new NextResponse("Not found", { status: 404 });
    return NextResponse.next();
  }
  if (pathname.startsWith("/_next") || pathname.startsWith("/api/") || pathname.startsWith("/sandbox") || pathname.startsWith("/admin")) {
    return pathname.startsWith("/_next") ? NextResponse.next() : new NextResponse("Not found", { status: 404 });
  }
  const url = req.nextUrl.clone();
  url.pathname = `/s/${encodeURIComponent(host)}${pathname === "/" ? "" : pathname}`;
  return NextResponse.rewrite(url);
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
