/**
 * Store analytics: GA4 and Meta Pixel IDs per store, and the e-commerce
 * events the storefront sends (view_item, begin_checkout, purchase).
 *
 * Nothing loads before the visitor accepts the consent banner; the choice is
 * kept in a first-party cookie. Purchase events carry the order number as the
 * transaction/event id so a later server-side feed can be de-duplicated.
 */
import { eq } from "drizzle-orm";
import { z } from "zod";
import { withStore } from "@/db/client";
import { store, type StoreAnalytics } from "@/db/schema";
import { assertPermission } from "../auth";
import type { Actor } from "../catalog";
import { audit } from "../tenancy";

export { CONSENT_COOKIE } from "./events";

const blankToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : typeof v === "string" ? v.trim() : v);

const input = z.object({
  ga4Id: z.preprocess(blankToUndefined, z.string().regex(/^G-[A-Z0-9]{4,15}$/i, "معرّف GA4 يبدأ بـ G- مثل G-AB12CD34EF").transform((s) => s.toUpperCase()).optional()),
  metaPixelId: z.preprocess(blankToUndefined, z.string().regex(/^\d{10,20}$/, "معرّف بكسل ميتا أرقام فقط (15 أو 16 رقمًا عادةً)").optional()),
});

export async function getAnalytics(storeId: string): Promise<StoreAnalytics> {
  const [s] = await withStore(storeId, (tx) => tx.select({ a: store.analytics }).from(store).where(eq(store.id, storeId)));
  return s?.a ?? {};
}

export async function saveAnalytics(actor: Actor, raw: { ga4Id?: string; metaPixelId?: string }) {
  assertPermission(actor, "marketing.manage");
  const a = input.parse(raw);
  const clean: StoreAnalytics = {};
  if (a.ga4Id) clean.ga4Id = a.ga4Id;
  if (a.metaPixelId) clean.metaPixelId = a.metaPixelId;
  await withStore(actor.storeId, async (tx) => {
    await tx.update(store).set({ analytics: clean }).where(eq(store.id, actor.storeId));
    await audit(tx, actor.storeId, actor.accountId, "analytics.saved", actor.storeId, clean);
  });
  return clean;
}

export { ga4Params, metaEvent, type AnalyticsEvent, type AnalyticsItem } from "./events";
