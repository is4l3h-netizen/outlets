import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["sharp", "@node-rs/argon2", "pg-boss"],
  experimental: { serverActions: { bodySizeLimit: "50mb" } },
  poweredByHeader: false,
  // Put <title>/<meta> in the initial <head> for every client, not only known bots:
  // AI answer engines and audit tools are not all on Next's bot list.
  htmlLimitedBots: /.*/,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
        ],
      },
    ];
  },
};

export default nextConfig;
