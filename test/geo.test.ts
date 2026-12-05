/** Map-picked addresses: provider parsing, fallback order, KSA bounds, cache, and persistence on the order. */
import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { withStore } from "@/db/client";
import { order } from "@/db/schema";
import { geocodeShortAddress, parseGoogle, parseNominatim, parseSpl, resetGeoCache, reverseGeocode, mapsLink, type Fetcher } from "@/modules/geo";
import { createOrder } from "@/modules/checkout";
import { allow } from "@/lib/rate-limit";
import { checkoutBase, makePhysical, makeStore, uid } from "./helpers";

const SPL = {
  success: true,
  Addresses: [{ BuildingNumber: "2929", Street: "طريق الملك فهد", District: "حي العليا", City: "الرياض", PostCode: "12211", AdditionalNumber: "7788", ShortAddress: "RRRD 2929" }],
};
const GOOGLE = {
  status: "OK",
  results: [{
    formatted_address: "طريق الملك فهد، العليا، الرياض 12211",
    address_components: [
      { long_name: "2929", types: ["street_number"] },
      { long_name: "طريق الملك فهد", types: ["route"] },
      { long_name: "العليا", types: ["sublocality_level_1", "sublocality"] },
      { long_name: "الرياض", types: ["locality"] },
      { long_name: "12211", types: ["postal_code"] },
    ],
  }],
};
const NOMINATIM = {
  display_name: "طريق الملك فهد، حي العليا، الرياض، 12211، السعودية",
  address: { road: "طريق الملك فهد", suburb: "حي العليا", city: "الرياض", postcode: "12211", country_code: "sa" },
};

function fakeFetch(routes: Record<string, unknown | number>) {
  const calls: string[] = [];
  const f: Fetcher = async (url) => {
    calls.push(url);
    const host = new URL(url).host;
    const r = routes[host];
    if (r === undefined) throw new Error(`unexpected ${host}`);
    if (typeof r === "number") return new Response("err", { status: r });
    return Response.json(r);
  };
  return { f, calls };
}

beforeEach(() => resetGeoCache());

describe("provider parsing", () => {
  it("SPL national address gives the short address, building and postcode", () => {
    const a = parseSpl(SPL, 24.7, 46.6)!;
    expect(a).toMatchObject({ city: "الرياض", district: "العليا", street: "طريق الملك فهد", buildingNumber: "2929", postCode: "12211", shortAddress: "RRRD2929", source: "spl" });
    expect(parseSpl({ Addresses: null }, 1, 1)).toBeNull();
    expect(parseSpl({ Addresses: [{ ShortAddress: "bad" }] }, 1, 1)!.shortAddress).toBeUndefined();
  });

  it("Google and Nominatim map to the same fields", () => {
    expect(parseGoogle(GOOGLE, 24.7, 46.6)).toMatchObject({ city: "الرياض", district: "العليا", street: "طريق الملك فهد", buildingNumber: "2929", postCode: "12211" });
    expect(parseNominatim(NOMINATIM, 24.7, 46.6)).toMatchObject({ city: "الرياض", district: "العليا", street: "طريق الملك فهد", postCode: "12211" });
    expect(parseNominatim({ error: "Unable to geocode" }, 1, 1)).toBeNull();
  });
});

describe("reverseGeocode", () => {
  it("prefers SPL when its key is set", async () => {
    const { f, calls } = fakeFetch({ "apina.address.gov.sa": SPL, "nominatim.openstreetmap.org": NOMINATIM });
    const a = await reverseGeocode(24.69, 46.68, { splKey: "k", userAgent: "t", fetcher: f });
    expect(a?.source).toBe("spl");
    expect(calls).toHaveLength(1);
  });

  it("falls back SPL → Google → Nominatim on errors", async () => {
    const { f, calls } = fakeFetch({ "apina.address.gov.sa": 500, "maps.googleapis.com": 503, "nominatim.openstreetmap.org": NOMINATIM });
    const a = await reverseGeocode(24.69, 46.68, { splKey: "k", googleKey: "g", userAgent: "t", fetcher: f });
    expect(a?.source).toBe("nominatim");
    expect(calls.map((c) => new URL(c).host)).toEqual(["apina.address.gov.sa", "maps.googleapis.com", "nominatim.openstreetmap.org"]);
  });

  it("uses Nominatim with no keys, and caches by rounded point", async () => {
    const { f, calls } = fakeFetch({ "nominatim.openstreetmap.org": NOMINATIM });
    await reverseGeocode(24.712341, 46.671234, { userAgent: "t", fetcher: f });
    await reverseGeocode(24.712342, 46.671231, { userAgent: "t", fetcher: f });
    expect(calls).toHaveLength(1);
  });

  it("refuses points outside Saudi Arabia", async () => {
    const { f } = fakeFetch({});
    await expect(reverseGeocode(51.5, -0.12, { userAgent: "t", fetcher: f })).rejects.toThrow();
  });

  it("builds a maps link for the courier", () => {
    expect(mapsLink(24.7, 46.6)).toBe("https://www.google.com/maps?q=24.7,46.6");
  });
});

