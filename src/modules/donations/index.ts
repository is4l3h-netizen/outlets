/**
 * Donations, fully built but sandbox-only until a licensed charity meets every
 * activation condition (plan §2). A donation is an order of kind "donation"
 * (reusing payments and reconciliation) plus a donation row with the licence
 * snapshot, anonymity choice and receipt number. Donations never enter a cart.
 */
import { and, asc, eq, gt, inArray } from "drizzle-orm";
import { z } from "zod";
import { withStore, platformDb } from "@/db/client";
import { campaign, charityDocument, donation, order, paymentAttempt, paymentConnection, refund, store, storeDomain } from "@/db/schema";
import { randomToken, sha256 } from "@/lib/crypto";
import { AppError, notFound } from "@/lib/errors";
import { formatSar } from "@/lib/money";
import { recordTransition } from "@/lib/state";
import { assertPermission } from "../auth";
import type { Actor } from "../catalog";
import { isUniqueViolation, nextOrderNumber, normalizePhone, upsertCustomer } from "../checkout";
import { queueMessage } from "../messaging";
import { audit } from "../tenancy";
import { orderAccessToken, storeBaseUrl } from "../fulfillment";

const i18n = z.object({ ar: z.string().min(1), en: z.string().optional() });

export const campaignInput = z.object({
  slug: z.string().regex(/^[a-z0-9-]+$/),
  title: i18n,
  description: z.object({ ar: z.string(), en: z.string().optional() }).default({ ar: "" }),
  purpose: z.string().min(3),
  beneficiaries: z.string().min(3),
  goalHalalas: z.number().int().positive(),
  suggestedAmounts: z.array(z.number().int().positive()).min(1).max(6),
  licenseNumber: z.string().optional(),
  licensingAuthority: z.string().optional(),
  approvedIban: z.string().regex(/^SA\d{22}$/, "رقم الآيبان السعودي غير صحيح").optional(),
  startsAt: z.coerce.date(),
  endsAt: z.coerce.date(),
});

export async function createCampaign(actor: Actor, raw: z.input<typeof campaignInput>) {
  assertPermission(actor, "campaigns.manage");
  const input = campaignInput.parse(raw);
  if (input.endsAt <= input.startsAt) throw new AppError("bad_dates", "تاريخ نهاية الحملة يجب أن يكون بعد بدايتها");
  return withStore(actor.storeId, async (tx) => {
    const [s] = await tx.select().from(store).where(eq(store.id, actor.storeId));
    if (s?.kind !== "charity") throw new AppError("not_charity", "الحملات متاحة لمتاجر الجمعيات فقط");
    const [c] = await tx.insert(campaign).values({ storeId: actor.storeId, ...input }).returning();
    await recordTransition(tx, { storeId: actor.storeId, machine: "campaign", entityId: c!.id, from: null, to: "sandbox_only", reason: "created", source: `user:${actor.accountId}` });
    await audit(tx, actor.storeId, actor.accountId, "campaign.created", c!.id);
    return c!;
  });
}

export async function addCharityDocument(
  actor: Actor,
  input: { campaignId?: string; type: "charity_license" | "campaign_license" | "authority_approval"; number: string; issuedAt: Date; expiresAt: Date; storageKey?: string },
) {
  assertPermission(actor, "campaigns.manage");
  return withStore(actor.storeId, async (tx) => {
    const [d] = await tx.insert(charityDocument).values({ storeId: actor.storeId, ...input }).returning();
    await audit(tx, actor.storeId, actor.accountId, "charity_document.added", d!.id, { type: input.type, expiresAt: input.expiresAt });
    return d!;
  });
}

export type ActivationCheck = { key: string; label: string; ok: boolean };

/**
 * The activation gate from plan §2, evaluated from data. Every condition must
 * hold before a campaign can receive real donations.
 */
