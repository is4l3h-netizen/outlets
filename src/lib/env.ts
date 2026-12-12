import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.string().default("postgres://app_user@localhost:5432/platform"),
  DATABASE_PLATFORM_URL: z.string().default("postgres://app_platform@localhost:5432/platform"),
  DATABASE_MIGRATOR_URL: z.string().default("postgres://postgres@localhost:5432/platform"),
  /** Base URL of the platform (dashboard + webhook receiver). */
  PLATFORM_URL: z.string().default("http://localhost:3000"),
  /** Stores are served at <PLATFORM_URL>/<slug>; the old <slug>.<ROOT_DOMAIN> subdomain redirects there. */
  ROOT_DOMAIN: z.string().default("localhost:3000"),
  /** 32-byte base64 master key for envelope encryption of provider secrets. */
  MASTER_KEY: z.string().default("ZGV2LW9ubHktbWFzdGVyLWtleS0zMi1ieXRlcyEhISE="),
  /** HMAC key for signed download links and resume tokens. */
  SIGNING_KEY: z.string().default("dev-only-signing-key-change-me"),
  STORAGE_DIR: z.string().default("./.storage"),
  /** "sandbox" uses the in-app fake provider; "moyasar" calls the real API with each store's keys. */
  PAYMENTS_DRIVER: z.enum(["sandbox", "moyasar"]).default("sandbox"),
  /** WhatsApp Cloud API (platform-wide sender for OTP). Unset → dev file driver. */
  WHATSAPP_TOKEN: z.string().optional(),
  WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),
  WHATSAPP_APP_SECRET: z.string().optional(),
  WHATSAPP_VERIFY_TOKEN: z.string().optional(),
  WHATSAPP_OTP_TEMPLATE: z.string().default("verification_code"),
  WHATSAPP_TEMPLATE_LANG: z.string().default("ar"),
  /** Taqnyat SMS (fallback channel). Unset → dev file driver. */
  TAQNYAT_TOKEN: z.string().optional(),
  SMS_SENDER: z.string().optional(),
  /** Seconds to wait for a WhatsApp "delivered" status before sending the SMS fallback. */
  OTP_FALLBACK_SECONDS: z.coerce.number().default(20),
  /** "fake" returns canned drafts (dev/tests); "live" calls the provider set per task in ai_task_config. */
  AI_DRIVER: z.enum(["fake", "live"]).default("fake"),
  /** AI drafts per store per calendar month. */
  AI_MONTHLY_LIMIT: z.coerce.number().int().default(200),
  /** Outgoing email, e.g. smtps://user:pass@smtp.zoho.sa:465. Unset → messages go to STORAGE_DIR/outbox. */
  SMTP_URL: z.string().optional(),
  /** Sender address on a domain whose SPF/DKIM allow the SMTP provider, e.g. no-reply@outlets.sa. */
  MAIL_FROM: z.string().optional(),
  /** Sender name when a message has no store (the store's name is used otherwise). */
  MAIL_FROM_NAME: z.string().default("Outlets"),
  NODE_ENV: z.string().default("development"),
});

export type Env = z.infer<typeof schema>;
let cached: Env | undefined;

export function env(): Env {
  if (!cached) {
    cached = schema.parse(process.env);
    if (cached.NODE_ENV === "production" && cached.SIGNING_KEY.startsWith("dev-only")) {
      throw new Error("SIGNING_KEY must be set in production");
    }
    if (cached.NODE_ENV === "production" && cached.MASTER_KEY === "ZGV2LW9ubHktbWFzdGVyLWtleS0zMi1ieXRlcyEhISE=") {
      throw new Error("MASTER_KEY must be set in production");
    }
  }
  return cached;
}

/** Test helper. */
export function resetEnvCache() {
  cached = undefined;
}
