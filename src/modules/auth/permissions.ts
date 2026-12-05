/**
 * Role → permission matrix. The single source of truth for what each store
 * role may do; enforced server-side by assertPermission().
 */
export const ROLES = ["owner", "manager", "orders", "marketer", "charity_admin"] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = {
  "catalog.read": ["owner", "manager", "marketer", "charity_admin"],
  "catalog.write": ["owner", "manager", "charity_admin"],
  "orders.read": ["owner", "manager", "orders", "charity_admin"],
  "orders.fulfill": ["owner", "manager", "orders"],
  "refunds.create": ["owner", "manager", "orders", "charity_admin"],
  "refunds.over_limit": ["owner", "manager"],
  "customers.read": ["owner", "manager", "orders", "charity_admin"],
  "customers.export": ["owner", "manager"],
  "finance.read": ["owner", "manager", "charity_admin"],
  "payments.keys": ["owner"],
  "ai.keys": ["owner"],
  "integrations.manage": ["owner"],
  "billing.manage": ["owner"],
  "team.manage": ["owner"],
  "domains.manage": ["owner"],
  "theme.edit": ["owner", "manager", "marketer"],
  "marketing.manage": ["owner", "manager", "marketer"],
  "seo.manage": ["owner", "manager", "marketer"],
  "campaigns.manage": ["owner", "charity_admin"],
  "audit.read": ["owner"],
  "settings.store": ["owner", "manager"],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(role: Role, permission: Permission): boolean {
  return (PERMISSIONS[permission] as readonly Role[]).includes(role);
}

/** Roles that must use TOTP on every dashboard login. */
export const TOTP_REQUIRED: readonly Role[] = ["owner"];

export const ROLE_LABELS: Record<Role, string> = {
  owner: "مالك المتجر",
  manager: "مدير المتجر",
  orders: "موظف طلبات",
  marketer: "مسوّق",
  charity_admin: "مشرف الجمعية",
};
