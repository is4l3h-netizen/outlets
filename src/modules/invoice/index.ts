/**
 * Simplified tax invoice (فاتورة ضريبية مبسطة) for B2C orders, with the ZATCA
 * QR code (TLV, base64): seller name, VAT number, time, total with VAT, VAT.
 * Issued once an order is paid (for cash on delivery: once the cash is collected).
 * Stores without a VAT number get a plain receipt instead.
 *
 * Phase 2 (Fatoora integration: signed XML reported to ZATCA) needs each store's
 * own ZATCA onboarding (CSID) and is not part of this module.
 */
import { eq } from "drizzle-orm";
import QRCode from "qrcode";
import { withStore } from "@/db/client";
import { order, orderLine, store } from "@/db/schema";
import { vatIncluded } from "@/lib/money";

const INVOICED = ["paid", "partially_refunded", "refunded"];

/** ZATCA QR payload: tags 1-5 as Tag-Length-Value (UTF-8 bytes), base64-encoded. */
export function zatcaQrPayload(f: { sellerName: string; vatNumber: string; timestamp: Date; totalHalalas: number; vatHalalas: number }) {
  const values = [f.sellerName, f.vatNumber, f.timestamp.toISOString().replace(/\.\d{3}Z$/, "Z"), (f.totalHalalas / 100).toFixed(2), (f.vatHalalas / 100).toFixed(2)];
  const parts = values.map((v, i) => {
    const bytes = Buffer.from(v, "utf8");
    if (bytes.length > 255) throw new Error(`QR field ${i + 1} too long`);
    return Buffer.concat([Buffer.from([i + 1, bytes.length]), bytes]);
  });
  return Buffer.concat(parts).toString("base64");
}

/** Reads a TLV payload back (used by tests and support tooling). */
export function decodeZatcaQr(b64: string): string[] {
  const buf = Buffer.from(b64, "base64");
  const out: string[] = [];
  for (let i = 0; i < buf.length; ) {
    const len = buf[i + 1]!;
    out.push(buf.subarray(i + 2, i + 2 + len).toString("utf8"));
    i += 2 + len;
  }
  return out;
}

export type InvoiceLine = { description: string; quantity: number; unitExVatHalalas: number; vatHalalas: number; totalHalalas: number };

export type Invoice = {
  kind: "tax" | "receipt";
  number: string;
  issuedAt: Date;
  seller: { name: string; vatNumber: string | null; crNumber?: string; address?: string };
  buyer: { name: string | null; phone: string | null };
  lines: InvoiceLine[];
  totalExVatHalalas: number;
  vatHalalas: number;
  totalHalalas: number;
  vatRatePercent: number;
  refundedHalalas: number;
  paymentMethod: "online" | "cod";
  qrPayload: string | null;
  qrSvg: string | null;
};

/** Spreads the order's VAT over its lines so the lines add up exactly to the stored total. */
function splitVat(amounts: number[], rateBp: number, totalVat: number) {
  const vats = amounts.map((a) => vatIncluded(a, rateBp));
  const diff = totalVat - vats.reduce((s, v) => s + v, 0);
  if (diff !== 0 && vats.length) {
    const i = amounts.indexOf(Math.max(...amounts));
    vats[i]! += diff;
  }
  return vats;
}

export async function buildInvoice(storeId: string, orderId: string): Promise<Invoice | null> {
  const data = await withStore(storeId, async (tx) => {
    const [row] = await tx.select({ o: order, s: store }).from(order).innerJoin(store, eq(store.id, order.storeId)).where(eq(order.id, orderId));
    if (!row) return null;
    const lines = await tx.select().from(orderLine).where(eq(orderLine.orderId, orderId));
    return { ...row, lines };
  });
  if (!data || data.o.kind !== "purchase" || !INVOICED.includes(data.o.status) || !data.o.paidAt) return null;
  const { o, s } = data;
  const raw = [
    ...data.lines.map((l) => ({ description: l.title.ar, quantity: l.quantity, total: l.lineTotalHalalas })),
    ...(o.shippingHalalas > 0 ? [{ description: "التوصيل", quantity: 1, total: o.shippingHalalas }] : []),
    ...(o.codFeeHalalas > 0 ? [{ description: "رسوم الدفع عند الاستلام", quantity: 1, total: o.codFeeHalalas }] : []),
  ];
  const vats = splitVat(raw.map((r) => r.total), s.vatRateBp, o.vatHalalas);
  const lines: InvoiceLine[] = raw.map((r, i) => ({
    description: r.description,
    quantity: r.quantity,
    vatHalalas: vats[i]!,
    totalHalalas: r.total,
    unitExVatHalalas: Math.round((r.total - vats[i]!) / r.quantity),
  }));
  const sellerName = s.legal.legalName || s.name.ar;
  const tax = Boolean(s.vatNumber);
  const qrPayload = tax
    ? zatcaQrPayload({ sellerName, vatNumber: s.vatNumber!, timestamp: o.paidAt!, totalHalalas: o.totalHalalas, vatHalalas: o.vatHalalas })
    : null;
  return {
    kind: tax ? "tax" : "receipt",
    number: `INV-${o.number}`,
    issuedAt: o.paidAt!,
    seller: { name: sellerName, vatNumber: s.vatNumber, crNumber: s.legal.crNumber, address: s.legal.address },
    buyer: { name: o.contactName, phone: o.contactPhone },
    lines,
    totalExVatHalalas: o.totalHalalas - o.vatHalalas,
    vatHalalas: o.vatHalalas,
    totalHalalas: o.totalHalalas,
    vatRatePercent: s.vatRateBp / 100,
    refundedHalalas: o.refundedHalalas,
    paymentMethod: o.paymentMethod,
    qrPayload,
    qrSvg: qrPayload ? await QRCode.toString(qrPayload, { type: "svg", errorCorrectionLevel: "M", margin: 1 }) : null,
  };
}
