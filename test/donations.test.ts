/** Task 10 acceptance: sandbox donation flow, activation gate, report matches receipts. */
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { platformDb, withStore } from "@/db/client";
import { campaign, donation, outboundMessage, storeDomain } from "@/db/schema";
import {
  activateCampaign,
  addCharityDocument,
  campaignReport,
  canActivateCampaign,
  createCampaign,
  createDonation,
  issueReceipt,
  reportToCsv,
  submitForReview,
  sweepCampaigns,
} from "@/modules/donations";
import { quote } from "@/modules/checkout";
import { handleWebhook, refundOrder, sandbox, startPayment } from "@/modules/payments";
import { makeStore, uid, WEBHOOK_SECRET } from "./helpers";

const day = 86400_000;

async function charity(paymentMode: "test" | "live" = "test") {
  const C = await makeStore("charity", { paymentMode });
  const c = await createCampaign(C.actor, {
    slug: `well-${uid()}`,
    title: { ar: "سقيا الماء" },
    purpose: "حفر بئر",
    beneficiaries: "قرية في جازان",
    goalHalalas: 5_000_000,
    suggestedAmounts: [5000, 10000, 50000],
    licenseNumber: "LIC-2026-001",
    licensingAuthority: "المركز الوطني لتنمية القطاع غير الربحي",
    approvedIban: "SA0380000000608010167519",
    startsAt: new Date(Date.now() - day),
    endsAt: new Date(Date.now() + 30 * day),
  });
  return { ...C, campaign: c };
}

async function donate(storeId: string, slug: string, amount: number, extra: Partial<{ anonymous: boolean; name: string }> = {}) {
  const d = await createDonation(storeId, { campaignSlug: slug, amountHalalas: amount, phone: "0551112222", name: extra.name ?? "محمد", anonymous: extra.anonymous ?? false }, `don-${uid()}`);
  const pay = await startPayment(storeId, d.orderId, { successUrl: "http://x", backUrl: "http://x" });
  const inv = pay.redirectUrl.split("/").pop()!;
  await sandbox.pay(inv, "paid");
  await handleWebhook(storeId, "moyasar", await sandbox.webhookBody(inv, { secretToken: WEBHOOK_SECRET }), new Headers());
  await issueReceipt(storeId, d.orderId);
  return d;
}

async function meetAllConditions(C: Awaited<ReturnType<typeof charity>>) {
  await addCharityDocument(C.actor, { type: "charity_license", number: "C-1", issuedAt: new Date(Date.now() - 100 * day), expiresAt: new Date(Date.now() + 300 * day) });
  await addCharityDocument(C.actor, { type: "campaign_license", campaignId: C.campaign.id, number: "LIC-2026-001", issuedAt: new Date(Date.now() - day), expiresAt: new Date(Date.now() + 20 * day) });
  await addCharityDocument(C.actor, { type: "authority_approval", number: "A-11", issuedAt: new Date(Date.now() - day), expiresAt: new Date(Date.now() + 365 * day) });
  await platformDb().insert(storeDomain).values({ storeId: C.store.id, hostname: `give-${uid()}.org.sa`, kind: "custom", verifiedAt: new Date() });
}

