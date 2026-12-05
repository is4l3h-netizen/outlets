import { requestOrigin, storeForHost } from "@/app/_lib/storefront";
import { listProducts } from "@/modules/catalog";
import { listCampaigns } from "@/modules/donations";
import { sitemapXml } from "@/modules/seo";

export async function GET(_req: Request, { params }: { params: Promise<{ host: string }> }) {
  const { store } = await storeForHost((await params).host);
  const origin = await requestOrigin();
  const entries: { loc: string; lastmod?: Date }[] = [{ loc: `${origin}/` }];
  if (store.kind === "charity") {
    for (const c of await listCampaigns(store.id)) if (["sandbox_only", "pending_review", "live"].includes(c.status)) entries.push({ loc: `${origin}/c/${c.slug}` });
  } else {
    for (const p of await listProducts(store.id, { activeOnly: true })) entries.push({ loc: `${origin}/p/${p.slug}`, lastmod: p.updatedAt });
  }
  return new Response(sitemapXml(entries), { headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
}

export const dynamic = "force-dynamic";
