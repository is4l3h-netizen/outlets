/**
 * Delivery channels for one-time codes: WhatsApp Cloud API (authentication
 * template) first, Taqnyat SMS as the fallback. Credentials come from the
 * store (dashboard) or the platform; without any, both write
 * to the dev outbox so the flow works locally and in tests.
 */
import { createHmac } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { env } from "@/lib/env";
import { randomToken, safeEqual } from "@/lib/crypto";
import type { TaqnyatCreds, WhatsappCreds } from "../integrations";

export interface OtpChannels {
  /** Sends the code with the approved WhatsApp authentication template. Returns the WhatsApp message id. */
  whatsapp(toE164: string, code: string, creds: WhatsappCreds | null): Promise<{ messageId: string }>;
  sms(toE164: string, text: string, creds: TaqnyatCreds | null): Promise<void>;
}

const GRAPH = "https://graph.facebook.com/v25.0";

async function outbox(channel: string, to: string, text: string, id: string) {
  const dir = path.join(path.resolve(env().STORAGE_DIR), "outbox");
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, `${Date.now()}-${id}.json`), JSON.stringify({ channel, to, subject: "رمز التحقق", text, id }, null, 2));
  if (env().NODE_ENV !== "test") console.log(`[otp] ${channel} → ${to}: ${text}`);
}

export const devChannels: OtpChannels = {
  async whatsapp(to, code) {
    const messageId = `wamid.dev.${randomToken(9)}`;
    await outbox("whatsapp", to, `رمز التحقق: ${code}`, messageId);
    return { messageId };
  },
  async sms(to, text) {
    await outbox("sms", to, text, randomToken(6));
  },
};

export const liveChannels: OtpChannels = {
  async whatsapp(to, code, c) {
    if (!c) return devChannels.whatsapp(to, code, null);
    const res = await fetch(`${GRAPH}/${c.phoneNumberId}/messages`, {
      method: "POST",
      headers: { authorization: `Bearer ${c.token}`, "content-type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: to.replace(/^\+/, ""),
        type: "template",
        template: {
          name: c.template,
          language: { code: c.lang },
          components: [
            { type: "body", parameters: [{ type: "text", text: code }] },
            { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: code }] },
          ],
        },
      }),
      signal: AbortSignal.timeout(8000),
    });
    const body = (await res.json().catch(() => ({}))) as { messages?: { id: string }[]; error?: { message?: string } };
    if (!res.ok || !body.messages?.[0]?.id) throw new Error(`whatsapp send failed: ${res.status} ${body.error?.message ?? ""}`);
    return { messageId: body.messages[0].id };
  },
  async sms(to, text, c) {
    if (!c) return devChannels.sms(to, text, null);
    const res = await fetch("https://api.taqnyat.sa/v1/messages", {
      method: "POST",
      headers: { authorization: `Bearer ${c.token}`, "content-type": "application/json" },
      body: JSON.stringify({ recipients: [to.replace(/^\+/, "")], body: text, sender: c.sender }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`sms send failed: ${res.status}`);
  },
};

let channels: OtpChannels = liveChannels;
export const otpChannels = () => channels;
/** Test hook. */
export const setOtpChannels = (c: OtpChannels) => (channels = c);

/** Verifies Meta's X-Hub-Signature-256 header over the raw request body. */
export function verifyMetaSignature(rawBody: string, header: string | null, appSecret: string) {
  if (!header?.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody).digest("hex");
  return safeEqual(header.slice(7), expected);
}
