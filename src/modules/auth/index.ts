/**
 * Dashboard authentication: email + password, TOTP (mandatory for owners and
 * platform admins), database sessions, invitations and the store switcher.
 * Identity tables are platform-level; everything store-scoped goes through withStore.
 */
import { hash, verify } from "@node-rs/argon2";
import { and, eq, gt, isNull } from "drizzle-orm";
import { platformDb, withStore } from "@/db/client";
import { account, invitation, membership, session, store } from "@/db/schema";
import { randomToken, sha256, signToken, verifyToken } from "@/lib/crypto";
import { allow, blocked, hit } from "@/lib/rate-limit";
import { env } from "@/lib/env";
import { generateTotpSecret, verifyTotp } from "@/lib/totp";
import { AppError, forbidden } from "@/lib/errors";
import { audit } from "../tenancy";
import { can, TOTP_REQUIRED, type Permission, type Role } from "./permissions";

const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
let dummyHash: Promise<string> | undefined;

export async function createAccount(input: { email: string; name: string; password: string; isPlatformAdmin?: boolean }) {
  if (input.password.length < 10) throw new AppError("weak_password", "كلمة المرور يجب ألا تقل عن 10 أحرف");
  const [a] = await platformDb()
    .insert(account)
    .values({
      email: input.email.trim().toLowerCase(),
      name: input.name,
      passwordHash: await hash(input.password),
      isPlatformAdmin: input.isPlatformAdmin ?? false,
    })
    .returning();
  return a!;
}

/** Platform operation used when a store is created for its owner. */
export async function addMember(storeId: string, accountId: string, role: Role, actorAccountId?: string) {
  return withStore(storeId, async (tx) => {
    const [m] = await tx.insert(membership).values({ storeId, accountId, role }).returning();
    await audit(tx, storeId, actorAccountId ?? accountId, "member.added", accountId, { role });
    return m!;
  });
}

export type LoginResult = { token: string; next: "done" | "totp" | "enroll_totp" };

/** Failed sign-ins allowed per window, per email and per IP. */
export const LOGIN_LIMITS = { perEmail: 8, perIp: 30, windowMs: 15 * 60_000 };
/** Wrong authenticator codes allowed per sign-in before the session is dropped. */
export const TOTP_MAX_ATTEMPTS = 5;

const tooMany = () => new AppError("rate_limited", "محاولات كثيرة، انتظر 15 دقيقة ثم حاول مرة أخرى", 429);

export async function login(email: string, password: string, meta: { ip?: string } = {}): Promise<LoginResult> {
  const db = platformDb();
  const normalized = email.trim().toLowerCase();
  if (blocked(`login-email:${normalized}`, LOGIN_LIMITS.perEmail) || (meta.ip && blocked(`login-ip:${meta.ip}`, LOGIN_LIMITS.perIp))) throw tooMany();
  const [a] = await db.select().from(account).where(eq(account.email, normalized));
  // Verify against a dummy hash when the account is missing to keep timing similar.
  dummyHash ??= hash("dummy-password-for-timing");
  const ok = a ? await verify(a.passwordHash, password) : (await verify(await dummyHash, password), false);
  if (!a || !ok) {
    hit(`login-email:${normalized}`, LOGIN_LIMITS.windowMs);
    if (meta.ip) hit(`login-ip:${meta.ip}`, LOGIN_LIMITS.windowMs);
    throw new AppError("bad_credentials", "البريد أو كلمة المرور غير صحيحة", 401);
  }

  const memberships = await db.select().from(membership).where(eq(membership.accountId, a.id));
  const token = randomToken();
  await db.insert(session).values({
    accountId: a.id,
    tokenHash: sha256(token),
    activeStoreId: memberships[0]?.storeId ?? null,
    mfaPassed: false,
    expiresAt: new Date(Date.now() + SESSION_TTL_MS),
  });
  const next = a.totpEnabledAt ? "totp" : requiresTotp(a.isPlatformAdmin, memberships.map((m) => m.role)) ? "enroll_totp" : "done";
  return { token, next };
}

function requiresTotp(isPlatformAdmin: boolean, roles: Role[]) {
  return isPlatformAdmin || roles.some((r) => TOTP_REQUIRED.includes(r));
}

async function loadSession(token: string) {
  const db = platformDb();
  const [row] = await db
    .select({ session, account })
    .from(session)
    .innerJoin(account, eq(account.id, session.accountId))
    .where(and(eq(session.tokenHash, sha256(token)), gt(session.expiresAt, new Date())));
  return row ?? null;
}

