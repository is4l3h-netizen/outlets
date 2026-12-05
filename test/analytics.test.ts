/** Analytics: per-store IDs (validation, permissions) and GA4 / Meta event mapping. */
import { describe, expect, it } from "vitest";
import { getAnalytics, ga4Params, metaEvent, saveAnalytics, type AnalyticsEvent } from "@/modules/analytics";
import { makeMember, makeStore } from "./helpers";

const purchase: AnalyticsEvent = {
  name: "purchase",
  currency: "SAR",
  valueHalalas: 28400,
  transactionId: "1001",
  shippingHalalas: 2500,
  taxHalalas: 3704,
  items: [{ id: "ABY-M", name: "عباية", priceHalalas: 24900, quantity: 1 }],
};

describe("analytics settings", () => {
  it("saves trimmed IDs, blanks turn a tool off", async () => {
    const { store, actor } = await makeStore();
    expect(await getAnalytics(store.id)).toEqual({});
    await saveAnalytics(actor, { ga4Id: " g-ab12cd34ef ", metaPixelId: "1234567890123456" });
    expect(await getAnalytics(store.id)).toEqual({ ga4Id: "G-AB12CD34EF", metaPixelId: "1234567890123456" });
    await saveAnalytics(actor, { ga4Id: "", metaPixelId: "1234567890123456" });
    expect(await getAnalytics(store.id)).toEqual({ metaPixelId: "1234567890123456" });
  });

  it("rejects malformed IDs (they end up in a script URL)", async () => {
    const { actor } = await makeStore();
    await expect(saveAnalytics(actor, { ga4Id: "UA-1234-1" })).rejects.toThrow();
    await expect(saveAnalytics(actor, { ga4Id: 'G-1"><script>' })).rejects.toThrow();
    await expect(saveAnalytics(actor, { metaPixelId: "abc" })).rejects.toThrow();
  });

  it("marketers can set it, order staff cannot", async () => {
    const { store } = await makeStore();
    const { actor: marketer } = await makeMember(store.id, "marketer");
    const { actor: staff } = await makeMember(store.id, "orders");
    await saveAnalytics(marketer, { ga4Id: "G-ABCDE12345" });
    await expect(saveAnalytics(staff, { ga4Id: "G-ABCDE12345" })).rejects.toThrow();
  });
});

describe("event mapping", () => {
  it("GA4 purchase uses riyals and the order number", () => {
    expect(ga4Params(purchase)).toEqual({
      currency: "SAR",
      value: 284,
      transaction_id: "1001",
      shipping: 25,
      tax: 37.04,
      items: [{ item_id: "ABY-M", item_name: "عباية", price: 249, quantity: 1 }],
    });
  });

  it("Meta Purchase carries an eventID for de-duplication", () => {
    const m = metaEvent(purchase);
    expect(m.name).toBe("Purchase");
    expect(m.params).toMatchObject({ currency: "SAR", value: 284, content_ids: ["ABY-M"], num_items: 1 });
    expect(m.options).toEqual({ eventID: "order-1001" });
    expect(metaEvent({ ...purchase, name: "view_item", transactionId: undefined }).name).toBe("ViewContent");
    expect(metaEvent({ ...purchase, name: "begin_checkout" }).name).toBe("InitiateCheckout");
  });
});
