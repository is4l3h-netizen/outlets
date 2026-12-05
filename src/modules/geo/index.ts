/**
 * Reverse geocoding for the checkout map: a point picked on the map (or the
 * device's location) becomes address fields. Providers, first available wins:
 *   1. SPL National Address (العنوان الوطني) when SPL_API_KEY is set: short address, building, postcode.
 *   2. Google Geocoding when GOOGLE_MAPS_API_KEY is set. Google now returns the
 *      short national address too (as the building's "premise" component), and
 *      can geocode a typed short address back to a point: see geocodeShortAddress.
 *   3. OpenStreetMap Nominatim (no key; ≤1 request/second per its usage policy).
 * Results are cached by rounded coordinates.
 */
import { z } from "zod";

export type GeoAddress = {
  lat: number;
  lng: number;
  city?: string;
  district?: string;
  street?: string;
  buildingNumber?: string;
  postCode?: string;
  additionalNumber?: string;
  /** Saudi short national address, e.g. RRRD2929 (SPL, or Google where it has it). */
  shortAddress?: string;
  formatted?: string;
  source: "spl" | "google" | "nominatim";
};

/** Rough bounding box of Saudi Arabia; points outside are refused. */
export const KSA_BOUNDS = { minLat: 16, maxLat: 32.3, minLng: 34.4, maxLng: 55.7 };

export const pointSchema = z.object({
  lat: z.coerce.number().min(KSA_BOUNDS.minLat).max(KSA_BOUNDS.maxLat),
  lng: z.coerce.number().min(KSA_BOUNDS.minLng).max(KSA_BOUNDS.maxLng),
});

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

const clean = (s: unknown) => (typeof s === "string" && s.trim() ? s.trim() : undefined);
const stripPrefix = (s?: string) => s?.replace(/^(حي|مدينة)\s+/, "");

// ───────────── provider response parsers (exported for tests) ─────────────

export function parseSpl(json: any, lat: number, lng: number): GeoAddress | null {
  const a = json?.Addresses?.[0];
  if (!a) return null;
  const shortAddress = clean(a.ShortAddress)?.replace(/\s/g, "").toUpperCase();
  return {
    lat,
    lng,
    city: clean(a.City),
    district: stripPrefix(clean(a.District)),
    street: clean(a.Street),
    buildingNumber: clean(a.BuildingNumber),
    postCode: clean(a.PostCode),
    additionalNumber: clean(a.AdditionalNumber),
    shortAddress: shortAddress && /^[A-Z]{4}\d{4}$/.test(shortAddress) ? shortAddress : undefined,
    formatted: [clean(a.BuildingNumber), clean(a.Street), clean(a.District), clean(a.City), clean(a.PostCode)].filter(Boolean).join("، ") || undefined,
    source: "spl",
  };
}

export const SHORT_ADDRESS_RE = /^[A-Z]{4}\d{4}$/;
export const normalizeShortAddress = (s?: string) => {
  const v = s?.replace(/[\s-]/g, "").toUpperCase();
  return v && SHORT_ADDRESS_RE.test(v) ? v : undefined;
};

/** Looks for the short address in Google's components (premise first), then in the formatted address. */
function googleShortAddress(r: any): string | undefined {
  const comps: any[] = r.address_components ?? [];
  const ordered = [...comps.filter((c) => c.types?.includes("premise")), ...comps];
  for (const c of ordered) {
    const v = normalizeShortAddress(c.short_name) ?? normalizeShortAddress(c.long_name);
    if (v) return v;
  }
  const m = typeof r.formatted_address === "string" ? r.formatted_address.match(/\b([A-Z]{4})\s?(\d{4})\b/) : null;
  return m ? `${m[1]}${m[2]}` : undefined;
}

export function parseGoogle(json: any, lat?: number, lng?: number): GeoAddress | null {
  const r = json?.results?.[0];
  if (!r) return null;
  const comp = (type: string) => r.address_components?.find((c: any) => c.types?.includes(type))?.long_name as string | undefined;
  const shortAddress = googleShortAddress(r);
  return {
    lat: lat ?? r.geometry?.location?.lat,
    lng: lng ?? r.geometry?.location?.lng,
    city: comp("locality") ?? comp("administrative_area_level_2"),
    district: stripPrefix(comp("sublocality_level_1") ?? comp("sublocality") ?? comp("neighborhood")),
    street: comp("route"),
    // The 4 digits of the short address are the building number.
    buildingNumber: comp("street_number") ?? shortAddress?.slice(4),
    shortAddress,
    postCode: comp("postal_code"),
    formatted: clean(r.formatted_address),
    source: "google",
  };
}

