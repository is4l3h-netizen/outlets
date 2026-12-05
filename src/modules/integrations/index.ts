/**
 * Per-store credentials for WhatsApp Cloud API (customer codes), Taqnyat SMS
 * (fallback) and Google Maps (address from the map, short-address lookup).
 *
 * The owner enters them in the dashboard. Secrets are sealed and never shown
 * again; only the last four characters are. A store without its own keys uses
 * the platform's keys from the environment, if any, else the dev outbox /
 * free geocoder.
 */
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { platformDb, withStore } from "@/db/client";
import { storeIntegration } from "@/db/schema";
import { openSecret, randomToken, sealSecret } from "@/lib/crypto";
import { env } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { assertPermission } from "../auth";
import type { Actor } from "../catalog";
import { audit } from "../tenancy";

export const INTEGRATION_KINDS = ["whatsapp", "taqnyat", "google_maps"] as const;
export type IntegrationKind = (typeof INTEGRATION_KINDS)[number];

export type WhatsappCreds = { phoneNumberId: string; token: string; appSecret?: string; verifyToken?: string; template: string; lang: string };
export type TaqnyatCreds = { token: string; sender: string };
export type MapsCreds = { apiKey: string };

const key = z.string().trim().min(8, "المفتاح قصير").max(1000).regex(/^\S+$/, "المفتاح لا يحتوي مسافات");
const optionalKey = z.union([z.literal(""), key]).optional();

const inputs = {
  whatsapp: z.object({
    phoneNumberId: z.string().trim().regex(/^\d{6,30}$/, "معرّف رقم الهاتف أرقام فقط"),
    token: optionalKey,
    appSecret: optionalKey,
    template: z.string().trim().regex(/^[a-z0-9_]{1,512}$/, "اسم القالب بحروف إنجليزية صغيرة وأرقام و_").default("verification_code"),
    lang: z.string().trim().regex(/^[a-z]{2}(_[A-Z]{2})?$/, "رمز اللغة مثل ar").default("ar"),
  }),
  taqnyat: z.object({
    token: optionalKey,
    sender: z.string().trim().min(2, "اسم المرسل مطلوب").max(11, "اسم المرسل 11 حرفًا كحد أقصى").regex(/^[A-Za-z0-9 .-]+$/, "اسم المرسل بحروف إنجليزية كما سُجّل لدى تقنيات"),
  }),
  google_maps: z.object({ apiKey: optionalKey }),
};
type Inputs = { [K in IntegrationKind]: z.input<(typeof inputs)[K]> };

/** Which field is the required secret, and which are secret at all. */
const SECRET_FIELDS: Record<IntegrationKind, { main: string; all: string[] }> = {
  whatsapp: { main: "token", all: ["token", "appSecret"] },
  taqnyat: { main: "token", all: ["token"] },
  google_maps: { main: "apiKey", all: ["apiKey"] },
};

export const INTEGRATION_LABELS: Record<IntegrationKind, string> = {
  whatsapp: "واتساب للأعمال",
  taqnyat: "رسائل SMS (تقنيات)",
  google_maps: "خرائط Google",
};

// ───────────── key check with the provider ─────────────

type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;
let fetcher: Fetcher = (u, i) => fetch(u, i);
/** Test hook. */
export const setIntegrationFetcher = (f?: Fetcher) => (fetcher = f ?? ((u, i) => fetch(u, i)));

/**
 * Asks the provider whether the key works. A clear rejection blocks the save;
 * a network problem does not (the provider may be briefly unreachable).
 */