export async function canActivateCampaign(storeId: string, campaignId: string, now = new Date()) {
  return withStore(storeId, async (tx) => {
    const [c] = await tx.select().from(campaign).where(eq(campaign.id, campaignId));
    if (!c) throw notFound("الحملة");
    const docs = await tx.select().from(charityDocument).where(gt(charityDocument.expiresAt, now));
    const domains = await tx.select().from(storeDomain).where(eq(storeDomain.kind, "custom"));
    const [conn] = await tx.select().from(paymentConnection).where(eq(paymentConnection.active, true));
    const liveRefund = await tx
      .select({ id: refund.id })
      .from(refund)
      .innerJoin(paymentAttempt, eq(paymentAttempt.id, refund.attemptId))
      .innerJoin(donation, eq(donation.orderId, refund.orderId))
      .where(and(eq(paymentAttempt.mode, "live"), eq(refund.status, "succeeded"), eq(donation.campaignId, campaignId)));

    const checks: ActivationCheck[] = [
      { key: "charity_license", label: "ترخيص الجمعية ساري ومرفوع", ok: docs.some((d) => d.type === "charity_license") },
      {
        key: "campaign_license",
        label: "قرار ترخيص الحملة ساري ويذكر الغرض والمستفيدين والحساب والمدة",
        ok:
          docs.some((d) => d.type === "campaign_license" && d.campaignId === campaignId) &&
          !!c.licenseNumber && !!c.approvedIban && !!c.purpose && !!c.beneficiaries,
      },
      {
        key: "sa_domain",
        label: "نطاق .sa للجمعية مربوط ويعمل",
        ok: domains.some((d) => d.hostname.endsWith(".sa") && d.verifiedAt != null),
      },
      { key: "live_payment_account", label: "حساب الجمعية لدى مزود الدفع مفعّل باسمها (وضع التشغيل)", ok: conn?.mode === "live" && !!conn.providerAccountId },
      { key: "authority_approval", label: "موافقة الجهة المرخِّصة على التعاقد مع المنصة (م11)", ok: docs.some((d) => d.type === "authority_approval") },
      { key: "live_test_refund", label: "تبرع اختباري واسترداد ناجحان على الحساب الفعلي", ok: liveRefund.length > 0 },
      { key: "dates", label: "الحملة ضمن مدتها", ok: c.startsAt <= now && c.endsAt > now },
    ];
    return { ok: checks.every((x) => x.ok), checks };
  });
}

export async function submitForReview(actor: Actor, campaignId: string) {
  assertPermission(actor, "campaigns.manage");
  return withStore(actor.storeId, async (tx) => {
    const [c] = await tx.select().from(campaign).where(eq(campaign.id, campaignId)).for("update");
    if (!c) throw notFound("الحملة");
    await recordTransition(tx, { storeId: actor.storeId, machine: "campaign", entityId: c.id, from: c.status, to: "pending_review", reason: "documents_uploaded", source: `user:${actor.accountId}` });
    await tx.update(campaign).set({ status: "pending_review" }).where(eq(campaign.id, c.id));
  });
}

/** Platform admin approves; refused unless every activation check passes. */
export async function activateCampaign(adminAccountId: string, storeId: string, campaignId: string, now = new Date()) {
  const gate = await canActivateCampaign(storeId, campaignId, now);
  if (!gate.ok) {
    const missing = gate.checks.filter((c) => !c.ok).map((c) => c.label);
    throw new AppError("activation_blocked", `لا يمكن التفعيل، الشروط الناقصة: ${missing.join("، ")}`, 409);
  }
  return withStore(storeId, async (tx) => {
    const [c] = await tx.select().from(campaign).where(eq(campaign.id, campaignId)).for("update");
    await recordTransition(tx, { storeId, machine: "campaign", entityId: campaignId, from: c!.status, to: "live", reason: "all_conditions_met", source: `admin:${adminAccountId}` });
    await tx.update(campaign).set({ status: "live" }).where(eq(campaign.id, campaignId));
    await audit(tx, storeId, adminAccountId, "campaign.activated", campaignId);
  });
}

/** Worker sweep: suspends live campaigns whose documents expired, closes ended ones. */
export async function sweepCampaigns(now = new Date()) {
  const live = await platformDb().select({ id: campaign.id, storeId: campaign.storeId }).from(campaign).where(eq(campaign.status, "live"));
  const changed: { id: string; to: string }[] = [];
  for (const c of live) {
    const gate = await canActivateCampaign(c.storeId, c.id, now);
    const docsOk = gate.checks.filter((x) => ["charity_license", "campaign_license", "authority_approval"].includes(x.key)).every((x) => x.ok);
    const ended = !gate.checks.find((x) => x.key === "dates")!.ok;
    if (docsOk && !ended) continue;
    const to = ended ? "closed" : "suspended";
    await withStore(c.storeId, async (tx) => {
      await recordTransition(tx, { storeId: c.storeId, machine: "campaign", entityId: c.id, from: "live", to, reason: ended ? "ended" : "document_expired", source: "system" });
      await tx.update(campaign).set({ status: to }).where(eq(campaign.id, c.id));
      await audit(tx, c.storeId, null, `campaign.${to}`, c.id);
    });
    changed.push({ id: c.id, to });
  }
  return changed;
}

