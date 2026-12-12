/** Brute-force limits on sign-in and authenticator codes; password reset by email. */
import { afterEach, describe, expect, it } from "vitest";
import { beginTotpEnrollment, checkResetToken, confirmTotpEnrollment, getDashboardContext, login, LOGIN_LIMITS, requestPasswordReset, resetPassword, TOTP_MAX_ATTEMPTS, verifyLoginTotp } from "@/modules/auth";
import { setMessageDriver, type OutgoingMessage } from "@/modules/messaging";
import { resetRateLimits } from "@/lib/rate-limit";
import { totpCode } from "@/lib/totp";
import { makeStore } from "./helpers";

afterEach(() => {
  resetRateLimits();
  setMessageDriver(null);
});

const wrongCode = (secret: string) => String((Number(totpCode(secret)) + 1) % 1_000_000).padStart(6, "0");

describe("sign-in limits", () => {
  it("locks an email after repeated wrong passwords, even with the right one; successes don't count", async () => {
    const { owner } = await makeStore();
    for (let i = 0; i < 12; i++) await login(owner.email, "correct-horse-battery");
    for (let i = 0; i < LOGIN_LIMITS.perEmail; i++) await expect(login(owner.email, "nope-nope-nope")).rejects.toMatchObject({ code: "bad_credentials" });
    await expect(login(owner.email, "correct-horse-battery")).rejects.toMatchObject({ code: "rate_limited" });
    // Case and spaces don't get around it.
    await expect(login(` ${owner.email.toUpperCase()} `, "correct-horse-battery")).rejects.toMatchObject({ code: "rate_limited" });
  });

  it("limits one IP across many emails", async () => {
    for (let i = 0; i < LOGIN_LIMITS.perIp; i++) await expect(login(`x${i}@nobody.test`, "nope-nope-nope", { ip: "203.0.113.9" })).rejects.toMatchObject({ code: "bad_credentials" });
    await expect(login("y@nobody.test", "nope-nope-nope", { ip: "203.0.113.9" })).rejects.toMatchObject({ code: "rate_limited" });
    await expect(login("y@nobody.test", "nope-nope-nope", { ip: "203.0.113.10" })).rejects.toMatchObject({ code: "bad_credentials" });
  });

  it("drops the half-open session after too many wrong authenticator codes", async () => {
    const { owner } = await makeStore();
    const first = await login(owner.email, "correct-horse-battery");
    const { secret } = await beginTotpEnrollment(first.token);
    await confirmTotpEnrollment(first.token, totpCode(secret));
    const r = await login(owner.email, "correct-horse-battery");
    expect(r.next).toBe("totp");
    for (let i = 0; i < TOTP_MAX_ATTEMPTS - 1; i++) await expect(verifyLoginTotp(r.token, wrongCode(secret))).rejects.toMatchObject({ code: "bad_totp" });
    await expect(verifyLoginTotp(r.token, wrongCode(secret))).rejects.toMatchObject({ code: "no_session" });
    // Even the right code no longer works on that session.
    await expect(verifyLoginTotp(r.token, totpCode(secret))).rejects.toMatchObject({ code: "no_session" });
  });
});

describe("password reset", () => {
  it("emails a single-use link that signs the account out everywhere", async () => {
    const { owner } = await makeStore();
    const old = await login(owner.email, "correct-horse-battery");
    const sent: OutgoingMessage[] = [];
    setMessageDriver({ send: async (m) => void sent.push(m) });
    await requestPasswordReset(owner.email.toUpperCase());
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe(owner.email);
    const token = sent[0]!.text.match(/\/admin\/reset\/(\S+)/)![1]!;
    expect(await checkResetToken(token)).toEqual({ email: owner.email });
    await expect(resetPassword(token, "short")).rejects.toMatchObject({ code: "weak_password" });
    await resetPassword(token, "a-brand-new-password");
    expect(await getDashboardContext(old.token)).toBeNull();
    await expect(resetPassword(token, "yet-another-password")).rejects.toMatchObject({ code: "bad_reset" });
    expect(await checkResetToken(token)).toBeNull();
    expect((await login(owner.email, "a-brand-new-password")).next).toBe("enroll_totp");
  });

  it("says nothing about unknown emails and limits requests", async () => {
    const { owner } = await makeStore();
    const sent: OutgoingMessage[] = [];
    setMessageDriver({ send: async (m) => void sent.push(m) });
    await expect(requestPasswordReset("nobody@nowhere.test")).resolves.toBeUndefined();
    for (let i = 0; i < 5; i++) await requestPasswordReset(owner.email);
    expect(sent).toHaveLength(3);
  });

  it("rejects forged or tampered links", async () => {
    expect(await checkResetToken("abc.def")).toBeNull();
    await expect(resetPassword("abc.def", "a-brand-new-password")).rejects.toMatchObject({ code: "bad_reset" });
  });
});