export function parseNominatim(json: any, lat: number, lng: number): GeoAddress | null {
  const a = json?.address;
  if (!a || json?.error) return null;
  return {
    lat,
    lng,
    city: clean(a.city) ?? clean(a.town) ?? clean(a.village) ?? clean(a.state_district),
    district: stripPrefix(clean(a.suburb) ?? clean(a.neighbourhood) ?? clean(a.quarter) ?? clean(a.city_district)),
    street: clean(a.road),
    buildingNumber: clean(a.house_number),
    postCode: clean(a.postcode),
    formatted: clean(json.display_name),
    source: "nominatim",
  };
}

// ───────────── reverse geocoding ─────────────

const cache = new Map<string, GeoAddress | null>();
const CACHE_MAX = 5000;
let nominatimQueue: Promise<unknown> = Promise.resolve();

function remember(key: string, v: GeoAddress | null) {
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
  cache.set(key, v);
  return v;
}

export function resetGeoCache() {
  cache.clear();
  shortCache.clear();
}

export type GeoConfig = { splKey?: string; googleKey?: string; userAgent: string; fetcher?: Fetcher };

export function geoConfigFromEnv(): GeoConfig {
  return {
    splKey: process.env.SPL_API_KEY || undefined,
    googleKey: process.env.GOOGLE_MAPS_API_KEY || undefined,
    userAgent: process.env.GEOCODER_USER_AGENT || "outlets-platform/0.1",
  };
}

export async function reverseGeocode(latIn: number, lngIn: number, cfg: GeoConfig = geoConfigFromEnv()): Promise<GeoAddress | null> {
  const { lat, lng } = pointSchema.parse({ lat: latIn, lng: lngIn });
  const key = `${lat.toFixed(5)},${lng.toFixed(5)}`;
  if (cache.has(key)) return cache.get(key)!;
  const f = cfg.fetcher ?? fetch;
  const get = async (url: string, headers: Record<string, string> = {}) => {
    const res = await f(url, { headers: { Accept: "application/json", ...headers }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`geocoder ${res.status}`);
    return res.json();
  };

  if (cfg.splKey) {
    try {
      const url = `https://apina.address.gov.sa/NationalAddress/v3.1/address/address-geocode?language=A&format=JSON&encode=utf8&lat=${lat}&long=${lng}&api_key=${encodeURIComponent(cfg.splKey)}`;
      const r = parseSpl(await get(url), lat, lng);
      if (r) return remember(key, r);
    } catch (e) {
      console.warn("[geo] SPL failed, falling back", (e as Error).message);
    }
  }
  if (cfg.googleKey) {
    try {
      const url = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&language=ar&region=sa&key=${encodeURIComponent(cfg.googleKey)}`;
      const r = parseGoogle(await get(url), lat, lng);
      if (r) return remember(key, r);
    } catch (e) {
      console.warn("[geo] Google failed, falling back", (e as Error).message);
    }
  }
  // Nominatim: serialize calls and keep ≥1 s between them (usage policy).
  const run = nominatimQueue.then(async () => {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&accept-language=ar&lat=${lat}&lon=${lng}`;
    try {
      return parseNominatim(await get(url, { "User-Agent": cfg.userAgent }), lat, lng);
    } finally {
      await new Promise((r) => setTimeout(r, cfg.fetcher ? 0 : 1000));
    }
  });
  nominatimQueue = run.catch(() => undefined);
  return remember(key, await run);
}

// ───────────── short address → point ─────────────

const shortCache = new Map<string, GeoAddress | null>();

/**
 * Turns a typed short national address (e.g. RRRD2929) into a point and address
 * fields, using Google Geocoding. Returns null when no key is set, nothing is
 * found, or the result is outside Saudi Arabia.
 */
export async function geocodeShortAddress(code: string, cfg: GeoConfig = geoConfigFromEnv()): Promise<GeoAddress | null> {
  const v = normalizeShortAddress(code);
  if (!v || !cfg.googleKey) return null;
  if (shortCache.has(v)) return shortCache.get(v)!;
  const f = cfg.fetcher ?? fetch;
  const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${v}&components=country:SA&language=ar&region=sa&key=${encodeURIComponent(cfg.googleKey)}`;
  const res = await f(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`geocoder ${res.status}`);
  const r = parseGoogle(await res.json());
  const ok = r && pointSchema.safeParse({ lat: r.lat, lng: r.lng }).success ? { ...r, shortAddress: r.shortAddress ?? v } : null;
  if (shortCache.size >= CACHE_MAX) shortCache.delete(shortCache.keys().next().value!);
  shortCache.set(v, ok);
  return ok;
}

/** The store's own Google key (from the dashboard) wins over the platform's. */
export async function geoConfigForStore(storeId: string): Promise<GeoConfig> {
  const { mapsKey } = await import("../integrations");
  return { ...geoConfigFromEnv(), googleKey: await mapsKey(storeId) };
}

export const shortAddressLookupEnabled = async (storeId: string) => Boolean((await geoConfigForStore(storeId)).googleKey);

/** Link for the courier / order screen. */
export const mapsLink = (lat: number, lng: number) => `https://www.google.com/maps?q=${lat},${lng}`;