export async function verifyLoginTotp(token: string, code: string) {
  const row = await loadSession(token);
  if (!row || !row.account.totpSecret || !row.account.totpEnabledAt) throw new AppError("no_session", "انتهت الجلسة", 401);
  if (!verifyTotp(row.account.totpSecret, code)) {
    // A 6-digit code must not be guessable: after a few misses the half-open session is dropped.
    hit(`totp:${row.session.id}`, SESSION_TTL_MS);
    if (blocked(`totp:${row.session.id}`, TOTP_MAX_ATTEMPTS)) {
      await platformDb().delete(session).where(eq(session.id, row.session.id));
      throw new AppError("no_session", "محاولات كثيرة، سجّل الدخول من جديد", 401);
    }
    throw new AppError("bad_totp", "رمز التحقق غير صحيح", 401);
  }
  await platformDb().update(session).set({ mfaPassed: true }).where(eq(session.id, row.session.id));
}

/** Starts TOTP enrollment; the secret is only active after confirmTotpEnrollment. */
export async function beginTotpEnrollment(token: string) {
  const row = await loadSession(token);
  if (!row) throw new AppError("no_session", "انتهت الجلسة", 401);
  if (row.account.totpEnabledAt) throw new AppError("totp_exists", "التحقق الثنائي مفعّل مسبقًا");
  // Reuse a pending (unconfirmed) secret so reloading the page does not invalidate the app entry.
  const secret = row.account.totpSecret ?? generateTotpSecret();
  if (!row.account.totpSecret) await platformDb().update(account).set({ totpSecret: secret }).where(eq(account.id, row.account.id));
  return { secret, email: row.account.email };
}

export async function confirmTotpEnrollment(token: string, code: string) {
  const row = await loadSession(token);
  if (!row || !row.account.totpSecret) throw new AppError("no_session", "انتهت الجلسة", 401);
  if (!verifyTotp(row.account.totpSecret, code)) throw new AppError("bad_totp", "رمز التحقق غير صحيح", 401);
  const db = platformDb();
  await db.update(account).set({ totpEnabledAt: new Date() }).where(eq(account.id, row.account.id));
  await db.update(session).set({ mfaPassed: true }).where(eq(session.id, row.session.id));
}

// ───────────────────────────── password reset ─────────────────────────────

export const RESET_TTL_MS = 30 * 60_000;

/**
 * Reset links are signed and bound to the current password hash, so a link
 * stops working once used (the hash changes) or when the password changes
 * another way. Two-factor sign-in still applies after a reset.
 */
const resetBinding = (passwordHash: string) => sha256(passwordHash).slice(0, 16);

/** Emails a reset link if the account exists. Returns nothing either way (no account probing). */
export async function requestPasswordReset(email: string, meta: { ip?: string } = {}) {
  const normalized = email.trim().toLowerCase();
  if (!allow(`reset-email:${normalized}`, 3, 60 * 60_000)) return;
  if (meta.ip && !allow(`reset-ip:${meta.ip}`, 10, 60 * 60_000)) return;
  const [a] = await platformDb().select().from(account).where(eq(account.email, normalized));
  if (!a) return;
  const token = signToken({ k: "pwreset", a: a.id, b: resetBinding(a.passwordHash), exp: Date.now() + RESET_TTL_MS });
  const url = `${env().PLATFORM_URL.replace(/\/+$/, "")}/admin/reset/${token}`;
  const { sendDirect } = await import("../messaging");
  await sendDirect({ channel: "email", to: a.email, template: "password_reset", vars: { name: a.name, url, minutes: RESET_TTL_MS / 60_000 } });
}

async function accountForReset(token: string) {
  const p = verifyToken<{ k: string; a: string; b: string; exp: number }>(token);
  if (!p || p.k !== "pwreset" || p.exp < Date.now()) return null;
  const [a] = await platformDb().select().from(account).where(eq(account.id, p.a));
  if (!a || resetBinding(a.passwordHash) !== p.b) return null;
  return a;
}

export async function checkResetToken(token: string) {
  const a = await accountForReset(token);
  return a ? { email: a.email } : null;
}

