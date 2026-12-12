/**
 * Database schema. Every table that belongs to a store carries `store_id NOT NULL`
 * and is protected by a row-level security policy (see drizzle/0001_rls.sql).
 * Money is always stored as integer halalas (1 SAR = 100 halalas).
 */
import { sql } from "drizzle-orm";
import {
  pgTable,
  uuid,
  text,
  integer,
  boolean,
  timestamp,
  jsonb,
  bigserial,
  uniqueIndex,
  index,
  pgEnum,
  check,
  primaryKey,
} from "drizzle-orm/pg-core";

export type I18nText = { ar: string; en?: string };

const id = () => uuid("id").primaryKey().default(sql`gen_random_uuid()`);
const storeId = () => uuid("store_id").notNull().references(() => store.id, { onDelete: "cascade" });
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

// ───────────────────────────── tenancy ─────────────────────────────

export const storeKind = pgEnum("store_kind", ["commerce", "charity"]);

export const store = pgTable("store", {
  id: id(),
  slug: text("slug").notNull().unique(),
  kind: storeKind("kind").notNull().default("commerce"),
  name: jsonb("name").$type<I18nText>().notNull(),
  defaultLocale: text("default_locale").notNull().default("ar"),
  locales: text("locales").array().notNull().default(sql`ARRAY['ar']::text[]`),
  currency: text("currency").notNull().default("SAR"),
  /** VAT in basis points; 1500 = 15%. Prices are entered VAT-inclusive. */
  vatRateBp: integer("vat_rate_bp").notNull().default(1500),
  vatNumber: text("vat_number"),
  /** Flat shipping fee used until a carrier (Torod) is connected. */
  flatShippingHalalas: integer("flat_shipping_halalas").notNull().default(2500),
  theme: jsonb("theme").$type<{ primary: string; accent: string; logoKey?: string }>()
    .notNull()
    .default({ primary: "#0f766e", accent: "#f59e0b" }),
  orderSeq: integer("order_seq").notNull().default(1000),
  refundLimitHalalas: integer("refund_limit_halalas").notNull().default(50000),
  /** Search and answer-engine settings for the whole store. */
  seo: jsonb("seo").$type<StoreSeo>().notNull().default({}),
  /** Cash on delivery: off by default; extra fee and a cap on the order total. */
  cod: jsonb("cod").$type<CodSettings>().notNull().default({ enabled: false, feeHalalas: 0, maxHalalas: 200000 }),
  /** Measurement IDs (GA4, Meta Pixel). Scripts load only after the visitor consents. */
  analytics: jsonb("analytics").$type<StoreAnalytics>().notNull().default({}),
  /** Identity the e-commerce law requires on the storefront (CR, address, contact). */
  legal: jsonb("legal").$type<StoreLegal>().notNull().default({}),
  /** Store policies (returns, shipping, privacy, terms); empty → the platform's default text. */
  policies: jsonb("policies").$type<StorePolicies>().notNull().default({}),
  createdAt: createdAt(),
});

export type StoreLegal = {
  /** Registered name of the business (may differ from the store name). */
  legalName?: string;
  /** Commercial registration (السجل التجاري) or freelance document (وثيقة العمل الحر) number. */
  crNumber?: string;
  crKind?: "cr" | "freelance";
  /** Saudi Business Center e-commerce authentication (توثيق) page. */
  businessCenterUrl?: string;
  address?: string;
  phone?: string;
  email?: string;
};

export type PolicyKind = "returns" | "shipping" | "privacy" | "terms";
export type StorePolicies = Partial<Record<PolicyKind, string>>;

export type StoreAnalytics = { ga4Id?: string; metaPixelId?: string };

export type CodSettings = { enabled: boolean; feeHalalas: number; maxHalalas: number };

