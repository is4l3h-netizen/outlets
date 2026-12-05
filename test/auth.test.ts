/** Task 4 acceptance: roles, TOTP, invitations, store switcher, audit log. */
import { describe, expect, it } from "vitest";
import { desc, eq } from "drizzle-orm";
import { withStore } from "@/db/client";
import { auditLog } from "@/db/schema";
import {
  acceptInvitation,
  addMember,
  assertPermission,
  beginTotpEnrollment,
  confirmTotpEnrollment,
  getDashboardContext,
  inviteMember,
  login,
  switchStore,
  verifyLoginTotp,
} from "@/modules/auth";
import { can, PERMISSIONS, ROLES, type Permission, type Role } from "@/modules/auth/permissions";
import { saveConnection } from "@/modules/payments";
import { totpCode } from "@/lib/totp";
import { makeMember, makeStore, uid } from "./helpers";

async function ownerSession(email: string) {
  const r = await login(email, "correct-horse-battery");
  expect(r.next).toBe("enroll_totp");
  const { secret } = await beginTotpEnrollment(r.token);
  await confirmTotpEnrollment(r.token, totpCode(secret));
  return { token: r.token, secret };
}

describe("role × permission matrix", () => {
  const expected: Record<Role, Permission[]> = {
    owner: Object.keys(PERMISSIONS) as Permission[],
    manager: ["catalog.read", "catalog.write", "orders.read", "orders.fulfill", "refunds.create", "refunds.over_limit", "customers.read", "customers.export", "finance.read", "theme.edit", "marketing.manage", "settings.store", "seo.manage"],
    orders: ["orders.read", "orders.fulfill", "refunds.create", "customers.read"],
    marketer: ["catalog.read", "theme.edit", "marketing.manage", "seo.manage"],
    charity_admin: ["catalog.read", "catalog.write", "orders.read", "refunds.create", "customers.read", "finance.read", "campaigns.manage"],
  };
  for (const role of ROLES) {
    for (const perm of Object.keys(PERMISSIONS) as Permission[]) {
      it(`${role} ${expected[role].includes(perm) ? "can" : "cannot"} ${perm}`, () => {
        expect(can(role, perm)).toBe(expected[role].includes(perm));
      });
    }
  }

  it("orders staff cannot see financial settings or payment keys", async () => {
    const { store } = await makeStore();
    const { actor } = await makeMember(store.id, "orders");
    expect(() => assertPermission(actor, "finance.read")).toThrow();
    await expect(
      saveConnection(actor, { provider: "moyasar", mode: "test", publishableKey: "pk", secretKey: "sk_test_x", webhookSecret: "w", providerAccountId: "a" }),
    ).rejects.toThrow(/صلاحية/);
  });
});

describe("login and TOTP", () => {
  it("owners must enroll TOTP before reaching the dashboard", async () => {
    const { owner } = await makeStore();
    const r = await login(owner.email, "correct-horse-battery");
    expect(r.next).toBe("enroll_totp");
    expect(await getDashboardContext(r.token)).toBeNull();
    const { secret } = await beginTotpEnrollment(r.token);
    await expect(confirmTotpEnrollment(r.token, "000000")).rejects.toThrow();
    await confirmTotpEnrollment(r.token, totpCode(secret));
    expect((await getDashboardContext(r.token))?.role).toBe("owner");
  });

  it("later logins require a valid TOTP code", async () => {
    const { owner } = await makeStore();
    const { secret } = await ownerSession(owner.email);
    const r = await login(owner.email, "correct-horse-battery");
    expect(r.next).toBe("totp");
    expect(await getDashboardContext(r.token)).toBeNull();
    await expect(verifyLoginTotp(r.token, "123456")).rejects.toThrow();
    await verifyLoginTotp(r.token, totpCode(secret));
    expect(await getDashboardContext(r.token)).not.toBeNull();
  });

  it("rejects wrong passwords and unknown emails with the same error", async () => {
    const { owner } = await makeStore();
    await expect(login(owner.email, "wrong-password!")).rejects.toThrow(/غير صحيحة/);
    await expect(login(`nobody-${uid()}@example.com`, "wrong-password!")).rejects.toThrow(/غير صحيحة/);
  });

  it("staff without TOTP can log in directly", async () => {
    const { store } = await makeStore();
    const { account } = await makeMember(store.id, "orders");
    const r = await login(account.email, "correct-horse-battery");
    expect(r.next).toBe("done");
    expect((await getDashboardContext(r.token))?.role).toBe("orders");
  });
});

describe("invitations, store switcher and audit", () => {
  it("owner invites a member who joins with the invited role; it is audited", async () => {
    const { store, owner } = await makeStore();
    const { token } = await ownerSession(owner.email);
    const ctx = (await getDashboardContext(token))!;
    const email = `new-${uid()}@example.com`;
    const invite = await inviteMember(ctx, email, "orders");
    const a = await acceptInvitation(invite, { name: "موظف", password: "another-long-password" });
    const r = await login(a.email, "another-long-password");
    expect((await getDashboardContext(r.token))?.role).toBe("orders");
    await expect(acceptInvitation(invite, { name: "x", password: "another-long-password" })).rejects.toThrow(/غير صالحة/);

    const log = await withStore(store.id, (tx) => tx.select().from(auditLog).where(eq(auditLog.storeId, store.id)).orderBy(desc(auditLog.id)));
    expect(log.map((l) => l.action)).toEqual(expect.arrayContaining(["member.invited", "member.joined", "store.created"]));
  });

  it("only owners can invite, and nobody can invite another owner", async () => {
    const { store, owner } = await makeStore();
    const { account } = await makeMember(store.id, "manager");
    const r = await login(account.email, "correct-horse-battery");
    const mctx = (await getDashboardContext(r.token))!;
    await expect(inviteMember(mctx, "x@example.com", "orders")).rejects.toThrow(/صلاحية/);
    const { token } = await ownerSession(owner.email);
    await expect(inviteMember((await getDashboardContext(token))!, "y@example.com", "owner")).rejects.toThrow();
  });

  it("an owner of two stores switches between them; staff see only their store", async () => {
    const A = await makeStore();
    const B = await makeStore();
    await addMember(B.store.id, A.owner.id, "owner");
    const { token } = await ownerSession(A.owner.email);
    const ctx = (await getDashboardContext(token))!;
    expect(ctx.stores.map((s) => s.id).sort()).toEqual([A.store.id, B.store.id].sort());
    await switchStore(token, B.store.id);
    expect((await getDashboardContext(token))!.storeId).toBe(B.store.id);

    const staff = await makeMember(A.store.id, "orders");
    const r = await login(staff.account.email, "correct-horse-battery");
    const sctx = (await getDashboardContext(r.token))!;
    expect(sctx.stores.map((s) => s.id)).toEqual([A.store.id]);
    await expect(switchStore(r.token, B.store.id)).rejects.toThrow();
  });
});