// Google returns the short national address as the building's "premise" component.
const GOOGLE_SHORT = {
  status: "OK",
  results: [{
    formatted_address: "RRRD2929، طريق الملك فهد، العليا، الرياض 12211",
    geometry: { location: { lat: 24.6995, lng: 46.6849 } },
    address_components: [
      { long_name: "RRRD2929", short_name: "RRRD2929", types: ["premise"] },
      { long_name: "طريق الملك فهد", types: ["route"] },
      { long_name: "العليا", types: ["sublocality_level_1", "sublocality"] },
      { long_name: "الرياض", types: ["locality"] },
      { long_name: "12211", types: ["postal_code"] },
    ],
  }],
};

describe("short national address via Google", () => {
  beforeEach(() => resetGeoCache());

  it("reads the short address from the premise component and takes the building number from it", () => {
    expect(parseGoogle(GOOGLE_SHORT, 24.7, 46.68)).toMatchObject({ shortAddress: "RRRD2929", buildingNumber: "2929", postCode: "12211", city: "الرياض" });
  });

  it("falls back to the formatted address, and ignores non-matching premises", () => {
    const r = structuredClone(GOOGLE_SHORT);
    r.results[0]!.address_components[0] = { long_name: "برج المملكة", short_name: "برج المملكة", types: ["premise"] };
    r.results[0]!.formatted_address = "RRRD 2929، الرياض";
    expect(parseGoogle(r, 24.7, 46.68)!.shortAddress).toBe("RRRD2929");
    r.results[0]!.formatted_address = "الرياض";
    expect(parseGoogle(r, 24.7, 46.68)!.shortAddress).toBeUndefined();
    expect(parseGoogle(GOOGLE, 24.7, 46.6)!.shortAddress).toBeUndefined();
  });

  it("reverse geocoding through Google now fills the short address", async () => {
    const { f } = fakeFetch({ "maps.googleapis.com": GOOGLE_SHORT });
    const a = await reverseGeocode(24.6995, 46.6849, { googleKey: "g", userAgent: "t", fetcher: f });
    expect(a).toMatchObject({ source: "google", shortAddress: "RRRD2929" });
  });

  it("turns a typed short address into a point and fields, once per code", async () => {
    const { f, calls } = fakeFetch({ "maps.googleapis.com": GOOGLE_SHORT });
    const a = await geocodeShortAddress("rrrd 2929", { googleKey: "g", userAgent: "t", fetcher: f });
    expect(a).toMatchObject({ lat: 24.6995, lng: 46.6849, shortAddress: "RRRD2929", district: "العليا", buildingNumber: "2929" });
    const u = new URL(calls[0]!);
    expect(u.searchParams.get("address")).toBe("RRRD2929");
    expect(u.searchParams.get("components")).toBe("country:SA");
    await geocodeShortAddress("RRRD2929", { googleKey: "g", userAgent: "t", fetcher: f });
    expect(calls).toHaveLength(1);
  });

  it("returns null without a key, for bad codes, for no result, and outside Saudi Arabia", async () => {
    const { f, calls } = fakeFetch({ "maps.googleapis.com": { status: "ZERO_RESULTS", results: [] } });
    expect(await geocodeShortAddress("RRRD2929", { userAgent: "t", fetcher: f })).toBeNull();
    expect(await geocodeShortAddress("RRR2929", { googleKey: "g", userAgent: "t", fetcher: f })).toBeNull();
    expect(calls).toHaveLength(0);
    expect(await geocodeShortAddress("ABCD1234", { googleKey: "g", userAgent: "t", fetcher: f })).toBeNull();
    const abroad = structuredClone(GOOGLE_SHORT);
    abroad.results[0]!.geometry.location = { lat: 51.5, lng: -0.12 };
    const g2 = fakeFetch({ "maps.googleapis.com": abroad });
    expect(await geocodeShortAddress("LOND1234", { googleKey: "g", userAgent: "t", fetcher: g2.f })).toBeNull();
  });
});

describe("checkout with a map pin", () => {
  it("stores the pin, building number and postcode on the order", async () => {
    const { actor, store } = await makeStore();
    const p = await makePhysical(actor);
    const o = await createOrder(
      store.id,
      { ...checkoutBase, cart: [{ variantId: p.variants[0]!.id, quantity: 1 }], address: { city: "الرياض", district: "العليا", buildingNumber: "2929", postCode: "12211", lat: 24.69, lng: 46.68 } },
      `k-${uid()}`,
    );
    const [row] = await withStore(store.id, (tx) => tx.select().from(order).where(eq(order.id, o.orderId)));
    expect(row!.shippingAddress).toMatchObject({ lat: 24.69, lng: 46.68, buildingNumber: "2929", postCode: "12211" });
  });

  it("rejects a pin outside the kingdom or half a pin", async () => {
    const { actor, store } = await makeStore();
    const p = await makePhysical(actor);
    const cart = [{ variantId: p.variants[0]!.id, quantity: 1 }];
    await expect(createOrder(store.id, { ...checkoutBase, cart, address: { city: "لندن", lat: 51.5, lng: -0.1 } }, `k-${uid()}`)).rejects.toThrow();
    await expect(createOrder(store.id, { ...checkoutBase, cart, address: { city: "الرياض", lat: 24.7 } }, `k-${uid()}`)).rejects.toThrow();
  });
});

describe("rate limit", () => {
  it("allows up to the limit per window", () => {
    const k = `t-${uid()}`;
    const results = Array.from({ length: 4 }, () => allow(k, 3, 60_000, 1000));
    expect(results).toEqual([true, true, true, false]);
    expect(allow(k, 3, 60_000, 62_000)).toBe(true);
  });
});