export type StoreSeo = {
  /** Home page title and description (fall back to the store name). */
  title?: string;
  description?: string;
  /** Short "about the store" paragraph: used on the home page, in Organization data and llms.txt. */
  about?: string;
  /** Content of Google Search Console / Bing Webmaster verification meta tags. */
  googleVerification?: string;
  bingVerification?: string;
  /** Let AI search crawlers (GPTBot, OAI-SearchBot, ClaudeBot, PerplexityBot…) read the store. Default true. */
  allowAiCrawlers?: boolean;
  /** Store-level questions and answers (shipping, returns, payment) shown on the home page. */
  faq?: { q: string; a: string }[];
};

export type ProductSeo = {
  title?: string;
  description?: string;
  keywords?: string;
  faq?: { q: string; a: string }[];
};

export const domainKind = pgEnum("domain_kind", ["subdomain", "custom"]);

export const storeDomain = pgTable("store_domain", {
  id: id(),
  storeId: storeId(),
  hostname: text("hostname").notNull().unique(),
  kind: domainKind("kind").notNull(),
  verifiedAt: timestamp("verified_at", { withTimezone: true }),
  createdAt: createdAt(),
});

// ───────────────────────────── identity ─────────────────────────────

/** Platform-wide account (staff of one or more stores, or a platform admin). */
export const account = pgTable("account", {
  id: id(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  totpSecret: text("totp_secret"),
  totpEnabledAt: timestamp("totp_enabled_at", { withTimezone: true }),
  isPlatformAdmin: boolean("is_platform_admin").notNull().default(false),
  createdAt: createdAt(),
});

export const role = pgEnum("member_role", ["owner", "manager", "orders", "marketer", "charity_admin"]);

export const membership = pgTable(
  "membership",
  {
    id: id(),
    storeId: storeId(),
    accountId: uuid("account_id").notNull().references(() => account.id, { onDelete: "cascade" }),
    role: role("role").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("membership_store_account").on(t.storeId, t.accountId)],
);

export const invitation = pgTable("invitation", {
  id: id(),
  storeId: storeId(),
  email: text("email").notNull(),
  role: role("role").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  invitedBy: uuid("invited_by").notNull().references(() => account.id),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  acceptedAt: timestamp("accepted_at", { withTimezone: true }),
  createdAt: createdAt(),
});

export const session = pgTable("session", {
  id: id(),
  accountId: uuid("account_id").notNull().references(() => account.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  activeStoreId: uuid("active_store_id"),
  mfaPassed: boolean("mfa_passed").notNull().default(false),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: createdAt(),
});

export const auditLog = pgTable(
  "audit_log",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    /** NULL for platform-level events. */
    storeId: uuid("store_id").references(() => store.id, { onDelete: "cascade" }),
    actorAccountId: uuid("actor_account_id"),
    action: text("action").notNull(),
    target: text("target"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [index("audit_log_store_created").on(t.storeId, t.createdAt)],
);

// ───────────────────────────── catalog ─────────────────────────────

export const productType = pgEnum("product_type", ["physical", "digital"]);
export const productStatus = pgEnum("product_status", ["draft", "active", "archived"]);

export const product = pgTable(
  "product",
  {
    id: id(),
    storeId: storeId(),
    type: productType("type").notNull(),
    status: productStatus("status").notNull().default("draft"),
    slug: text("slug").notNull(),
    title: jsonb("title").$type<I18nText>().notNull(),
    description: jsonb("description").$type<I18nText>().notNull().default({ ar: "" }),
    /** Option names, e.g. [{ar:"المقاس"}, {ar:"اللون"}]. */
    options: jsonb("options").$type<I18nText[]>().notNull().default([]),
    seo: jsonb("seo").$type<ProductSeo>().notNull().default({}),
    createdAt: createdAt(),
    /** Content changes (shown as "آخر تحديث" and used as the sitemap lastmod). */
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("product_store_slug").on(t.storeId, t.slug)],
);

export const productVariant = pgTable(
  "product_variant",
  {
    id: id(),
    storeId: storeId(),
    productId: uuid("product_id").notNull().references(() => product.id, { onDelete: "cascade" }),
    sku: text("sku").notNull(),
    optionValues: jsonb("option_values").$type<string[]>().notNull().default([]),
    priceHalalas: integer("price_halalas").notNull(),
    compareAtHalalas: integer("compare_at_halalas"),
    trackInventory: boolean("track_inventory").notNull().default(true),
    stockOnHand: integer("stock_on_hand").notNull().default(0),
    stockReserved: integer("stock_reserved").notNull().default(0),
    weightGrams: integer("weight_grams"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("variant_store_sku").on(t.storeId, t.sku),
    check("variant_price_nonneg", sql`${t.priceHalalas} >= 0`),
    check("variant_stock_nonneg", sql`${t.stockOnHand} >= 0 AND ${t.stockReserved} >= 0`),
    check("variant_reserved_lte_onhand", sql`NOT ${t.trackInventory} OR ${t.stockReserved} <= ${t.stockOnHand}`),
  ],
);

export const productImage = pgTable("product_image", {
  id: id(),
  storeId: storeId(),
  productId: uuid("product_id").notNull().references(() => product.id, { onDelete: "cascade" }),
  originalKey: text("original_key").notNull(),
  /** Filled by the worker: { "w320.avif": key, "w320.webp": key, ... } */
  renditions: jsonb("renditions").$type<Record<string, string>>().notNull().default({}),
  alt: jsonb("alt").$type<I18nText>().notNull().default({ ar: "" }),
  position: integer("position").notNull().default(0),
  createdAt: createdAt(),
});

/** Private file sold as a digital product. Never has a public URL. */
export const digitalAsset = pgTable("digital_asset", {
  id: id(),
  storeId: storeId(),
  productId: uuid("product_id").notNull().references(() => product.id, { onDelete: "cascade" }),
  storageKey: text("storage_key").notNull(),
  filename: text("filename").notNull(),
  contentType: text("content_type").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  sha256: text("sha256").notNull(),
  createdAt: createdAt(),
});

// ───────────────────────────── donations (catalog side) ─────────────────────────────

export const campaignStatus = pgEnum("campaign_status", [
  "sandbox_only",
  "pending_review",
  "live",
  "suspended",
  "closed",
  "reported",
]);

export const campaign = pgTable(
  "campaign",
  {
    id: id(),
    storeId: storeId(),
    slug: text("slug").notNull(),
    title: jsonb("title").$type<I18nText>().notNull(),
    description: jsonb("description").$type<I18nText>().notNull().default({ ar: "" }),
    purpose: text("purpose").notNull(),
    beneficiaries: text("beneficiaries").notNull(),
    goalHalalas: integer("goal_halalas").notNull(),
    suggestedAmounts: integer("suggested_amounts").array().notNull(),
    licenseNumber: text("license_number"),
    licensingAuthority: text("licensing_authority"),
    approvedIban: text("approved_iban"),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    status: campaignStatus("status").notNull().default("sandbox_only"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("campaign_store_slug").on(t.storeId, t.slug)],
);

export const charityDocType = pgEnum("charity_doc_type", [
  "charity_license",
  "campaign_license",
  "authority_approval",
]);

export const charityDocument = pgTable("charity_document", {
  id: id(),
  storeId: storeId(),
  campaignId: uuid("campaign_id").references(() => campaign.id, { onDelete: "cascade" }),
  type: charityDocType("type").notNull(),
  number: text("number").notNull(),
  issuedAt: timestamp("issued_at", { withTimezone: true }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  storageKey: text("storage_key"),
  createdAt: createdAt(),
});

// ───────────────────────────── customers ─────────────────────────────

/** Customers are per store: the same phone in two stores is two records. */
export const customer = pgTable(
  "customer",
  {
    id: id(),
    storeId: storeId(),
    phone: text("phone"),
    email: text("email"),
    name: text("name"),
    marketingConsentAt: timestamp("marketing_consent_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("customer_store_phone").on(t.storeId, t.phone)],
);

// ───────────────────────────── orders ─────────────────────────────

export const orderKind = pgEnum("order_kind", ["purchase", "donation"]);
export const orderStatus = pgEnum("order_status", [
  "pending_payment",
  "paid",
  "expired",
  "cancelled",
  "partially_refunded",
  "refunded",
  /** Cash on delivery: confirmed and stock taken; paid when the money is collected. */
  "awaiting_cod",
]);
export const orderPaymentMethod = pgEnum("order_payment_method", ["online", "cod"]);
export const fulfillmentStatus = pgEnum("fulfillment_status", [
  "unfulfilled",
  "label_created",
  "in_transit",
  "delivered",
  "returned",
  "digital_delivered",
  "ready_for_pickup",
  "not_required",
]);

export type Address = {
  shortAddress?: string; // العنوان الوطني المختصر
  city: string;
  district?: string;
  street?: string;
  details?: string;
  buildingNumber?: string;
  postCode?: string;
  /** Pin from the checkout map, for the courier. */
  lat?: number;
  lng?: number;
};

export type ConsentState = { analytics: boolean; ads: boolean; at: string };

export const order = pgTable(
  "order",
  {
    id: id(),
    storeId: storeId(),
    number: integer("number").notNull(),
    kind: orderKind("kind").notNull(),
    status: orderStatus("status").notNull().default("pending_payment"),
    fulfillmentStatus: fulfillmentStatus("fulfillment_status").notNull().default("unfulfilled"),
    currency: text("currency").notNull().default("SAR"),
    subtotalHalalas: integer("subtotal_halalas").notNull(),
    shippingHalalas: integer("shipping_halalas").notNull(),
    /** VAT contained in the total (prices are VAT-inclusive). */
    vatHalalas: integer("vat_halalas").notNull(),
    totalHalalas: integer("total_halalas").notNull(),
    paymentMethod: orderPaymentMethod("payment_method").notNull().default("online"),
    /** Cash-on-delivery fee, part of the total. */
    codFeeHalalas: integer("cod_fee_halalas").notNull().default(0),
    refundedHalalas: integer("refunded_halalas").notNull().default(0),
    customerId: uuid("customer_id").references(() => customer.id),
    contactPhone: text("contact_phone"),
    contactEmail: text("contact_email"),
    contactName: text("contact_name"),
    shippingAddress: jsonb("shipping_address").$type<Address>(),
    consent: jsonb("consent").$type<ConsentState>(),
    idempotencyKey: text("idempotency_key").notNull(),
    resumeTokenHash: text("resume_token_hash"),
    resumeExpiresAt: timestamp("resume_expires_at", { withTimezone: true }),
    reservationExpiresAt: timestamp("reservation_expires_at", { withTimezone: true }),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("order_store_number").on(t.storeId, t.number),
    uniqueIndex("order_store_idem").on(t.storeId, t.idempotencyKey),
    index("order_pending_expiry").on(t.status, t.reservationExpiresAt),
    check("order_total_consistent", sql`${t.totalHalalas} = ${t.subtotalHalalas} + ${t.shippingHalalas} + ${t.codFeeHalalas}`),
  ],
);

export const orderLine = pgTable("order_line", {
  id: id(),
  storeId: storeId(),
  orderId: uuid("order_id").notNull().references(() => order.id, { onDelete: "cascade" }),
  variantId: uuid("variant_id").references(() => productVariant.id),
  productType: productType("product_type").notNull(),
  title: jsonb("title").$type<I18nText>().notNull(),
  sku: text("sku"),
  unitPriceHalalas: integer("unit_price_halalas").notNull(),
  quantity: integer("quantity").notNull(),
  lineTotalHalalas: integer("line_total_halalas").notNull(),
});

export const reservationStatus = pgEnum("reservation_status", ["active", "released", "committed"]);

export const inventoryReservation = pgTable("inventory_reservation", {
  id: id(),
  storeId: storeId(),
  orderId: uuid("order_id").notNull().references(() => order.id, { onDelete: "cascade" }),
  variantId: uuid("variant_id").notNull().references(() => productVariant.id),
  quantity: integer("quantity").notNull(),
  status: reservationStatus("status").notNull().default("active"),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: createdAt(),
});

/** Every state change on any of the four state machines, with reason and source. */
export const stateTransition = pgTable(
  "state_transition",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    storeId: storeId(),
    machine: text("machine").notNull(), // order | payment_attempt | fulfillment | campaign
    entityId: uuid("entity_id").notNull(),
    fromState: text("from_state"),
    toState: text("to_state").notNull(),
    reason: text("reason").notNull(),
    source: text("source").notNull(), // webhook | poll | user:<id> | system
    createdAt: createdAt(),
  },
  (t) => [index("transition_entity").on(t.entityId)],
);

// ───────────────────────────── payments ─────────────────────────────

export const paymentMode = pgEnum("payment_mode", ["test", "live"]);

export const paymentConnection = pgTable(
  "payment_connection",
  {
    id: id(),
    storeId: storeId(),
    provider: text("provider").notNull(),
    mode: paymentMode("mode").notNull().default("test"),
    publishableKey: text("publishable_key"),
    /** Envelope-encrypted with the master key (never shown after saving). */
    secretKeyEnc: text("secret_key_enc"),
    webhookSecretEnc: text("webhook_secret_enc"),
    /** The merchant's account identifier at the provider; must match on every payment. */
    providerAccountId: text("provider_account_id"),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("payment_connection_store_provider").on(t.storeId, t.provider)],
);

export const attemptStatus = pgEnum("attempt_status", [
  "initiated",
  "authorized",
  "captured",
  "failed",
  "unknown",
  "disputed",
]);

export const paymentAttempt = pgTable(
  "payment_attempt",
  {
    id: id(),
    storeId: storeId(),
    orderId: uuid("order_id").notNull().references(() => order.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    mode: paymentMode("mode").notNull(),
    status: attemptStatus("status").notNull().default("initiated"),
    amountHalalas: integer("amount_halalas").notNull(),
    currency: text("currency").notNull(),
    /** The provider's checkout/session id (e.g. Moyasar invoice id). */
    providerSessionId: text("provider_session_id"),
    /** The provider's payment id once known. */
    providerPaymentId: text("provider_payment_id"),
    redirectUrl: text("redirect_url"),
    failureReason: text("failure_reason"),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
    checkCount: integer("check_count").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("attempt_provider_session").on(t.provider, t.providerSessionId),
    index("attempt_order").on(t.orderId),
  ],
);

export const webhookEvent = pgTable(
  "webhook_event",
  {
    id: id(),
    storeId: storeId(),
    provider: text("provider").notNull(),
    eventId: text("event_id").notNull(),
    type: text("type").notNull(),
    payload: jsonb("payload").notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    outcome: text("outcome"),
  },
  (t) => [uniqueIndex("webhook_provider_event").on(t.provider, t.eventId)],
);

export const refundStatus = pgEnum("refund_status", ["pending", "succeeded", "failed"]);

export const refund = pgTable(
  "refund",
  {
    id: id(),
    storeId: storeId(),
    orderId: uuid("order_id").notNull().references(() => order.id, { onDelete: "cascade" }),
    attemptId: uuid("attempt_id").notNull().references(() => paymentAttempt.id),
    amountHalalas: integer("amount_halalas").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    status: refundStatus("status").notNull().default("pending"),
    providerRefundRef: text("provider_refund_ref"),
    reason: text("reason"),
    requestedBy: uuid("requested_by"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("refund_store_idem").on(t.storeId, t.idempotencyKey)],
);

// ───────────────────────────── fulfillment ─────────────────────────────

export const entitlement = pgTable(
  "entitlement",
  {
    id: id(),
    storeId: storeId(),
    orderId: uuid("order_id").notNull().references(() => order.id, { onDelete: "cascade" }),
    orderLineId: uuid("order_line_id").notNull().references(() => orderLine.id, { onDelete: "cascade" }),
    digitalAssetId: uuid("digital_asset_id").notNull().references(() => digitalAsset.id),
    maxDownloads: integer("max_downloads").notNull().default(5),
    downloadsUsed: integer("downloads_used").notNull().default(0),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("entitlement_line_asset").on(t.orderLineId, t.digitalAssetId)],
);

export const downloadLog = pgTable("download_log", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  storeId: storeId(),
  entitlementId: uuid("entitlement_id").notNull().references(() => entitlement.id, { onDelete: "cascade" }),
  outcome: text("outcome").notNull(), // served | expired | exhausted | revoked
  ip: text("ip"),
  userAgent: text("user_agent"),
  createdAt: createdAt(),
});

/** Transactional messages. `dedupe_key` makes each logical message go out once. */
export const outboundMessage = pgTable(
  "outbound_message",
  {
    id: id(),
    storeId: storeId(),
    channel: text("channel").notNull(), // email | whatsapp | sms
    to: text("to").notNull(),
    template: text("template").notNull(),
    purpose: text("purpose").notNull(), // auth | transactional | marketing
    locale: text("locale").notNull().default("ar"),
    vars: jsonb("vars").$type<Record<string, unknown>>().notNull().default({}),
    dedupeKey: text("dedupe_key").notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("outbound_store_dedupe").on(t.storeId, t.dedupeKey)],
);

// ───────────────────────────── donations (order side) ─────────────────────────────

export const donation = pgTable(
  "donation",
  {
    id: id(),
    storeId: storeId(),
    orderId: uuid("order_id").notNull().unique().references(() => order.id, { onDelete: "cascade" }),
    campaignId: uuid("campaign_id").notNull().references(() => campaign.id),
    /** Snapshot of the campaign licence at the time of the donation. */
    licenseNumber: text("license_number"),
    anonymous: boolean("anonymous").notNull().default(false),
    donorName: text("donor_name"),
    receiptNumber: text("receipt_number"),
    receiptIssuedAt: timestamp("receipt_issued_at", { withTimezone: true }),
    sandbox: boolean("sandbox").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("donation_store_receipt").on(t.storeId, t.receiptNumber)],
);

// ───────────────────────────── sandbox payment provider ─────────────────────────────

/**
 * State of the built-in sandbox payment provider, which stands in for Moyasar
 * until real keys exist. Not store data: it plays the provider's side.
 */
export const sandboxPayment = pgTable("sandbox_payment", {
  id: text("id").primaryKey(), // payment id, e.g. "sbx_pay_…"
  invoiceId: text("invoice_id").notNull().unique(),
  accountRef: text("account_ref").notNull(),
  amount: integer("amount").notNull(),
  currency: text("currency").notNull(),
  status: text("status").notNull().default("initiated"), // initiated | paid | failed | cancelled
  refunded: integer("refunded").notNull().default(0),
  refundCalls: integer("refund_calls").notNull().default(0),
  metadata: jsonb("metadata").$type<Record<string, string>>().notNull().default({}),
  callbackUrl: text("callback_url"),
  successUrl: text("success_url"),
  createdAt: createdAt(),
});

// ───────────────────────────── shipping ─────────────────────────────

export type PickupAddress = { name: string; phone: string; city: string; district?: string; details?: string; shortAddress?: string; lat?: number; lng?: number };

export const shippingConnection = pgTable(
  "shipping_connection",
  {
    id: id(),
    storeId: storeId(),
    provider: text("provider").notNull(), // torod | sandbox
    mode: paymentMode("mode").notNull().default("test"),
    clientIdEnc: text("client_id_enc"),
    clientSecretEnc: text("client_secret_enc"),
    webhookSecretEnc: text("webhook_secret_enc"),
    /** The provider's id for this store's pickup warehouse. */
    warehouseRef: text("warehouse_ref"),
    pickup: jsonb("pickup").$type<PickupAddress>().notNull(),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("shipping_connection_store_provider").on(t.storeId, t.provider)],
);

export const shipmentStatus = pgEnum("shipment_status", ["label_created", "in_transit", "delivered", "returned", "cancelled"]);

export const shipment = pgTable(
  "shipment",
  {
    id: id(),
    storeId: storeId(),
    orderId: uuid("order_id").notNull().references(() => order.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    carrier: text("carrier").notNull(),
    providerRef: text("provider_ref"),
    trackingNumber: text("tracking_number").notNull(),
    labelUrl: text("label_url"),
    status: shipmentStatus("status").notNull().default("label_created"),
    costHalalas: integer("cost_halalas").notNull(),
    lastEventAt: timestamp("last_event_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("shipment_provider_tracking").on(t.provider, t.trackingNumber),
    index("shipment_open").on(t.status),
  ],
);

// ───────────────────────────── customer OTP login ─────────────────────────────

export const otpChallenge = pgTable(
  "otp_challenge",
  {
    id: id(),
    storeId: storeId(),
    phone: text("phone").notNull(),
    codeHash: text("code_hash").notNull(),
    /** The code sealed with MASTER_KEY so the SMS fallback resends the same code; cleared once used. */
    codeSealed: text("code_sealed"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    attempts: integer("attempts").notNull().default(0),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    /** WhatsApp message id, matched against delivery-status webhooks. */
    waMessageId: text("wa_message_id"),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    smsSentAt: timestamp("sms_sent_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("otp_store_phone_created").on(t.storeId, t.phone, t.createdAt), index("otp_wa_message").on(t.waMessageId)],
);

export const customerSession = pgTable("customer_session", {
  id: id(),
  storeId: storeId(),
  customerId: uuid("customer_id").notNull().references(() => customer.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: createdAt(),
});

// ───────────────────────────── AI content ─────────────────────────────

/** Platform-wide settings per AI task (which provider/model, how hard to think, on/off). */
export const aiTaskConfig = pgTable("ai_task_config", {
  task: text("task").primaryKey(),
  provider: text("provider").notNull().default("anthropic"),
  model: text("model").notNull(),
  effort: text("effort").notNull().default("medium"),
  maxTokens: integer("max_tokens").notNull().default(4000),
  enabled: boolean("enabled").notNull().default(true),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** One row per AI call: who, what, which model, tokens, cost, outcome. Also holds the draft for review. */
export const aiCallLog = pgTable(
  "ai_call_log",
  {
    id: id(),
    storeId: storeId(),
    accountId: uuid("account_id"),
    task: text("task").notNull(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    status: text("status").notNull(), // ok | refused | error | invalid
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    /** Estimated cost in millionths of a US dollar. */
    costMicroUsd: integer("cost_micro_usd").notNull().default(0),
    latencyMs: integer("latency_ms").notNull().default(0),
    output: jsonb("output").$type<Record<string, unknown>>(),
    /** Storage key of the uploaded image, so the draft can become a product without re-uploading. */
    imageKey: text("image_key"),
    error: text("error"),
    createdAt: createdAt(),
  },
  (t) => [index("ai_call_store_created").on(t.storeId, t.createdAt)],
);

/** A store's own AI provider account, entered by the owner in the dashboard. The key is sealed with MASTER_KEY. */
export const storeAiSetting = pgTable("store_ai_setting", {
  storeId: uuid("store_id")
    .primaryKey()
    .references(() => store.id, { onDelete: "cascade" }),
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  apiKeyEnc: text("api_key_enc").notNull(),
  /** Last 4 characters, shown in the dashboard so the owner can tell which key is saved. */
  keyHint: text("key_hint").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Per-store credentials for messaging and maps services, entered by the owner. Secrets are sealed. */
export const storeIntegration = pgTable(
  "store_integration",
  {
    storeId: uuid("store_id")
      .notNull()
      .references(() => store.id, { onDelete: "cascade" }),
    /** whatsapp | taqnyat | google_maps */
    kind: text("kind").notNull(),
    /** Non-secret settings (phone number id, sender name, template). */
    config: jsonb("config").$type<Record<string, string>>().notNull().default({}),
    /** Sealed JSON of the secret fields. */
    secretEnc: text("secret_enc").notNull(),
    /** Last 4 characters of the main secret, shown in the dashboard. */
    keyHint: text("key_hint").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.storeId, t.kind] })],
);
