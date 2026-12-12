/** Job handlers, separate from the pg-boss wiring so they can be tested directly. */
import { and, eq, lt } from "drizzle-orm";
import { platformDb } from "@/db/client";
import { order } from "@/db/schema";
import { expireOrder } from "@/modules/checkout";
import { processImage } from "@/modules/catalog";
import { sweepCampaigns, issueReceipt } from "@/modules/donations";
import { deliverDigital } from "@/modules/fulfillment";
import { deliverMessage } from "@/modules/messaging";
import { queueOrderMessages, type OrderEvent } from "@/modules/messaging/order-events";
import { resolveAttempt } from "@/modules/payments";
import { pollShipments } from "@/modules/shipping";
import { otpFallback } from "@/modules/otp";

export const handlers = {
  "expire-reservation": async (d: { storeId: string; orderId: string }) => expireOrder(d.storeId, d.orderId),
  "resolve-payment": async (d: { storeId: string; attemptId: string }) => resolveAttempt(d.storeId, d.attemptId),
  "deliver-digital": async (d: { storeId: string; orderId: string }) => deliverDigital(d.storeId, d.orderId),
  "send-message": async (d: { storeId: string; kind: "outbound" | "donation_receipt" | "order_event"; messageId?: string; orderId?: string; event?: OrderEvent }) =>
    d.kind === "outbound"
      ? deliverMessage(d.storeId, d.messageId!)
      : d.kind === "order_event"
        ? queueOrderMessages(d.storeId, d.orderId!, d.event!)
        : issueReceipt(d.storeId, d.orderId!),
  "process-image": async (d: { storeId: string; imageId: string }) => processImage(d.storeId, d.imageId),
  "otp-fallback": async (d: { storeId: string; challengeId: string }) => otpFallback(d.storeId, d.challengeId),
  sweep: async () => {
    // Safety net for expiry jobs that were lost: cross-store scan (platform role), then per-store work.
    const due = await platformDb()
      .select({ id: order.id, storeId: order.storeId })
      .from(order)
      .where(and(eq(order.status, "pending_payment"), lt(order.reservationExpiresAt, new Date())))
      .limit(500);
    for (const o of due) await expireOrder(o.storeId, o.id);
    const campaigns = await sweepCampaigns();
    const shipments = await pollShipments();
    return { expired: due.length, campaigns: campaigns.length, shipments };
  },
} as const;
