/**
 * Customer sign-in with a one-time code. WhatsApp first; if WhatsApp does not
 * report "delivered" within OTP_FALLBACK_SECONDS (or the send fails), the same
 * code goes out once by SMS. Codes: 6 digits, stored as an HMAC, valid 5
 * minutes (sealed copy kept only until used, for the SMS resend), 5 wrong tries, 3 sends per phone per 10 minutes. A verified code
 * opens a 30-day session scoped to one store.
 */
import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { createHmac, randomInt } from "node:crypto";
import { platformDb, withStore } from "@/db/client";
import { customer, customerSession, order, otpChallenge } from "@/db/schema";
import { env } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { openSecret, randomToken, safeEqual, sealSecret, sha256 } from "@/lib/crypto";
import { enqueue, QUEUES } from "@/lib/queue";
import { allow } from "@/lib/rate-limit";
import { normalizePhone, upsertCustomer } from "../checkout";
import { orderAccessToken } from "../fulfillment";
import { otpChannels } from "./channels";
import { taqnyatCreds, whatsappCreds } from "../integrations";

export { setOtpChannels, verifyMetaSignature, devChannels, type OtpChannels } from "./channels";

export const OTP_TTL_MS = 5 * 60_000;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_PER_PHONE = 3;
export const OTP_WINDOW_MS = 10 * 60_000;
export const SESSION_TTL_MS = 30 * 24 * 3600_000;
export const SESSION_COOKIE = "csid";

const PHONE_RE = /^(?:\+?966|0)?5\d{8}$/;
const codeHash = (challengeId: string, code: string) => createHmac("sha256", env().SIGNING_KEY).update(`otp:${challengeId}:${code}`).digest("hex");
const smsText = (code: string) => `رمز التحقق: ${code}\nلا تشاركه مع أحد. صالح لمدة 5 دقائق.`;

export function parsePhone(raw: string) {
  const cleaned = raw.replace(/[\s-]/g, "");
  if (!PHONE_RE.test(cleaned)) throw new AppError("bad_phone", "رقم الجوال غير صحيح");
  return normalizePhone(cleaned);
}

/** Starts a sign-in: creates the challenge and sends the code. */
export async function sendOtp(storeId: string, rawPhone: string, opts: { ip?: string; now?: Date; code?: string } = {}) {
  const phone = parsePhone(rawPhone);
  const now = opts.now ?? new Date();
  if (opts.ip && !allow(`otp-ip:${opts.ip}`, 10, OTP_WINDOW_MS, now.getTime())) {
    throw new AppError("rate_limited", "محاولات كثيرة، حاول بعد قليل", 429);
  }
  const code = opts.code ?? String(randomInt(0, 1_000_000)).padStart(6, "0");

  const challengeId = await withStore(storeId, async (tx) => {
    // Serialize sends per phone so the count below cannot be raced.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`otp:${storeId}:${phone}`}))`);
    const [cnt] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(otpChallenge)
      .where(and(eq(otpChallenge.phone, phone), gt(otpChallenge.createdAt, new Date(now.getTime() - OTP_WINDOW_MS))));
    if ((cnt?.n ?? 0) >= OTP_PER_PHONE) throw new AppError("rate_limited", "طلبت رموزاً كثيرة، حاول بعد 10 دقائق", 429);
    // A new code replaces older open ones for this phone.
    await tx
      .update(otpChallenge)
      .set({ consumedAt: now, codeSealed: null })
      .where(and(eq(otpChallenge.phone, phone), isNull(otpChallenge.consumedAt)));
    const [row] = await tx
      .insert(otpChallenge)
      .values({ storeId, phone, codeHash: "pending", expiresAt: new Date(now.getTime() + OTP_TTL_MS), createdAt: now })
      .returning({ id: otpChallenge.id });
    await tx.update(otpChallenge).set({ codeHash: codeHash(row!.id, code), codeSealed: sealSecret(code) }).where(eq(otpChallenge.id, row!.id));
    return row!.id;
  });

  // Network calls happen outside the transaction.
  let waMessageId: string | null = null;
  try {
    waMessageId = (await otpChannels().whatsapp(phone, code, await whatsappCreds(storeId))).messageId;
  } catch (e) {
    console.warn("[otp] whatsapp failed, sending sms", (e as Error).message);
  }
  await withStore(storeId, async (tx) => {
    if (waMessageId) {
      await tx.update(otpChallenge).set({ waMessageId }).where(eq(otpChallenge.id, challengeId));
      await enqueue(tx, QUEUES.otpFallback, { storeId, challengeId }, { startAfter: env().OTP_FALLBACK_SECONDS, singletonKey: `otp:${challengeId}` });
    }
  });
  if (!waMessageId) await sendSmsFallback(storeId, challengeId, { immediate: true });
  return { challengeId, phone, channel: waMessageId ? ("whatsapp" as const) : ("sms" as const) };
}

/** Fallback job: sends the same code by SMS unless WhatsApp confirmed delivery or the code is closed. */
export async function otpFallback(storeId: string, challengeId: string, now = new Date()) {
  return sendSmsFallback(storeId, challengeId, { now });
}

