import { storeForHost } from "@/app/_lib/storefront";
import { storage, assertKeyInStore } from "@/modules/storage";

/** Public product images (dev driver). In production these come from the CDN bucket. */
export async function GET(_req: Request, { params }: { params: Promise<{ host: string; key: string[] }> }) {
  const p = await params;
  const { store } = await storeForHost(p.host);
  const key = p.key.map(decodeURIComponent).join("/");
  try {
    assertKeyInStore(key, store.id);
    const data = await storage().get("public", key);
    const type = key.endsWith(".avif") ? "image/avif" : key.endsWith(".webp") ? "image/webp" : "application/octet-stream";
    return new Response(new Uint8Array(data), { headers: { "Content-Type": type, "Cache-Control": "public, max-age=31536000, immutable" } });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
