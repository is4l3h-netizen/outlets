import { storeForHost, clientIp } from "@/app/_lib/storefront";
import { geoConfigForStore, pointSchema, reverseGeocode } from "@/modules/geo";
import { allow } from "@/lib/rate-limit";

/** Turns a map point into address fields for the checkout form. */
export async function GET(req: Request, { params }: { params: Promise<{ host: string }> }) {
  const { store } = await storeForHost((await params).host);
  const ip = (await clientIp()) ?? "unknown";
  if (!allow(`geo:${ip}`, 20, 60_000)) return Response.json({ error: "rate_limited" }, { status: 429 });
  const u = new URL(req.url);
  const p = pointSchema.safeParse({ lat: u.searchParams.get("lat"), lng: u.searchParams.get("lng") });
  if (!p.success) return Response.json({ error: "outside_ksa" }, { status: 400 });
  try {
    const a = await reverseGeocode(p.data.lat, p.data.lng, await geoConfigForStore(store.id));
    return Response.json({ address: a }, { headers: { "Cache-Control": "private, max-age=3600" } });
  } catch (e) {
    console.error("[geo]", e);
    return Response.json({ address: null, error: "geocoder_unavailable" }, { status: 502 });
  }
}