/** Sets a new password and signs the account out everywhere. */
export async function resetPassword(token: string, newPassword: string) {
  const a = await accountForReset(token);
  if (!a) throw new AppError("bad_reset", "الرابط غير صالح أو انتهت مدته، اطلب رابطًا جديدًا", 400);
  if (newPassword.length < 10) throw new AppError("weak_password", "كلمة المرور يجب ألا تقل عن 10 أحرف");
  const db = platformDb();
  await db.update(account).set({ passwordHash: await hash(newPassword) }).where(eq(account.id, a.id));
  await db.delete(session).where(eq(session.accountId, a.id));
}

export async function logout(token: string) {
  await platformDb().delete(session).where(eq(session.tokenHash, sha256(token)));
}

export type DashboardContext = {
  accountId: string;
  email: string;
  name: string;
  isPlatformAdmin: boolean;
  storeId: string;
  role: Role;
  stores: { id: string; slug: string; name: string; kind: "commerce" | "charity"; role: Role }[];
};

/** Resolves the dashboard session; returns null when not logged in or MFA is pending. */
export async function getDashboardContext(token: string | undefined): Promise<DashboardContext | null> {
  if (!token) return null;
  const row = await loadSession(token);
  if (!row) return null;
  const mustMfa = row.account.totpEnabledAt != null;
  const stores = await platformDb()
    .select({ id: store.id, slug: store.slug, name: store.name, kind: store.kind, role: membership.role })
    .from(membership)
    .innerJoin(store, eq(store.id, membership.storeId))
    .where(eq(membership.accountId, row.account.id));
  if (requiresTotp(row.account.isPlatformAdmin, stores.map((s) => s.role)) && !row.account.totpEnabledAt) return null;
  if (mustMfa && !row.session.mfaPassed) return null;
  const active = stores.find((s) => s.id === row.session.activeStoreId) ?? stores[0];
  if (!active) return null;
  return {
    accountId: row.account.id,
    email: row.account.email,
    name: row.account.name,
    isPlatformAdmin: row.account.isPlatformAdmin,
    storeId: active.id,
    role: active.role,
    stores: stores.map((s) => ({ ...s, name: s.name.ar })),
  };
}

export async function switchStore(token: string, storeId: string) {
  const ctx = await getDashboardContext(token);
  if (!ctx || !ctx.stores.some((s) => s.id === storeId)) throw forbidden();
  await platformDb().update(session).set({ activeStoreId: storeId }).where(eq(session.tokenHash, sha256(token)));
}

export function assertPermission(ctx: Pick<DashboardContext, "role">, permission: Permission) {
  if (!can(ctx.role, permission)) throw forbidden();
}

export async function inviteMember(ctx: DashboardContext, email: string, role: Role) {
  assertPermission(ctx, "team.manage");
  if (role === "owner") throw new AppError("bad_role", "لا يمكن دعوة مالك إضافي");
  const token = randomToken();
  await withStore(ctx.storeId, async (tx) => {
    await tx.insert(invitation).values({
      storeId: ctx.storeId,
      email: email.trim().toLowerCase(),
      role,
      tokenHash: sha256(token),
      invitedBy: ctx.accountId,
      expiresAt: new Date(Date.now() + INVITE_TTL_MS),
    });
    await audit(tx, ctx.storeId, ctx.accountId, "member.invited", email, { role });
  });
  return token;
}

/** Accepts an invitation, creating the account if this email has none. */
export async function acceptInvitation(token: string, input: { name: string; password: string }) {
  const db = platformDb();
  const [inv] = await db
    .select()
    .from(invitation)
    .where(and(eq(invitation.tokenHash, sha256(token)), isNull(invitation.acceptedAt), gt(invitation.expiresAt, new Date())));
  if (!inv) throw new AppError("bad_invite", "الدعوة غير صالحة أو منتهية", 404);
  let [a] = await db.select().from(account).where(eq(account.email, inv.email));
  if (!a) a = await createAccount({ email: inv.email, name: input.name, password: input.password });
  else if (!(await verify(a.passwordHash, input.password))) throw new AppError("bad_credentials", "كلمة المرور غير صحيحة", 401);
  await withStore(inv.storeId, async (tx) => {
    await tx.update(invitation).set({ acceptedAt: new Date() }).where(eq(invitation.id, inv.id));
    await tx
      .insert(membership)
      .values({ storeId: inv.storeId, accountId: a!.id, role: inv.role })
      .onConflictDoUpdate({ target: [membership.storeId, membership.accountId], set: { role: inv.role } });
    await audit(tx, inv.storeId, a!.id, "member.joined", a!.id, { role: inv.role });
  });
  return a!;
}
