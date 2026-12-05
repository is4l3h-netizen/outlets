import { requestOrigin, storeForHost } from "@/app/_lib/storefront";
import { listProducts } from "@/modules/catalog";
import { llmsTxt } from "@/modules/seo";

/** Markdown summary of the store for AI agents and answer engines (llmstxt.org). */
export async function GET(_req: Request, { params }: { params: Promise<{ host: string }> }) {
  const { store } = await storeForHost((await params).host);
  if (store.seo?.allowAiCrawlers === false) return new Response("Not found", { status: 404 });
  const products = store.kind === "charity" ? [] : await listProducts(store.id, { activeOnly: true });
  return new Response(llmsTxt(store, await requestOrigin(), products), {
    headers: { "Content-Type": "text/markdown; charset=utf-8", "Cache-Control": "public, max-age=3600" },
  });
}

export const dynamic = "force-dynamic";