async function sendSmsFallback(storeId: string, challengeId: string, opts: { now?: Date; immediate?: boolean } = {}) {
  const now = opts.now ?? new Date();
  const claimed = await withStore(storeId, async (tx) => {
    const [c] = await tx.select().from(otpChallenge).where(eq(otpChallenge.id, challengeId)).for("update");
    if (!c || c.consumedAt || c.smsSentAt || !c.codeSealed || c.expiresAt <= now) return null;
    if (!opts.immediate && c.deliveredAt) return null;
    await tx.update(otpChallenge).set({ smsSentAt: now }).where(eq(otpChallenge.id, c.id));
    return { phone: c.phone, code: openSecret(c.codeSealed) };
  });
  if (!claimed) return false;
  await otpChannels().sms(claimed.phone, smsText(claimed.code), await taqnyatCreds(storeId));
  return true;
}

/** WhatsApp status webhook: marks the code delivered so no SMS is sent. */
export async function markWhatsappStatus(messageId: string, status: string, onlyStoreId?: string) {
  if (status !== "delivered" && status !== "read") return false;
  const [row] = await platformDb()
    .select({ id: otpChallenge.id, storeId: otpChallenge.storeId })
    .from(otpChallenge)
    .where(eq(otpChallenge.waMessageId, messageId))
    .limit(1);
  if (!row || (onlyStoreId && row.storeId !== onlyStoreId)) return false;
  await withStore(row.storeId, (tx) =>
    tx.update(otpChallenge).set({ deliveredAt: new Date() }).where(and(eq(otpChallenge.id, row.id), isNull(otpChallenge.deliveredAt))),
  );
  return true;
}

/** Checks a code. On success returns a session token for the store's customer. */
export async function verifyOtp(storeId: string, rawPhone: string, code: string, now = new Date()) {
  const phone = parsePhone(rawPhone);
  const result = await withStore(storeId, async (tx) => {
    const [c] = await tx
      .select()
      .from(otpChallenge)
      .where(and(eq(otpChallenge.phone, phone), isNull(otpChallenge.consumedAt), gt(otpChallenge.expiresAt, now)))
      .orderBy(desc(otpChallenge.createdAt))
      .limit(1)
      .for("update");
    if (!c) return { ok: false as const, reason: "expired" };
    if (c.attempts >= OTP_MAX_ATTEMPTS) return { ok: false as const, reason: "locked" };
    if (!/^\d{6}$/.test(code.trim()) || !safeEqual(codeHash(c.id, code.trim()), c.codeHash)) {
      await tx.update(otpChallenge).set({ attempts: c.attempts + 1 }).where(eq(otpChallenge.id, c.id));
      return { ok: false as const, reason: c.attempts + 1 >= OTP_MAX_ATTEMPTS ? "locked" : "wrong" };
    }
    await tx.update(otpChallenge).set({ consumedAt: now, codeSealed: null }).where(eq(otpChallenge.id, c.id));
    const cust = await upsertCustomer(tx, storeId, { phone });
    const token = randomToken();
    await tx.insert(customerSession).values({ storeId, customerId: cust.id, tokenHash: sha256(token), expiresAt: new Date(now.getTime() + SESSION_TTL_MS) });
    return { ok: true as const, token, customerId: cust.id };
  });
  if (!result.ok) {
    const msg =
      result.reason === "wrong" ? "الرمز غير صحيح" : result.reason === "locked" ? "تجاوزت عدد المحاولات، اطلب رمزاً جديداً" : "انتهت صلاحية الرمز، اطلب رمزاً جديداً";
    throw new AppError(`otp_${result.reason}`, msg);
  }
  return { token: result.token, customerId: result.customerId };
}

/** The signed-in customer of this store, or null. */
export async function customerFromSession(storeId: string, token: string | undefined, now = new Date()) {
  if (!token) return null;
  return withStore(storeId, async (tx) => {
    const [row] = await tx
      .select({ c: customer })
      .from(customerSession)
      .innerJoin(customer, eq(customer.id, customerSession.customerId))
      .where(and(eq(customerSession.tokenHash, sha256(token)), gt(customerSession.expiresAt, now)));
    return row?.c ?? null;
  });
}

export async function endSession(storeId: string, token: string | undefined) {
  if (!token) return;
  await withStore(storeId, (tx) => tx.delete(customerSession).where(eq(customerSession.tokenHash, sha256(token))));
}

/** The customer's orders in this store, newest first, each with its access token. */
export async function customerOrders(storeId: string, customerId: string) {
  const rows = await withStore(storeId, (tx) =>
    tx
      .select({ id: order.id, number: order.number, kind: order.kind, status: order.status, fulfillmentStatus: order.fulfillmentStatus, totalHalalas: order.totalHalalas, createdAt: order.createdAt })
      .from(order)
      .where(eq(order.customerId, customerId))
      .orderBy(desc(order.createdAt))
      .limit(50),
  );
  return rows.map((r) => ({ ...r, accessToken: orderAccessToken(storeId, r.id) }));
}
