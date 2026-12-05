import { markWhatsappStatus, verifyMetaSignature } from "@/modules/otp";
import { whatsappWebhookCreds } from "@/modules/integrations";
import { safeEqual } from "@/lib/crypto";

type Ctx = { params: Promise<{ storeId: string }> };

/** Meta webhook subscription check, for a store that uses its own WhatsApp Business account. */
export async function GET(req: Request, { params }: Ctx) {
  const c = await whatsappWebhookCreds((await params).storeId);
  const u = new URL(req.url);
  const given = u.searchParams.get("hub.verify_token") ?? "";
  if (c?.verifyToken && u.searchParams.get("hub.mode") === "subscribe" && safeEqual(given, c.verifyToken)) {
    return new Response(u.searchParams.get("hub.challenge") ?? "", { status: 200 });
  }
  return new Response(null, { status: 403 });
}

type StatusPayload = { entry?: { changes?: { value?: { statuses?: { id: string; status: string }[] } }[] }[] };

/** Message statuses signed with the store's Meta app secret: "delivered" cancels the SMS fallback. */
export async function POST(req: Request, { params }: Ctx) {
  const raw = await req.text();
  if (raw.length > 256 * 1024) return new Response(null, { status: 413 });
  const { storeId } = await params;
  const c = await whatsappWebhookCreds(storeId);
  if (!c?.appSecret || !verifyMetaSignature(raw, req.headers.get("x-hub-signature-256"), c.appSecret)) return new Response(null, { status: 401 });
  let body: StatusPayload;
  try {
    body = JSON.parse(raw);
  } catch {
    return new Response(null, { status: 400 });
  }
  let marked = 0;
  for (const e of body.entry ?? [])
    for (const ch of e.changes ?? [])
      for (const s of ch.value?.statuses ?? []) if (await markWhatsappStatus(s.id, s.status, storeId)) marked++;
  return Response.json({ marked });
}
