export const CONSENT_COOKIE = "oc";

/** Pure event mapping, safe to import in client components. */
export type AnalyticsItem = { id: string; name: string; priceHalalas: number; quantity: number };
export type AnalyticsEvent = {
  name: "view_item" | "begin_checkout" | "purchase";
  valueHalalas: number;
  currency: string;
  items: AnalyticsItem[];
  /** Order number for purchase (transaction_id / Meta eventID). */
  transactionId?: string;
  shippingHalalas?: number;
  taxHalalas?: number;
};

const sar = (h: number) => Math.round(h) / 100;

/** GA4 recommended e-commerce event parameters. */
export function ga4Params(e: AnalyticsEvent) {
  return {
    currency: e.currency,
    value: sar(e.valueHalalas),
    ...(e.transactionId ? { transaction_id: e.transactionId } : {}),
    ...(e.shippingHalalas != null ? { shipping: sar(e.shippingHalalas) } : {}),
    ...(e.taxHalalas != null ? { tax: sar(e.taxHalalas) } : {}),
    items: e.items.map((i) => ({ item_id: i.id, item_name: i.name, price: sar(i.priceHalalas), quantity: i.quantity })),
  };
}

const META_NAMES = { view_item: "ViewContent", begin_checkout: "InitiateCheckout", purchase: "Purchase" } as const;

/** Meta Pixel standard event name, parameters and options. */
export function metaEvent(e: AnalyticsEvent) {
  return {
    name: META_NAMES[e.name],
    params: {
      currency: e.currency,
      value: sar(e.valueHalalas),
      content_type: "product",
      content_ids: e.items.map((i) => i.id),
      contents: e.items.map((i) => ({ id: i.id, quantity: i.quantity })),
      num_items: e.items.reduce((n, i) => n + i.quantity, 0),
    },
    options: e.transactionId ? { eventID: `order-${e.transactionId}` } : undefined,
  };
}
