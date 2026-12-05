/**
 * Sandbox carrier aggregator for development and tests: two carriers, prices
 * by distance band and weight, labels, and tracking that advances with time
 * (label → in transit after 1 h → delivered after 24 h).
 */
import { randomUUID } from "node:crypto";
import { safeEqual } from "@/lib/crypto";
import type { ShippingProvider, TrackingStatus } from "./provider";

const CARRIERS = [
  { code: "smsa", name: "سمسا (تجريبي)", base: 2000, etaSame: "1-2", etaOther: "2-4" },
  { code: "aramex", name: "أرامكس (تجريبي)", base: 2300, etaSame: "1", etaOther: "2-3" },
];

const sameCity = (a?: string, b?: string) => !!a && !!b && a.trim() === b.trim();

export const sandboxCarrier: ShippingProvider = {
  name: "sandbox",

  async rates(conn, { destination, parcel }) {
    const local = sameCity(conn.pickup.city, destination.city);
    const extraKg = Math.max(0, Math.ceil(parcel.weightGrams / 1000) - 1);
    return CARRIERS.map((c) => ({
      rateId: `${c.code}:${local ? "local" : "national"}`,
      carrier: c.name,
      priceHalalas: c.base + (local ? 0 : 700) + extraKg * 300 + (parcel.cashOnDeliveryHalalas ? 900 : 0),
      etaDays: local ? c.etaSame : c.etaOther,
    }));
  },

  async createShipment(conn, req) {
    const rates = await this.rates(conn, req);
    const rate = rates.find((r) => r.rateId === req.rateId);
    if (!rate) throw new Error("sandbox: unknown rate");
    const created = Date.now();
    const trackingNumber = `SBX${created}${Math.floor(Math.random() * 1000).toString().padStart(3, "0")}`;
    return { providerRef: `sbx_ship_${randomUUID()}`, trackingNumber, labelUrl: null, carrier: rate.carrier, costHalalas: rate.priceHalalas };
  },

  async track(_conn, ref, now = Date.now()) {
    const created = Number(ref.trackingNumber.slice(3, 16));
    const age = now - created;
    const status: TrackingStatus = age >= 24 * 3600_000 ? "delivered" : age >= 3600_000 ? "in_transit" : "label_created";
    return { status };
  },

  async cancel() {},

  verifyWebhook(conn, rawBody, headers) {
    const secret = headers.get("x-webhook-secret");
    if (!conn.webhookSecret || !secret || !safeEqual(secret, conn.webhookSecret)) return null;
    try {
      const b = JSON.parse(rawBody) as { event_id?: string; tracking_number?: string; status?: string };
      const allowed: TrackingStatus[] = ["label_created", "in_transit", "delivered", "returned"];
      if (!b.event_id || !b.tracking_number || !allowed.includes(b.status as TrackingStatus)) return null;
      return { eventId: b.event_id, trackingNumber: b.tracking_number, status: b.status as TrackingStatus };
    } catch {
      return null;
    }
  },
};
