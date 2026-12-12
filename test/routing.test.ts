/** Stores are served at <platform>/<slug>; old subdomains redirect; custom domains keep working. */
import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "@/proxy";
import { platformRobotsTxt } from "@/modules/seo";
import { storeBaseUrl } from "@/modules/fulfillment";

process.env.PLATFORM_URL = "https://ec.outlets.sa";
process.env.ROOT_DOMAIN = "ec.outlets.sa";

const call = (url: string, headers: Record<string, string> = {}) => {
  const u = new URL(url);
  return proxy(new NextRequest(url, { headers: { host: u.host, ...headers } }));
};
const rewrite = (r: Response) => r.headers.get("x-middleware-rewrite");
const forwarded = (r: Response, name: string) => r.headers.get(`x-middleware-request-${name}`);

describe("store routing", () => {
  it("serves a store under its slug on the platform host", () => {
    const r = call("https://ec.outlets.sa/demo/p/abaya?v=1");
    expect(rewrite(r)).toBe("https://ec.outlets.sa/s/demo.ec.outlets.sa/p/abaya?v=1");
    expect(forwarded(r, "x-store-base")).toBe("/demo");
    expect(forwarded(r, "x-store-path")).toBe("/p/abaya?v=1");
    expect(rewrite(call("https://ec.outlets.sa/demo"))).toBe("https://ec.outlets.sa/s/demo.ec.outlets.sa");
  });

  it("keeps platform pages on the platform host", () => {
    for (const p of ["/", "/admin", "/admin/products", "/api/webhooks/sandbox/x", "/sandbox/pay/1", "/invite/t", "/robots.txt"]) {
      const r = call(`https://ec.outlets.sa${p}`);
      expect(rewrite(r), p).toBeNull();
      expect(r.headers.get("location"), p).toBeNull();
    }
    expect(call("https://ec.outlets.sa/s/demo.ec.outlets.sa/").status).toBe(404);
  });

  it("gives each store page one URL", () => {
    expect(call("https://ec.outlets.sa/Demo/p/x").headers.get("location")).toBe("https://ec.outlets.sa/demo/p/x");
    expect(call("https://ec.outlets.sa/demo/").headers.get("location")).toBe("https://ec.outlets.sa/demo");
  });

  it("redirects the old subdomain to the path form", () => {
    const r = call("https://demo.ec.outlets.sa/p/abaya?v=1");
    expect(r.status).toBe(308);
    expect(r.headers.get("location")).toBe("https://ec.outlets.sa/demo/p/abaya?v=1");
    expect(call("https://demo.ec.outlets.sa/").headers.get("location")).toBe("https://ec.outlets.sa/demo");
  });

  it("serves custom domains at the root, without a base path", () => {
    const r = call("https://charity.org.sa/c/water");
    expect(rewrite(r)).toBe("https://charity.org.sa/s/charity.org.sa/c/water");
    expect(forwarded(r, "x-store-base")).toBe("");
    expect(call("https://charity.org.sa/admin").status).toBe(404);
  });

  it("ignores a base path sent by the client", () => {
    const r = call("https://charity.org.sa/", { "x-store-base": "/other" });
    expect(forwarded(r, "x-store-base")).toBe("");
  });

  it("builds store links on the platform host", () => {
    expect(storeBaseUrl("demo")).toBe("https://ec.outlets.sa/demo");
  });
});

describe("platform robots.txt", () => {
  const txt = platformRobotsTxt("https://ec.outlets.sa/", [
    { slug: "demo", seo: {} },
    { slug: "quiet", seo: { allowAiCrawlers: false } },
  ]);
  it("closes platform and private store pages and lists each sitemap", () => {
    expect(txt).toContain("Disallow: /admin\n");
    expect(txt).toContain("Disallow: /*/checkout\n");
    expect(txt).toContain("Sitemap: https://ec.outlets.sa/demo/sitemap.xml");
    expect(txt).toContain("Sitemap: https://ec.outlets.sa/quiet/sitemap.xml");
  });
  it("closes a store to AI crawlers when it turned them off", () => {
    const gpt = txt.split("User-agent: GPTBot")[1]!.split("\n\n")[0]!;
    expect(gpt).toContain("Disallow: /quiet/");
    expect(gpt).not.toContain("Disallow: /demo/");
    expect(txt.split("User-agent: GPTBot")[0]).not.toContain("/quiet/");
  });
});