describe("donations (sandbox)", () => {
  it("a test donation is received, gets a receipt, and the report is exported", async () => {
    const C = await charity();
    const d = await donate(C.store.id, C.campaign.slug, 10000);
    const [row] = await withStore(C.store.id, (tx) => tx.select().from(donation).where(eq(donation.orderId, d.orderId)));
    expect(row!.sandbox).toBe(true);
    expect(row!.receiptNumber).toMatch(/^TEST-\d{4}-\d+$/);
    expect(row!.licenseNumber).toBe("LIC-2026-001");
    // Receipt is issued once even if the job runs again.
    expect(await issueReceipt(C.store.id, d.orderId)).toBe(row!.receiptNumber);
    const msgs = await withStore(C.store.id, (tx) => tx.select().from(outboundMessage).where(eq(outboundMessage.template, "donation_receipt")));
    expect(msgs).toHaveLength(1);
    const report = await campaignReport(C.actor, C.campaign.id);
    expect(report.totals).toEqual({ count: 1, grossHalalas: 10000, refundedHalalas: 0, netHalalas: 10000 });
    expect(reportToCsv(report)).toContain(row!.receiptNumber!);
  });

  it("the report matches the sum of receipts, with anonymity and refunds", async () => {
    const C = await charity();
    await donate(C.store.id, C.campaign.slug, 5000);
    await donate(C.store.id, C.campaign.slug, 10000, { anonymous: true, name: "سري" });
    const third = await donate(C.store.id, C.campaign.slug, 50000);
    await refundOrder(C.actor, third.orderId, { amountHalalas: 50000, idempotencyKey: `r-${uid()}` });
    const report = await campaignReport(C.actor, C.campaign.id);
    const receipts = await withStore(C.store.id, (tx) => tx.select().from(donation).where(eq(donation.campaignId, C.campaign.id)));
    expect(receipts.filter((r) => r.receiptNumber)).toHaveLength(3);
    expect(report.totals.grossHalalas).toBe(report.rows.reduce((s, r) => s + r.amountHalalas, 0));
    expect(report.totals).toEqual({ count: 3, grossHalalas: 65000, refundedHalalas: 50000, netHalalas: 15000 });
    expect(report.rows.find((r) => r.amountHalalas === 10000)!.donor).toBe("فاعل خير");
    expect(JSON.stringify(report)).not.toContain("سري");
  });

  it("a donation never enters a cart", async () => {
    const C = await charity();
    await expect(quote(C.store.id, [{ variantId: C.campaign.id, quantity: 1 }])).rejects.toThrow(/لا يقبل سلة/);
  });

  it("before activation, donations require test-mode payment keys", async () => {
    const C = await charity("live");
    await expect(
      createDonation(C.store.id, { campaignSlug: C.campaign.slug, amountHalalas: 1000, phone: "0551112222" }, `don-${uid()}`),
    ).rejects.toThrow(/بيئة الاختبار/);
  });

  it("activation is refused while any condition is missing", async () => {
    const C = await charity();
    const gate = await canActivateCampaign(C.store.id, C.campaign.id);
    expect(gate.ok).toBe(false);
    expect(gate.checks.filter((c) => !c.ok).map((c) => c.key)).toEqual([
      "charity_license",
      "campaign_license",
      "sa_domain",
      "live_payment_account",
      "authority_approval",
      "live_test_refund",
    ]);
    await expect(activateCampaign(C.owner.id, C.store.id, C.campaign.id)).rejects.toThrow(/الشروط الناقصة/);
  });

  it("refused with an expired document or a non-.sa domain", async () => {
    const C = await charity();
    await meetAllConditions(C);
    await addCharityDocument(C.actor, { type: "charity_license", number: "old", issuedAt: new Date(Date.now() - 400 * day), expiresAt: new Date(Date.now() - day) });
    // Evaluate one year ahead: the charity licence (300 days) has expired by then.
    const later = await canActivateCampaign(C.store.id, C.campaign.id, new Date(Date.now() + 320 * day));
    expect(later.checks.find((c) => c.key === "charity_license")!.ok).toBe(false);

    const D = await charity();
    await platformDb().insert(storeDomain).values({ storeId: D.store.id, hostname: `give-${uid()}.com`, kind: "custom", verifiedAt: new Date() });
    const g = await canActivateCampaign(D.store.id, D.campaign.id);
    expect(g.checks.find((c) => c.key === "sa_domain")!.ok).toBe(false);
  });

  it("accepted when every condition holds; suspended automatically when a document expires", async () => {
    const C = await charity();
    await meetAllConditions(C);
    // Live payment account + a live test donation refunded (simulated: refund a test donation,
    // then mark the connection and the attempt live; live keys never reach the sandbox).
    const d = await donate(C.store.id, C.campaign.slug, 100);
    await refundOrder(C.actor, d.orderId, { amountHalalas: 100, idempotencyKey: `r-${uid()}` });
    await withStore(C.store.id, async (tx) => {
      const { paymentConnection, paymentAttempt } = await import("@/db/schema");
      await tx.update(paymentConnection).set({ mode: "live" });
      await tx.update(paymentAttempt).set({ mode: "live" }).where(eq(paymentAttempt.orderId, d.orderId));
    });
    const gate = await canActivateCampaign(C.store.id, C.campaign.id);
    expect(gate.checks.filter((c) => !c.ok)).toEqual([]);
    await submitForReview(C.actor, C.campaign.id);
    await activateCampaign(C.owner.id, C.store.id, C.campaign.id);
    const status = async () => (await withStore(C.store.id, (tx) => tx.select().from(campaign).where(eq(campaign.id, C.campaign.id))))[0]!.status;
    expect(await status()).toBe("live");
    expect(await sweepCampaigns()).toEqual([]);
    // 21 days later the campaign licence has expired (the campaign itself runs 30 days).
    const changed = await sweepCampaigns(new Date(Date.now() + 21 * day));
    expect(changed).toContainEqual({ id: C.campaign.id, to: "suspended" });
    expect(await status()).toBe("suspended");
  });
});