export async function getCampaignBySlug(storeId: string, slug: string) {
  return withStore(storeId, async (tx) => {
    const [c] = await tx.select().from(campaign).where(eq(campaign.slug, slug));
    if (!c) return null;
    const paid = await tx
      .select({ total: order.totalHalalas, refunded: order.refundedHalalas })
      .from(donation)
      .innerJoin(order, eq(order.id, donation.orderId))
      .where(and(eq(donation.campaignId, c.id), inArray(order.status, ["paid", "partially_refunded"])));
    const raised = paid.reduce((s, r) => s + r.total - r.refunded, 0);
    return { ...c, raisedHalalas: raised };
  });
}

export const donateSchema = z.object({
  campaignSlug: z.string(),
  amountHalalas: z.number().int().min(100).max(10_000_000),
  phone: z.string().regex(/^(?:\+?966|0)?5\d{8}$/, "رقم الجوال غير صحيح"),
  name: z.string().max(100).optional(),
  email: z.string().email().optional(),
  anonymous: z.boolean().default(false),
});

/** Creates a donation order (no cart, no shipping, no VAT). Payment is started by the caller. */
export async function createDonation(storeId: string, raw: z.input<typeof donateSchema>, idempotencyKey: string) {
  const input = donateSchema.parse(raw);
  try {
    return await withStore(storeId, async (tx) => {
      const [existing] = await tx.select().from(order).where(eq(order.idempotencyKey, idempotencyKey));
      if (existing) return { orderId: existing.id, number: existing.number, existing: true };
      const [s] = await tx.select().from(store).where(eq(store.id, storeId));
      if (s?.kind !== "charity") throw new AppError("not_charity", "هذا المتجر لا يستقبل تبرعات");
      const [c] = await tx.select().from(campaign).where(eq(campaign.slug, input.campaignSlug));
      if (!c) throw notFound("الحملة");
      const now = new Date();
      if (!["sandbox_only", "pending_review", "live"].includes(c.status) || c.startsAt > now || c.endsAt <= now) {
        throw new AppError("campaign_closed", "الحملة لا تستقبل تبرعات حاليًا", 409);
      }
      const [conn] = await tx.select().from(paymentConnection).where(eq(paymentConnection.active, true));
      const sandbox = c.status !== "live";
      // Until activation, donations may only flow through test-mode keys.
      if (sandbox && conn?.mode !== "test") throw new AppError("sandbox_only", "الحملة في بيئة الاختبار ولا تقبل دفعًا فعليًا", 409);

      const phone = normalizePhone(input.phone);
      const cust = await upsertCustomer(tx, storeId, { phone, email: input.email, name: input.anonymous ? undefined : input.name });
      const number = await nextOrderNumber(tx, storeId);
      const [o] = await tx
        .insert(order)
        .values({
          storeId,
          number,
          kind: "donation",
          subtotalHalalas: input.amountHalalas,
          shippingHalalas: 0,
          vatHalalas: 0,
          totalHalalas: input.amountHalalas,
          customerId: cust.id,
          contactPhone: phone,
          contactEmail: input.email,
          contactName: input.name,
          idempotencyKey,
          resumeTokenHash: sha256(randomToken()),
          resumeExpiresAt: new Date(Date.now() + 24 * 3600_000),
          fulfillmentStatus: "not_required",
        })
        .returning();
      await tx.insert(donation).values({
        storeId,
        orderId: o!.id,
        campaignId: c.id,
        licenseNumber: c.licenseNumber,
        anonymous: input.anonymous,
        donorName: input.anonymous ? null : input.name,
        sandbox,
      });
      await recordTransition(tx, { storeId, machine: "order", entityId: o!.id, from: null, to: "pending_payment", reason: "donation_created", source: "checkout" });
      return { orderId: o!.id, number, existing: false };
    });
  } catch (e) {
    if (isUniqueViolation(e, "order_store_idem")) {
      return withStore(storeId, async (tx) => {
        const [o] = await tx.select().from(order).where(eq(order.idempotencyKey, idempotencyKey));
        return { orderId: o!.id, number: o!.number, existing: true };
      });
    }
    throw e;
  }
}

