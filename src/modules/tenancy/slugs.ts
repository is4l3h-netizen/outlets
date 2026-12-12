/** Store slugs: the first path segment of a store on the platform host (ec.outlets.sa/<slug>). */
export const STORE_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$/;

/** First path segments the platform itself uses, so no store can take them. */
export const RESERVED_SLUGS = new Set([
  "admin", "api", "sandbox", "invite", "s", "fonts", "static", "public", "assets", "media",
  "login", "logout", "signup", "register", "account", "accounts", "dashboard", "settings",
  "robots.txt", "sitemap.xml", "llms.txt", "favicon.ico", "www", "app", "help", "support",
  "docs", "blog", "about", "terms", "privacy", "status", "health",
]);

/** Request header the proxy sets on storefront requests: the store's public base path ("/demo" or ""). */
export const STORE_BASE_HEADER = "x-store-base";
/** Path inside the store ("/p/x?y=1"), set alongside STORE_BASE_HEADER. */
export const STORE_PATH_HEADER = "x-store-path";
