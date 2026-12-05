import { handleWebhook } from "@/modules/payments";

const UUID = /^[0-9a-f-]{36}$/i;

/** Provider webhook receiver: one URL per store so the right keys verify it. */
export async function POST(req: Request, { params }: { params: Promise<{ provider: string; storeId: string }> }) {
  const { provider, storeId } = await params;
  if (!UUID.test(storeId) || !["moyasar"].includes(provider)) return new Response(null, { status: 404 });
  const raw = await req.text();
  if (raw.length > 256 * 1024) return new Response(null, { status: 413 });
  try {
    const r = await handleWebhook(storeId, provider, raw, req.headers);
    return Response.json({ outcome: r.outcome }, { status: r.status });
  } catch (e) {
    console.error("[webhook]", e);
    // Non-2xx makes the provider retry; polling also resolves the attempt.
    return new Response(null, { status: 500 });
  }
}
