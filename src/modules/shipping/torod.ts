/**
 * Torod adapter. Torod's API documentation is shared with merchants after
 * onboarding (help.torod.co points to their sales team), so this adapter is
 * deliberately not implemented yet: wiring it is one file once the staging
 * credentials and docs arrive. Until then stores use the sandbox carrier or
 * manual shipping (carrier name + tracking number entered by staff).
 */
import type { ShippingProvider } from "./provider";

const pending = () => {
  throw new Error("Torod API not connected yet: awaiting Torod staging credentials and API documentation");
};

export const torod: ShippingProvider = {
  name: "torod",
  rates: async () => pending(),
  createShipment: async () => pending(),
  track: async () => pending(),
  cancel: async () => pending(),
  verifyWebhook: () => null,
};
