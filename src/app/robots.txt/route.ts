import { env } from "@/lib/env";
import { platformRobotsTxt } from "@/modules/seo";
import { storesOnPlatformHost } from "@/modules/tenancy";

/** robots.txt of the platform host (stores live at /<slug>); custom domains get the store's own one. */
export async function GET() {
  return new Response(platformRobotsTxt(env().PLATFORM_URL, await storesOnPlatformHost()), {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" },
  });
}

export const dynamic = "force-dynamic";
