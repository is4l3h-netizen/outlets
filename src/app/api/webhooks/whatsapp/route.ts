import { env } from "@/lib/env";
import { markWhatsappStatus, verifyMetaSignature } from "@/modules/otp";

/** Meta webhook subscription check. */
export async function GET(req: Request) {
  const u = new URL(req.url);
  const token = env().WHATSAPP_VERIFY_TOKEN;
  if (token && u.searchParams.get("hub.mode") === "subscribe" && u.searchParams.get("hub.verify_token") === token) {
    return new Response(u.searchParams.get("hub.challenge") ?? "", { status: 200 });
  }
  return new Response(null, { status: 403 });
}

type StatusPayload = { entry?: { changes?: { value?: { statuses?: { id: string; status: string }[] } }[] }[] };

/** WhatsApp message statuses: a "delivered" OTP cancels the SMS fallback. */
export async function POST(req: Request) {
  const raw = await req.text();
  if (raw.length > 256 * 1024) return new Response(null, { status: 413 });
  const secret = env().WHATSAPP_APP_SECRET;
  if (!secret || !verifyMetaSignature(raw, req.headers.get("x-hub-signature-256"), secret)) return new Response(null, { status: 401 });
  let body: StatusPayload;
  try {
    body = JSON.parse(raw);
  } catch {
    return new Response(null, { status: 400 });
  }
  let marked = 0;
  for (const e of body.entry ?? [])
    for (const c of e.changes ?? [])
      for (const s of c.value?.statuses ?? []) if (await markWhatsappStatus(s.id, s.status)) marked++;
  return Response.json({ marked });
}