async function checkWithProvider(kind: IntegrationKind, cfg: Record<string, string>, secret: Record<string, string>): Promise<string | null> {
  const ask = async (url: string, init: RequestInit = {}) => {
    try {
      return await fetcher(url, { ...init, signal: AbortSignal.timeout(8000) });
    } catch {
      return null;
    }
  };
  if (kind === "whatsapp") {
    const r = await ask(`https://graph.facebook.com/v25.0/${cfg.phoneNumberId}?fields=display_phone_number,verified_name`, { headers: { authorization: `Bearer ${secret.token}` } });
    if (r && (r.status === 401 || r.status === 403 || r.status === 400)) return "رفضت Meta الرمز أو معرّف رقم الهاتف. تأكد منهما في WhatsApp Manager.";
  }
  if (kind === "taqnyat") {
    const r = await ask("https://api.taqnyat.sa/account/balance", { headers: { authorization: `Bearer ${secret.token}` } });
    if (r && (r.status === 401 || r.status === 403)) return "رفضت تقنيات المفتاح. انسخه من لوحة تقنيات ← المطورين.";
  }
  if (kind === "google_maps") {
    const r = await ask(`https://maps.googleapis.com/maps/api/geocode/json?latlng=24.7136,46.6753&language=ar&key=${encodeURIComponent(secret.apiKey!)}`);
    if (r) {
      const body = (await r.json().catch(() => ({}))) as { status?: string };
      if (body.status === "REQUEST_DENIED") return "رفضت Google المفتاح. فعّل Geocoding API للمفتاح واسمح بطلبات الخادم.";
    }
  }
  return null;
}

// ───────────── save, remove, list ─────────────

export async function saveIntegration<K extends IntegrationKind>(actor: Actor, kind: K, raw: Inputs[K]) {
  assertPermission(actor, "integrations.manage");
  if (!INTEGRATION_KINDS.includes(kind)) throw new AppError("bad_kind", "نوع الربط غير معروف");
  const parsed = (inputs[kind] as z.ZodType).parse(raw) as Record<string, string | undefined>;
  const fields = SECRET_FIELDS[kind];

  const [existing] = await withStore(actor.storeId, (tx) =>
    tx.select().from(storeIntegration).where(and(eq(storeIntegration.storeId, actor.storeId), eq(storeIntegration.kind, kind))),
  );
  // Blank secret fields keep what is saved, so the owner can change settings without re-entering keys.
  const previous: Record<string, string> = existing ? JSON.parse(openSecret(existing.secretEnc)) : {};
  const secret: Record<string, string> = {};
  for (const f of fields.all) {
    const v = parsed[f] || previous[f];
    if (v) secret[f] = v;
  }
  if (!secret[fields.main]) throw new AppError("key_required", "أدخل المفتاح");

  const config: Record<string, string> = {};
  for (const [k, v] of Object.entries(parsed)) if (!fields.all.includes(k) && v) config[k] = v;
  if (kind === "whatsapp") config.verifyToken = existing?.config.verifyToken ?? randomToken(18);

  const changedSecret = fields.all.some((f) => parsed[f]);
  if (changedSecret || !existing || JSON.stringify({ ...existing.config, verifyToken: undefined }) !== JSON.stringify({ ...config, verifyToken: undefined })) {
    const problem = await checkWithProvider(kind, config, secret);
    if (problem) throw new AppError("key_rejected", problem);
  }

  const row = { config, secretEnc: sealSecret(JSON.stringify(secret)), keyHint: secret[fields.main]!.slice(-4), updatedAt: new Date() };
  await withStore(actor.storeId, async (tx) => {
    await tx
      .insert(storeIntegration)
      .values({ storeId: actor.storeId, kind, ...row })
      .onConflictDoUpdate({ target: [storeIntegration.storeId, storeIntegration.kind], set: row });
    await audit(tx, actor.storeId, actor.accountId, "integration.saved", kind);
  });
  return { kind, keyHint: row.keyHint, config };
}

export async function removeIntegration(actor: Actor, kind: IntegrationKind) {
  assertPermission(actor, "integrations.manage");
  await withStore(actor.storeId, async (tx) => {
    await tx.delete(storeIntegration).where(and(eq(storeIntegration.storeId, actor.storeId), eq(storeIntegration.kind, kind)));
    await audit(tx, actor.storeId, actor.accountId, "integration.removed", kind);
  });
}

