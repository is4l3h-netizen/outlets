import { env } from "@/lib/env";
import { resolveStoreByHost } from "@/modules/tenancy";

/**
 * Caddy's on-demand TLS asks here before getting a certificate for a host, so
 * certificates are only issued for the platform host and hosts that belong to
 * a store (its subdomain or a verified custom domain).
 */
export async function GET(req: Request) {
  const domain = (new URL(req.url).searchParams.get("domain") ?? "").toLowerCase().trim();
  if (!domain || domain.length > 253 || !/^[a-z0-9.-]+$/.test(domain)) return new Response(null, { status: 400 });
  if (domain === new URL(env().PLATFORM_URL).hostname) return new Response(null, { status: 200 });
  return new Response(null, { status: (await resolveStoreByHost(domain)) ? 200 : 404 });
}

export const dynamic = "force-dynamic";
