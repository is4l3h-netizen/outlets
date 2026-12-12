/**
 * Outbound messages: email (SMTP), SMS (Taqnyat); dev/test write to the outbox. Three purposes are
 * kept apart: auth (OTP), transactional (tied to an order), marketing (needs
 * recorded consent). Each logical message has a dedupe key and goes out once.
 */
import { eq } from "drizzle-orm";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { withStore, type Tx } from "@/db/client";
import { outboundMessage, store } from "@/db/schema";
import { env } from "@/lib/env";
import { enqueue, QUEUES } from "@/lib/queue";
import { renderTemplate } from "./templates";

export type MessageInput = {
  storeId: string;
  channel: "email" | "whatsapp" | "sms";
  to: string;
  template: string;
  purpose: "auth" | "transactional" | "marketing";
  locale?: "ar" | "en";
  vars: Record<string, unknown>;
  dedupeKey: string;
  marketingConsent?: boolean;
};

/** Queues a message inside the caller's transaction. Returns false if it was already queued. */
export async function queueMessage(tx: Tx, m: MessageInput): Promise<boolean> {
  if (m.purpose === "marketing" && !m.marketingConsent) throw new Error("marketing message without consent");
  const rows = await tx
    .insert(outboundMessage)
    .values({
      storeId: m.storeId,
      channel: m.channel,
      to: m.to,
      template: m.template,
      purpose: m.purpose,
      locale: m.locale ?? "ar",
      vars: m.vars,
      dedupeKey: m.dedupeKey,
    })
    .onConflictDoNothing()
    .returning({ id: outboundMessage.id });
  if (rows.length === 0) return false;
  await enqueue(tx, QUEUES.sendMessage, { storeId: m.storeId, kind: "outbound", messageId: rows[0]!.id }, { singletonKey: `msg:${rows[0]!.id}` });
  return true;
}

export type OutgoingMessage = { channel: string; to: string; subject: string; text: string; html: string; fromName?: string };

export interface MessageDriver {
  send(msg: OutgoingMessage): Promise<void>;
}

/** Development driver: writes each message to <STORAGE_DIR>/outbox and logs it. */
export const fileDriver: MessageDriver = {
  async send(msg) {
    const dir = path.join(path.resolve(env().STORAGE_DIR), "outbox");
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, `${Date.now()}-${Math.random().toString(36).slice(2)}.json`), JSON.stringify(msg, null, 2));
    if (env().NODE_ENV !== "test") console.log(`[message] ${msg.channel} → ${msg.to}: ${msg.subject}`);
  },
};

/** Email over SMTP (any provider: Zoho, Google Workspace, Amazon SES, Resend…). */
let transport: import("nodemailer").Transporter | undefined;
export const smtpDriver: MessageDriver = {
  async send(msg) {
    const e = env();
    if (!transport) {
      const nodemailer = await import("nodemailer");
      transport = nodemailer.createTransport(e.SMTP_URL!);
    }
    await transport.sendMail({
      from: { name: msg.fromName ?? e.MAIL_FROM_NAME, address: e.MAIL_FROM! },
      to: msg.to,
      subject: msg.subject,
      text: msg.text,
      html: msg.html,
    });
  },
};

/** SMS through the store's Taqnyat account (or the platform's); the text body only. */
const smsDriver = (storeId: string): MessageDriver => ({
  async send(msg) {
    const { taqnyatCreds } = await import("../integrations");
    const { liveChannels } = await import("../otp/channels");
    const creds = await taqnyatCreds(storeId);
    if (!creds) return fileDriver.send(msg);
    await liveChannels.sms(msg.to, msg.text, creds);
  },
});

let override: MessageDriver | null = null;
/** Test hook: one driver for every channel. */
export const setMessageDriver = (d: MessageDriver | null) => (override = d);

function driverFor(storeId: string, channel: string): MessageDriver {
  if (override) return override;
  if (channel === "email") return env().SMTP_URL && env().MAIL_FROM ? smtpDriver : fileDriver;
  if (channel === "sms") return smsDriver(storeId);
  // Business-initiated WhatsApp needs an approved template per message type; not wired yet.
  return fileDriver;
}

/** Sends one queued message; safe to call repeatedly (sends at most once). */
export async function deliverMessage(storeId: string, messageId: string) {
  return withStore(storeId, async (tx) => {
    const [m] = await tx.select().from(outboundMessage).where(eq(outboundMessage.id, messageId)).for("update");
    if (!m || m.sentAt) return false;
    const rendered = renderTemplate(m.template, m.locale as "ar" | "en", m.vars);
    const [s] = await tx.select({ name: store.name }).from(store).where(eq(store.id, storeId));
    await driverFor(storeId, m.channel).send({ channel: m.channel, to: m.to, ...rendered, fromName: s?.name.ar });
    await tx.update(outboundMessage).set({ sentAt: new Date() }).where(eq(outboundMessage.id, m.id));
    return true;
  });
}

/**
 * Sends a platform message right away, outside any store (e.g. password reset).
 * Not queued: the caller handles failure.
 */
export async function sendDirect(m: { channel: "email"; to: string; template: string; vars: Record<string, unknown> }) {
  const rendered = renderTemplate(m.template, "ar", m.vars);
  await driverFor("", m.channel).send({ channel: m.channel, to: m.to, ...rendered });
}
