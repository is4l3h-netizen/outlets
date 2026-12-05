import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { env } from "./env";

export const sha256 = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");
export const randomToken = (bytes = 32) => randomBytes(bytes).toString("base64url");

/**
 * Envelope encryption for provider secrets: a fresh data key per value,
 * itself encrypted with the master key held outside the database.
 * Format: v1.<wrappedKey>.<iv>.<tag>.<ciphertext> (base64url parts).
 */
function gcmEncrypt(key: Buffer, plain: Buffer) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([c.update(plain), c.final()]);
  return { iv, tag: c.getAuthTag(), ct };
}
function gcmDecrypt(key: Buffer, iv: Buffer, tag: Buffer, ct: Buffer) {
  const d = createDecipheriv("aes-256-gcm", key, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(ct), d.final()]);
}
function masterKey() {
  const k = Buffer.from(env().MASTER_KEY, "base64");
  if (k.length !== 32) throw new Error("MASTER_KEY must be 32 bytes, base64-encoded");
  return k;
}

export function sealSecret(plain: string): string {
  const dataKey = randomBytes(32);
  const wrapped = gcmEncrypt(masterKey(), dataKey);
  const body = gcmEncrypt(dataKey, Buffer.from(plain, "utf8"));
  const b = (x: Buffer) => x.toString("base64url");
  return ["v1", b(Buffer.concat([wrapped.iv, wrapped.tag, wrapped.ct])), b(body.iv), b(body.tag), b(body.ct)].join(".");
}

export function openSecret(sealed: string): string {
  const [v, wrappedB, ivB, tagB, ctB] = sealed.split(".");
  if (v !== "v1" || !wrappedB || !ivB || !tagB || !ctB) throw new Error("bad sealed secret");
  const d = (x: string) => Buffer.from(x, "base64url");
  const w = d(wrappedB);
  const dataKey = gcmDecrypt(masterKey(), w.subarray(0, 12), w.subarray(12, 28), w.subarray(28));
  return gcmDecrypt(dataKey, d(ivB), d(tagB), d(ctB)).toString("utf8");
}

/** Compact signed token: base64url(json).base64url(hmac). */
export function signToken(payload: Record<string, unknown>): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const mac = createHmac("sha256", env().SIGNING_KEY).update(body).digest("base64url");
  return `${body}.${mac}`;
}

export function verifyToken<T extends Record<string, unknown>>(token: string): T | null {
  const [body, mac] = token.split(".");
  if (!body || !mac) return null;
  // Compare the canonical base64url text, not decoded bytes: the last character
  // carries padding bits, so different strings can decode to the same MAC.
  const expected = createHmac("sha256", env().SIGNING_KEY).update(body).digest("base64url");
  if (!safeEqual(mac, expected)) return null;
  try {
    return JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as T;
  } catch {
    return null;
  }
}

export function safeEqual(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
