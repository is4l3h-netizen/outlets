/** Simplified tax invoice with the ZATCA QR (TLV tags 1-5). */
import { describe, expect, it } from "vitest";
import { createOrder } from "@/modules/checkout";
import { handleWebhook, sandbox, startPayment } from "@/modules/payments";
import { buildInvoice, decodeZatcaQr, zatcaQrPayload } from "@/modules/invoice";
import { saveStoreLegal } from "@/modules/legal";
import { checkoutBase, makePhysical, makeStore, uid, WEBHOOK_SECRET } from "./helpers";

async function paid(vat = true) {
  const S = await makeStore();
  if (vat) await saveStoreLegal(S.actor, { legalName: "مؤسسة الاختبار", crNumber: "1010123456", vatNumber: "310123456700003" });
  const p = await makePhysical(S.actor, 5, 11500);
  const o = await createOrder(S.store.id, { ...checkoutBase, cart: [{ variantId: p.variants[0]!.id, quantity: 2 }, { variantId: p.variants[1]!.id, quantity: 1 }] }, `k-${uid()}`);
  const before = await buildInvoice(S.store.id, o.orderId);
  const pay = await startPayment(S.store.id, o.orderId, { successUrl: "http://x", backUrl: "http://x" });
  const invoice = pay.redirectUrl.split("/").pop()!;
  await sandbox.pay(invoice, "paid");
  await handleWebhook(S.store.id, "moyasar", await sandbox.webhookBody(invoice, { secretToken: WEBHOOK_SECRET }), new Headers());
  return { ...S, o, before };
}

describe("tax invoice", () => {
  it("encodes the ZATCA TLV payload: tag, UTF-8 byte length, value for tags 1-5", () => {
    const b64 = zatcaQrPayload({ sellerName: "Bobs Records", vatNumber: "310122393500003", timestamp: new Date("2022-04-25T15:30:00Z"), totalHalalas: 100000, vatHalalas: 15000 });
    const tlv = (t: number, v: string) => Buffer.concat([Buffer.from([t, Buffer.byteLength(v)]), Buffer.from(v)]);
    const expected = Buffer.concat([tlv(1, "Bobs Records"), tlv(2, "310122393500003"), tlv(3, "2022-04-25T15:30:00Z"), tlv(4, "1000.00"), tlv(5, "150.00")]);
    expect(b64).toBe(expected.toString("base64"));
    // Arabic names count bytes, not characters.
    expect(Buffer.from(zatcaQrPayload({ sellerName: "متجر", vatNumber: "3", timestamp: new Date(), totalHalalas: 1, vatHalalas: 0 }), "base64")[1]).toBe(8);
    expect(decodeZatcaQr(zatcaQrPayload({ sellerName: "متجر صالح", vatNumber: "310122393500003", timestamp: new Date(), totalHalalas: 1, vatHalalas: 0 }))[0]).toBe("متجر صالح");
  });

  it("no invoice before payment; after payment lines add up to the order and the QR carries the totals", async () => {
    const { store, o, before } = await paid();
    expect(before).toBeNull();
    const inv = (await buildInvoice(store.id, o.orderId))!;
    expect(inv.kind).toBe("tax");
    expect(inv.number).toBe(`INV-${o.number}`);
    expect(inv.lines.reduce((s, l) => s + l.totalHalalas, 0)).toBe(inv.totalHalalas);
    expect(inv.lines.reduce((s, l) => s + l.vatHalalas, 0)).toBe(inv.vatHalalas);
    expect(inv.totalExVatHalalas + inv.vatHalalas).toBe(inv.totalHalalas);
    const tags = decodeZatcaQr(inv.qrPayload!);
    expect(tags).toEqual(["مؤسسة الاختبار", "310123456700003", inv.issuedAt.toISOString().replace(/\.\d{3}Z$/, "Z"), (inv.totalHalalas / 100).toFixed(2), (inv.vatHalalas / 100).toFixed(2)]);
    expect(inv.qrSvg).toContain("<svg");
    expect(inv.lines.some((l) => l.description === "التوصيل")).toBe(true);
  });

  it("a store without a VAT number gets a receipt without QR", async () => {
    const { store, o } = await paid(false);
    const inv = (await buildInvoice(store.id, o.orderId))!;
    expect([inv.kind, inv.qrPayload]).toEqual(["receipt", null]);
  });
});
