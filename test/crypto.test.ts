/** Signed tokens: only the exact signature text is accepted. */
import { describe, expect, it } from "vitest";
import { signToken, verifyToken } from "@/lib/crypto";

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

describe("signed tokens", () => {
  it("refuses a signature whose last character differs only in padding bits", () => {
    const t = signToken({ k: "x", n: 1 });
    expect(verifyToken(t)).toEqual({ k: "x", n: 1 });
    const last = t.at(-1)!;
    // A 32-byte MAC is 43 base64url chars; the last one's low 2 bits are padding.
    const twin = B64[B64.indexOf(last) ^ 1]!;
    const forged = t.slice(0, -1) + twin;
    expect(Buffer.from(forged.split(".")[1]!, "base64url")).toEqual(Buffer.from(t.split(".")[1]!, "base64url"));
    expect(verifyToken(forged)).toBeNull();
  });
});