export type IntegrationStatus = {
  kind: IntegrationKind;
  /** "store": the store's own keys; "platform": the platform's keys; "none": dev outbox or free geocoder. */
  source: "store" | "platform" | "none";
  keyHint?: string;
  config: Record<string, string>;
  hasAppSecret?: boolean;
  updatedAt?: Date;
};

/** What the dashboard shows: never secrets, only hints and non-secret settings. */
export async function listIntegrations(storeId: string): Promise<IntegrationStatus[]> {
  const rows = await withStore(storeId, (tx) => tx.select().from(storeIntegration).where(eq(storeIntegration.storeId, storeId)));
  const e = env();
  const platform: Record<IntegrationKind, boolean> = {
    whatsapp: Boolean(e.WHATSAPP_TOKEN && e.WHATSAPP_PHONE_NUMBER_ID),
    taqnyat: Boolean(e.TAQNYAT_TOKEN && e.SMS_SENDER),
    google_maps: Boolean(process.env.GOOGLE_MAPS_API_KEY),
  };
  return INTEGRATION_KINDS.map((kind) => {
    const r = rows.find((x) => x.kind === kind);
    if (!r) return { kind, source: platform[kind] ? "platform" : "none", config: {} };
    const hasAppSecret = kind === "whatsapp" ? Boolean(JSON.parse(openSecret(r.secretEnc)).appSecret) : undefined;
    return { kind, source: "store", keyHint: r.keyHint, config: r.config, hasAppSecret, updatedAt: r.updatedAt };
  });
}

// ───────────── resolution for senders ─────────────

async function own(storeId: string, kind: IntegrationKind) {
  const [r] = await withStore(storeId, (tx) =>
    tx.select().from(storeIntegration).where(and(eq(storeIntegration.storeId, storeId), eq(storeIntegration.kind, kind))),
  );
  return r ? { config: r.config, secret: JSON.parse(openSecret(r.secretEnc)) as Record<string, string> } : null;
}

/** The store's WhatsApp sender, else the platform's, else null (dev outbox). */
export async function whatsappCreds(storeId: string): Promise<WhatsappCreds | null> {
  const r = await own(storeId, "whatsapp");
  if (r) {
    return {
      phoneNumberId: r.config.phoneNumberId!,
      token: r.secret.token!,
      appSecret: r.secret.appSecret,
      verifyToken: r.config.verifyToken,
      template: r.config.template ?? "verification_code",
      lang: r.config.lang ?? "ar",
    };
  }
  const e = env();
  if (!e.WHATSAPP_TOKEN || !e.WHATSAPP_PHONE_NUMBER_ID) return null;
  return { phoneNumberId: e.WHATSAPP_PHONE_NUMBER_ID, token: e.WHATSAPP_TOKEN, appSecret: e.WHATSAPP_APP_SECRET, verifyToken: e.WHATSAPP_VERIFY_TOKEN, template: e.WHATSAPP_OTP_TEMPLATE, lang: e.WHATSAPP_TEMPLATE_LANG };
}

export async function taqnyatCreds(storeId: string): Promise<TaqnyatCreds | null> {
  const r = await own(storeId, "taqnyat");
  if (r) return { token: r.secret.token!, sender: r.config.sender! };
  const e = env();
  return e.TAQNYAT_TOKEN && e.SMS_SENDER ? { token: e.TAQNYAT_TOKEN, sender: e.SMS_SENDER } : null;
}

export async function mapsKey(storeId: string): Promise<string | undefined> {
  const r = await own(storeId, "google_maps");
  return r?.secret.apiKey ?? (process.env.GOOGLE_MAPS_API_KEY || undefined);
}

/** For the per-store WhatsApp webhook, which has no store session. */
export async function whatsappWebhookCreds(storeId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(storeId)) return null;
  const [r] = await platformDb()
    .select()
    .from(storeIntegration)
    .where(and(eq(storeIntegration.storeId, storeId), eq(storeIntegration.kind, "whatsapp")));
  if (!r) return null;
  const secret = JSON.parse(openSecret(r.secretEnc)) as Record<string, string>;
  return { verifyToken: r.config.verifyToken, appSecret: secret.appSecret };
}
