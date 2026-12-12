/**
 * Routes each request by Host and path:
 * - platform host, reserved first segment (admin, api, sandbox, …): platform pages;
 * - platform host, /<slug>/…: that store's storefront (ec.outlets.sa/demo/p/x);
 * - <slug>.<ROOT_DOMAIN>: old store subdomain, redirected to the path form;
 * - any other host: a store's custom domain (charities must use their own .sa domain).
 * Storefronts are rewritten to /s/<host>/… and get the public base path in
 * the x-store-base request header ("/demo" on the platform host, "" on a custom domain).
 */
import { NextResponse, type NextRequest } from "next/server";
import { RESERVED_SLUGS, STORE_BASE_HEADER, STORE_PATH_HEADER, STORE_SLUG_RE } from "@/modules/tenancy/slugs";

const platformUrl = () => new URL(process.env.PLATFORM_URL ?? "http://localhost:3000");
const rootDomain = () => (process.env.ROOT_DOMAIN ?? "localhost:3000").toLowerCase();

function storefront(req: NextRequest, host: string, base: string, rest: string) {
  const url = req.nextUrl.clone();
  url.pathname = `/s/${encodeURIComponent(host)}${rest === "/" ? "" : rest}`;
  const headers = new Headers(req.headers);
  headers.set(STORE_BASE_HEADER, base);
  headers.set(STORE_PATH_HEADER, `${rest}${req.nextUrl.search}`);
  return NextResponse.rewrite(url, { request: { headers } });
}

export function proxy(req: NextRequest) {
  const host = (req.headers.get("host") ?? "").toLowerCase();
  const { pathname, search } = req.nextUrl;
  // Infrastructure endpoints answer on any host (Caddy and Docker call them by container name).
  if (pathname === "/api/health" || pathname === "/api/tls-check") return NextResponse.next();
  const platform = platformUrl();

  if (host === platform.host) {
    if (pathname.startsWith("/s/")) return new NextResponse("Not found", { status: 404 });
    const [, first = "", ...more] = pathname.split("/");
    const slug = first.toLowerCase();
    if (!slug || RESERVED_SLUGS.has(slug) || !STORE_SLUG_RE.test(slug)) return NextResponse.next();
    // /Demo → /demo, /demo/ → /demo, so each page has one URL.
    if (first !== slug || (more.length === 1 && more[0] === "")) {
      const rest = more.join("/");
      return NextResponse.redirect(`${platform.origin}/${slug}${rest ? `/${rest}` : ""}${search}`, 308);
    }
    return storefront(req, `${slug}.${rootDomain()}`, `/${slug}`, more.length ? `/${more.join("/")}` : "/");
  }

  if (pathname.startsWith("/_next")) return NextResponse.next();

  // Old store subdomain → same page on the platform host.
  const suffix = `.${rootDomain()}`;
  if (host.endsWith(suffix)) {
    const label = host.slice(0, -suffix.length);
    if (STORE_SLUG_RE.test(label)) {
      return NextResponse.redirect(`${platform.origin}/${label}${pathname === "/" ? "" : pathname}${search}`, 308);
    }
  }

  if (pathname.startsWith("/api/") || pathname.startsWith("/sandbox") || pathname.startsWith("/admin")) {
    return new NextResponse("Not found", { status: 404 });
  }
  return storefront(req, host, "", pathname);
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