/** Assigns the receipt number and sends the receipt once. Called by the worker after payment. */
export async function issueReceipt(storeId: string, orderId: string) {
  return withStore(storeId, async (tx) => {
    const [row] = await tx
      .select({ d: donation, o: order, c: campaign, s: store })
      .from(donation)
      .innerJoin(order, eq(order.id, donation.orderId))
      .innerJoin(campaign, eq(campaign.id, donation.campaignId))
      .innerJoin(store, eq(store.id, donation.storeId))
      .where(eq(donation.orderId, orderId))
      .for("update", { of: donation });
    if (!row || row.o.status !== "paid") return null;
    let receiptNumber = row.d.receiptNumber;
    if (!receiptNumber) {
      receiptNumber = `${(row.d.sandbox ? "TEST-" : "")}${new Date().getFullYear()}-${row.o.number}`;
      await tx.update(donation).set({ receiptNumber, receiptIssuedAt: new Date() }).where(eq(donation.id, row.d.id));
    }
    const vars = {
      charityName: row.s.name.ar,
      amount: formatSar(row.o.totalHalalas),
      campaignTitle: row.c.title.ar,
      receiptNumber,
      licenseNumber: row.d.licenseNumber,
      sandbox: row.d.sandbox,
      receiptUrl: `${storeBaseUrl(row.s.slug)}/orders/${orderAccessToken(storeId, orderId)}`,
    };
    await queueMessage(tx, { storeId, channel: "sms", to: row.o.contactPhone!, template: "donation_receipt", purpose: "transactional", vars, dedupeKey: `receipt:sms:${orderId}` });
    if (row.o.contactEmail) {
      await queueMessage(tx, { storeId, channel: "email", to: row.o.contactEmail, template: "donation_receipt", purpose: "transactional", vars, dedupeKey: `receipt:email:${orderId}` });
    }
    return receiptNumber;
  });
}

export type CampaignReport = {
  campaign: typeof campaign.$inferSelect;
  rows: { receiptNumber: string | null; date: string; amountHalalas: number; refundedHalalas: number; donor: string; status: string; sandbox: boolean }[];
  totals: { count: number; grossHalalas: number; refundedHalalas: number; netHalalas: number };
};

/** Reconciliation report for the licensing authority (due 15 days after the campaign ends). */
export async function campaignReport(actor: Actor, campaignId: string): Promise<CampaignReport> {
  assertPermission(actor, "finance.read");
  return withStore(actor.storeId, async (tx) => {
    const [c] = await tx.select().from(campaign).where(eq(campaign.id, campaignId));
    if (!c) throw notFound("الحملة");
    const rows = await tx
      .select({ d: donation, o: order })
      .from(donation)
      .innerJoin(order, eq(order.id, donation.orderId))
      .where(and(eq(donation.campaignId, campaignId), inArray(order.status, ["paid", "partially_refunded", "refunded"])))
      .orderBy(asc(order.paidAt));
    const out = rows.map(({ d, o }) => ({
      receiptNumber: d.receiptNumber,
      date: (o.paidAt ?? o.createdAt).toISOString(),
      amountHalalas: o.totalHalalas,
      refundedHalalas: o.refundedHalalas,
      donor: d.anonymous ? "فاعل خير" : (d.donorName ?? "—"),
      status: o.status,
      sandbox: d.sandbox,
    }));
    const gross = out.reduce((s, r) => s + r.amountHalalas, 0);
    const refunded = out.reduce((s, r) => s + r.refundedHalalas, 0);
    return { campaign: c, rows: out, totals: { count: out.length, grossHalalas: gross, refundedHalalas: refunded, netHalalas: gross - refunded } };
  });
}

export function reportToCsv(r: CampaignReport): string {
  const head = "رقم الإيصال,التاريخ,المبلغ (ر.س),المسترد (ر.س),المتبرع,الحالة,اختباري";
  const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const lines = r.rows.map((x) =>
    [x.receiptNumber ?? "", x.date, (x.amountHalalas / 100).toFixed(2), (x.refundedHalalas / 100).toFixed(2), q(x.donor), x.status, x.sandbox ? "نعم" : "لا"].join(","),
  );
  const total = `الإجمالي,,${(r.totals.grossHalalas / 100).toFixed(2)},${(r.totals.refundedHalalas / 100).toFixed(2)},,,`;
  return "﻿" + [head, ...lines, total].join("\n");
}

export async function listCampaigns(storeId: string) {
  return withStore(storeId, (tx) => tx.select().from(campaign).orderBy(asc(campaign.createdAt)));
}

