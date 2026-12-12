/** Store identity (e-commerce law art. 6), VAT number and policies with defaults. */
import { describe, expect, it } from "vitest";
import { getStoreLegal, missingLegal, policyText, saveStoreLegal, saveStorePolicies } from "@/modules/legal";
import { makeMember, makeStore } from "./helpers";

describe("store legal info and policies", () => {
  it("saves identity and VAT number; reports what is missing", async () => {
    const { actor, store } = await makeStore();
    expect(missingLegal((await getStoreLegal(store.id)).legal)).toHaveLength(3);
    await saveStoreLegal(actor, { legalName: "مؤسسة صالح", crKind: "cr", crNumber: "1010123456", vatNumber: "310123456700003", address: "الرياض، العليا", phone: "+966551234567", email: "" });
    const r = await getStoreLegal(store.id);
    expect(r.legal).toEqual({ legalName: "مؤسسة صالح", crKind: "cr", crNumber: "1010123456", address: "الرياض، العليا", phone: "+966551234567" });
    expect(r.vatNumber).toBe("310123456700003");
    expect(missingLegal(r.legal)).toEqual([]);
  });

  it("rejects malformed values and non-managers", async () => {
    const { actor, store } = await makeStore();
    await expect(saveStoreLegal(actor, { vatNumber: "123" })).rejects.toThrow(/الرقم الضريبي/);
    await expect(saveStoreLegal(actor, { crNumber: "abc" })).rejects.toThrow(/أرقام فقط/);
    await expect(saveStoreLegal(actor, { businessCenterUrl: "javascript:alert(1)" })).rejects.toThrow(/https/);
    const { actor: marketer } = await makeMember(store.id, "marketer");
    await expect(saveStoreLegal(marketer, { crNumber: "1010123456" })).rejects.toThrow();
  });

  it("policies fall back to defaults filled with the store's contact; own text wins", async () => {
    const { actor, store } = await makeStore();
    await saveStoreLegal(actor, { phone: "+966500000000" });
    const ctx = async () => ({ storeName: store.name.ar, ...(await getStoreLegal(store.id)) });
    const def = policyText("returns", await ctx());
    expect(def.isDefault).toBe(true);
    expect(def.text).toContain("7 أيام");
    expect(def.text).toContain("+966500000000");
    await saveStorePolicies(actor, { returns: "  الإرجاع خلال 14 يومًا.  ", privacy: "" });
    const own = policyText("returns", await ctx());
    expect(own).toEqual({ text: "الإرجاع خلال 14 يومًا.", isDefault: false });
    expect((await getStoreLegal(store.id)).policies).toEqual({ returns: "الإرجاع خلال 14 يومًا." });
  });
});
