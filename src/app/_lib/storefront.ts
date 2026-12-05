import { cache } from "react";
import { notFound } from "next/navigation";
import { headers } from "next/headers";
import { getStore, resolveStoreByHost } from "@/modules/tenancy";
import { storeBaseUrl } from "@/modules/fulfillment";

/** Resolves the store for a storefront request from the rewritten host segment. */
export const storeForHost = cache(async (hostParam: string) => {
  const host = decodeURIComponent(hostParam);
  const id = await resolveStoreByHost(host);
  if (!id) notFound();
  const store = await getStore(id);
  if (!store) notFound();
  return { store, host, baseUrl: storeBaseUrl(store.slug) };
});

/** The public origin of the current storefront request (works for custom domains too). */
export async function requestOrigin() {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.includes("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

export async function clientIp() {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? h.get("x-real-ip") ?? undefined;
}
