import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import { headers } from "next/headers";
import { customDomainOf, getStore, resolveStoreByHost } from "@/modules/tenancy";
import { storeBaseUrl } from "@/modules/fulfillment";
import { STORE_BASE_HEADER, STORE_PATH_HEADER } from "@/modules/tenancy/slugs";

/** Resolves the store for a storefront request from the rewritten host segment. */
export const storeForHost = cache(async (hostParam: string) => {
  const host = decodeURIComponent(hostParam);
  const id = await resolveStoreByHost(host);
  if (!id) notFound();
  const store = await getStore(id);
  if (!store) notFound();
  // A store with its own domain (charities must collect on their .sa domain) is not served under the platform path.
  if (await storeBase()) {
    const domain = await customDomainOf(store.id);
    if (domain) redirect(`https://${domain}${(await headers()).get(STORE_PATH_HEADER) ?? "/"}`);
  }
  return { store, host, baseUrl: storeBaseUrl(store.slug) };
});

/**
 * Public base path of the current store: "/<slug>" on the platform host
 * (ec.outlets.sa/<slug>), "" on a custom domain. Set by the proxy.
 */
export async function storeBase() {
  const b = (await headers()).get(STORE_BASE_HEADER) ?? "";
  return /^\/[a-z0-9-]+$/.test(b) ? b : "";
}

/** A store-relative path ("/p/x", "/") as the browser must request it. */
export async function storePath(path: string) {
  const base = await storeBase();
  return path === "/" ? base || "/" : `${base}${path}`;
}

/**
 * The public base URL of the current store, without a trailing slash:
 * https://ec.outlets.sa/<slug> or https://<custom domain>. Append "/p/x" etc.
 */
export async function requestOrigin() {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.includes("localhost") ? "http" : "https");
  return `${proto}://${host}${await storeBase()}`;
}

export async function clientIp() {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? h.get("x-real-ip") ?? undefined;
}
