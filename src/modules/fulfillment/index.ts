/**
 * Fulfillment. Digital: entitlement per paid digital line, a downloads page
 * that mints signed links valid 15 minutes, 5 downloads per entitlement, a log
 * row per attempt, revocation on full refund. Shipping (Torod) plugs in via ShippingProvider.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { withStore } from "@/db/client";
import { digitalAsset, downloadLog, entitlement, order, orderLine, productVariant, store } from "@/db/schema";
import { signToken, verifyToken } from "@/lib/crypto";
import { env } from "@/lib/env";
import { recordTransition } from "@/lib/state";
import { queueMessage } from "../messaging";
import { storage, assertKeyInStore } from "../storage";
import { subdomainFor } from "../tenancy";

export const DOWNLOAD_LINK_TTL_MS = 15 * 60_000;
export const ORDER_ACCESS_TTL_MS = 30 * 24 * 3600_000;

export interface ShippingProvider {
  rates(input: { storeId: string; city: string; weightGrams: number }): Promise<{ carrier: string; priceHalalas: number; days: string }[]>;
  createShipment(input: { storeId: string; orderId: string }): Promise<{ trackingNumber: string; labelUrl: string }>;
  track(trackingNumber: string): Promise<{ status: "label_created" | "in_transit" | "delivered" | "returned" }>;
}

/** Token for a customer's order pages (status, downloads, receipt). */
export const orderAccessToken = (storeId: string, orderId: string) =>
  signToken({ k: "order", s: storeId, o: orderId, exp: Date.now() + ORDER_ACCESS_TTL_MS });

export function readOrderAccessToken(token: string): { storeId: string; orderId: string } | null {
  const p = verifyToken<{ k: string; s: string; o: string; exp: number }>(token);
  if (!p || p.k !== "order" || p.exp < Date.now()) return null;
  return { storeId: p.s, orderId: p.o };
}

export function storeBaseUrl(slug: string) {
  const proto = env().PLATFORM_URL.startsWith("https") ? "https" : "http";
  return `${proto}://${subdomainFor(slug)}`;
}

/**
 * Grants entitlements for a paid order and queues the delivery email.
 * Idempotent: repeated calls (duplicate webhooks, worker restarts) create one
 * entitlement per line and one email.
 */
export async function deliverDigital(storeId: string, orderId: string) {
  return withStore(storeId, async (tx) => {
    const [o] = await tx.select().from(order).where(eq(order.id, orderId)).for("update");
    if (!o || !["paid", "partially_refunded"].includes(o.status)) return { granted: 0, emailed: false };
    const lines = await tx
      .select({ line: orderLine, productId: productVariant.productId })
      .from(orderLine)
      .innerJoin(productVariant, eq(productVariant.id, orderLine.variantId))
      .where(and(eq(orderLine.orderId, orderId), eq(orderLine.productType, "digital")));
    if (lines.length === 0) return { granted: 0, emailed: false };
    const assets = await tx
      .select()
      .from(digitalAsset)
      .where(inArray(digitalAsset.productId, lines.map((l) => l.productId)));
    let granted = 0;
    for (const l of lines) {
      for (const a of assets.filter((x) => x.productId === l.productId)) {
        const rows = await tx
          .insert(entitlement)
          .values({ storeId, orderId, orderLineId: l.line.id, digitalAssetId: a.id })
          .onConflictDoNothing()
          .returning({ id: entitlement.id });
        granted += rows.length;
      }
    }
    const [s] = await tx.select().from(store).where(eq(store.id, storeId));
    const emailed = await queueMessage(tx, {
      storeId,
      channel: "email",
      to: o.contactEmail!,
      template: "digital_delivery",
      purpose: "transactional",
      vars: {
        storeName: s!.name.ar,
        orderNumber: o.number,
        maxDownloads: 5,
        downloadsUrl: `${storeBaseUrl(s!.slug)}/orders/${orderAccessToken(storeId, orderId)}`,
      },
      dedupeKey: `digital_delivery:${orderId}`,
    });
    const hasPhysical = (await tx.select({ t: orderLine.productType }).from(orderLine).where(eq(orderLine.orderId, orderId))).some(
      (l) => l.t === "physical",
    );
    if (!hasPhysical && o.fulfillmentStatus === "unfulfilled") {
      await tx.update(order).set({ fulfillmentStatus: "digital_delivered" }).where(eq(order.id, orderId));
      await recordTransition(tx, { storeId, machine: "fulfillment", entityId: orderId, from: "unfulfilled", to: "digital_delivered", reason: "entitlements_granted", source: "system" });
    }
    return { granted, emailed };
  });
}

export async function listEntitlements(storeId: string, orderId: string) {
  return withStore(storeId, (tx) =>
    tx
      .select({ e: entitlement, filename: digitalAsset.filename, sizeBytes: digitalAsset.sizeBytes })
      .from(entitlement)
      .innerJoin(digitalAsset, eq(digitalAsset.id, entitlement.digitalAssetId))
      .where(eq(entitlement.orderId, orderId)),
  );
}

/** A download link valid for 15 minutes. */
export const signDownload = (storeId: string, entitlementId: string, now = Date.now()) =>
  signToken({ k: "dl", s: storeId, e: entitlementId, exp: now + DOWNLOAD_LINK_TTL_MS });

export type DownloadResult =
  | { ok: true; filename: string; contentType: string; data: Buffer }
  | { ok: false; reason: "invalid" | "expired" | "revoked" | "exhausted" | "wrong_store" };

/**
 * Serves a file behind a signed link. `hostStoreId` is the store resolved from
 * the request host: a link for store A is refused on store B's domain.
 */
export async function download(
  token: string,
  hostStoreId: string,
  meta: { ip?: string; userAgent?: string } = {},
  now = Date.now(),
): Promise<DownloadResult> {
  const p = verifyToken<{ k: string; s: string; e: string; exp: number }>(token);
  if (!p || p.k !== "dl") return { ok: false, reason: "invalid" };
  if (p.s !== hostStoreId) return { ok: false, reason: "wrong_store" };
  const decision = await withStore(p.s, async (tx) => {
    const [e] = await tx.select().from(entitlement).where(eq(entitlement.id, p.e)).for("update");
    if (!e) return { ok: false as const, reason: "invalid" as const };
    const log = (outcome: string) =>
      tx.insert(downloadLog).values({ storeId: p.s, entitlementId: e.id, outcome, ip: meta.ip, userAgent: meta.userAgent?.slice(0, 300) });
    if (p.exp < now) {
      await log("expired");
      return { ok: false as const, reason: "expired" as const };
    }
    if (e.revokedAt) {
      await log("revoked");
      return { ok: false as const, reason: "revoked" as const };
    }
    if (e.downloadsUsed >= e.maxDownloads) {
      await log("exhausted");
      return { ok: false as const, reason: "exhausted" as const };
    }
    await tx.update(entitlement).set({ downloadsUsed: sql`${entitlement.downloadsUsed} + 1` }).where(eq(entitlement.id, e.id));
    await log("served");
    const [a] = await tx.select().from(digitalAsset).where(eq(digitalAsset.id, e.digitalAssetId));
    return { ok: true as const, asset: a! };
  });
  if (!decision.ok) return decision;
  assertKeyInStore(decision.asset.storageKey, p.s);
  const data = await storage().get("private", decision.asset.storageKey);
  return { ok: true, filename: decision.asset.filename, contentType: decision.asset.contentType, data };
}
