/** Carrier-aggregator interface (Torod first). Adding another aggregator means one adapter. */
import type { Address, PickupAddress } from "@/db/schema";

export type ShippingSecrets = {
  provider: string;
  mode: "test" | "live";
  clientId: string | null;
  clientSecret: string | null;
  webhookSecret: string | null;
  warehouseRef: string | null;
  pickup: PickupAddress;
};

export type Parcel = { weightGrams: number; valueHalalas: number; pieces: number; cashOnDeliveryHalalas?: number };
export type Destination = Address & { name: string; phone: string };

export type Rate = { rateId: string; carrier: string; priceHalalas: number; etaDays: string };
export type TrackingStatus = "label_created" | "in_transit" | "delivered" | "returned";

export interface ShippingProvider {
  readonly name: string;
  rates(conn: ShippingSecrets, req: { destination: Destination; parcel: Parcel }): Promise<Rate[]>;
  createShipment(
    conn: ShippingSecrets,
    req: { orderRef: string; rateId: string; destination: Destination; parcel: Parcel; description: string },
  ): Promise<{ providerRef: string; trackingNumber: string; labelUrl: string | null; carrier: string; costHalalas: number }>;
  track(conn: ShippingSecrets, ref: { trackingNumber: string; providerRef: string | null }, now?: number): Promise<{ status: TrackingStatus }>;
  cancel(conn: ShippingSecrets, ref: { trackingNumber: string; providerRef: string | null }): Promise<void>;
  /** Returns null when the webhook does not verify. */
  verifyWebhook(conn: ShippingSecrets, rawBody: string, headers: Headers): { eventId: string; trackingNumber: string; status: TrackingStatus } | null;
}
