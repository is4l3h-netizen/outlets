import { storeForHost, clientIp } from "@/app/_lib/storefront";
import { geoConfigForStore, geocodeShortAddress, normalizeShortAddress } from "@/modules/geo";
import { allow } from "@/lib/rate-limit";

/** Turns a typed short national address (RRRD2929) into a map point and address fields. */
export async function GET(req: Request, { params }: { params: Promise<{ host: string }> }) {
  const { store } = await storeForHost((await params).host);
  const ip = (await clientIp()) ?? "unknown";
  if (!allow(`geo:${ip}`, 20, 60_000)) return Response.json({ error: "rate_limited" }, { status: 429 });
  const code = normalizeShortAddress(new URL(req.url).searchParams.get("code") ?? "");
  if (!code) return Response.json({ error: "bad_code" }, { status: 400 });
  try {
    const a = await geocodeShortAddress(code, await geoConfigForStore(store.id));
    return Response.json({ address: a }, { status: a ? 200 : 404, headers: { "Cache-Control": "private, max-age=3600" } });
  } catch (e) {
    console.error("[geo]", e);
    return Response.json({ address: null, error: "geocoder_unavailable" }, { status: 502 });
  }
}
