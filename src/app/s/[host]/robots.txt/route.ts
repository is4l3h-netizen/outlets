import { requestOrigin, storeForHost } from "@/app/_lib/storefront";
import { robotsTxt } from "@/modules/seo";

export async function GET(_req: Request, { params }: { params: Promise<{ host: string }> }) {
  const { store } = await storeForHost((await params).host);
  return new Response(robotsTxt(store.seo ?? {}, await requestOrigin()), {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" },
  });
}

export const dynamic = "force-dynamic";
