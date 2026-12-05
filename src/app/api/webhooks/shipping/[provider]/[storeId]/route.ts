import { handleShippingWebhook } from "@/modules/shipping";

const UUID = /^[0-9a-f-]{36}$/i;

/** Carrier tracking webhooks, one URL per store. */
export async function POST(req: Request, { params }: { params: Promise<{ provider: string; storeId: string }> }) {
  const { provider, storeId } = await params;
  if (!UUID.test(storeId) || !["torod", "sandbox"].includes(provider)) return new Response(null, { status: 404 });
  const raw = await req.text();
  if (raw.length > 64 * 1024) return new Response(null, { status: 413 });
  try {
    const r = await handleShippingWebhook(storeId, provider, raw, req.headers);
    return Response.json({ outcome: r.outcome }, { status: r.status });
  } catch (e) {
    console.error("[shipping webhook]", e);
    return new Response(null, { status: 500 });
  }
}
