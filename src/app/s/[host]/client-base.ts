/** Browser side: the store's base path ("/demo" or ""), from the attribute the store layout renders. */
export function clientStoreBase() {
  if (typeof document === "undefined") return "";
  const b = document.querySelector("[data-store-base]")?.getAttribute("data-store-base") ?? "";
  return /^\/[a-z0-9-]+$/.test(b) ? b : "";
}
