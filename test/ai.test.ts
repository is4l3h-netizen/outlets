/** AI product copy: provider routing, call log with cost, quota, failures, drafts scoped to the store. */
import { afterEach, describe, expect, it } from "vitest";
import sharp from "sharp";
import { eq } from "drizzle-orm";
import { withStore } from "@/db/client";
import { aiCallLog } from "@/db/schema";
import { composeDescription, costMicroUsd, draftImage, draftProductCopy, getDraft, setAiProvider, usageThisMonth, type AiProvider } from "@/modules/ai";
import { makeMember, makeStore } from "./helpers";

type Req = Parameters<AiProvider["generate"]>[0];
let seen: Req[] = [];

const good = (over: Record<string, unknown> = {}): AiProvider => ({
  name: "test",
  async generate(req) {
    seen.push(req);
    const output = {
      titleAr: "عباية كريب سوداء",
      titleEn: "Black Crepe Abaya",
      slug: "Black Crepe Abaya!!",
      descriptionAr: "عباية بقصة واسعة.",
      highlights: [" قماش كريب ", "", "أكمام واسعة"],
      imageAltAr: "عباية سوداء على علاقة",
      seoTitleAr: "عباية كريب سوداء",
      seoDescriptionAr: "عباية كريب سوداء بقصة واسعة",
      ...over,
    };
    return { status: "ok", output: req.schema.parse(output), model: "claude-opus-5-5", inputTokens: 1500, outputTokens: 600 };
  },
});

const photo = () => sharp({ create: { width: 3000, height: 2000, channels: 3, background: "#111" } }).png().toBuffer();

afterEach(() => {
  setAiProvider(undefined);
  seen = [];
});

describe("ai product copy", () => {
  it("drafts copy from a photo, logs tokens and cost, keeps the photo for the product", async () => {
    const { actor, store } = await makeStore();
    setAiProvider(good());
    const r = await draftProductCopy(actor, { image: { data: await photo(), contentType: "image/png" }, name: "عباية", notes: "كريب" });

    // request: configured model, Arabic system prompt, resized JPEG, merchant notes
    expect(seen[0]!.model).toBe("claude-opus-5-5");
    expect(seen[0]!.system).toContain("لا تخترع");
    expect(seen[0]!.images[0]!.mediaType).toBe("image/jpeg");
    const meta = await sharp(Buffer.from(seen[0]!.images[0]!.base64, "base64")).metadata();
    expect(Math.max(meta.width!, meta.height!)).toBeLessThanOrEqual(1568);
    expect(seen[0]!.prompt).toContain("كريب");

    // output cleaned
    expect(r.draft.slug).toBe("black-crepe-abaya");
    expect(r.draft.highlights).toEqual(["قماش كريب", "أكمام واسعة"]);
    expect(composeDescription(r.draft)).toBe("عباية بقصة واسعة.\n\n• قماش كريب\n\n• أكمام واسعة");

    // cost: 1500 × $4/M + 600 × $20/M = 0.006 + 0.012 = $0.018
    expect(r.costMicroUsd).toBe(18_000);
    const [row] = await withStore(store.id, (tx) => tx.select().from(aiCallLog).where(eq(aiCallLog.id, r.id)));
    expect(row).toMatchObject({ status: "ok", inputTokens: 1500, outputTokens: 600, costMicroUsd: 18_000, accountId: actor.accountId });

    const d = await getDraft(store.id, r.id);
    expect(d!.draft.titleAr).toBe("عباية كريب سوداء");
    expect((await draftImage(store.id, d!.imageKey!)).length).toBeGreaterThan(0);
    expect((await usageThisMonth(store.id)).costMicroUsd).toBe(18_000);
  });

  it("works from notes alone and refuses an empty request", async () => {
    const { actor } = await makeStore();
    setAiProvider(good());
    await expect(draftProductCopy(actor, {})).rejects.toMatchObject({ code: "ai_empty" });
    const r = await draftProductCopy(actor, { notes: "دفتر تخطيط رمضان PDF", type: "digital" });
    expect(seen[0]!.images).toHaveLength(0);
    expect(seen[0]!.prompt).toContain("رقمي");
    expect(r.draft.titleAr).toBeTruthy();
  });

  it("drafts are visible only in their own store", async () => {
    const A = await makeStore();
    const B = await makeStore();
    setAiProvider(good());
    const r = await draftProductCopy(A.actor, { image: { data: await photo(), contentType: "image/png" } });
    expect(await getDraft(B.store.id, r.id)).toBeNull();
    const d = await getDraft(A.store.id, r.id);
    await expect(draftImage(B.store.id, d!.imageKey!)).rejects.toThrow();
  });

  it("needs catalog.write", async () => {
    const { store } = await makeStore();
    const viewer = await makeMember(store.id, "orders");
    setAiProvider(good());
    await expect(draftProductCopy(viewer.actor, { name: "x" })).rejects.toMatchObject({ code: "forbidden" });
  });

  it("logs refusals and errors without a draft", async () => {
    const { actor, store } = await makeStore();
    setAiProvider({ name: "test", generate: async () => ({ status: "refused", model: "claude-opus-5-5", inputTokens: 100, outputTokens: 0, error: "general_harms" }) });
    await expect(draftProductCopy(actor, { name: "x" })).rejects.toMatchObject({ code: "ai_failed" });
    setAiProvider({ name: "test", generate: async () => { throw new Error("overloaded"); } });
    await expect(draftProductCopy(actor, { name: "x" })).rejects.toMatchObject({ code: "ai_failed" });
    const rows = await withStore(store.id, (tx) => tx.select().from(aiCallLog));
    expect(rows.map((r) => r.status).sort()).toEqual(["error", "refused"]);
    expect(rows.find((r) => r.status === "error")!.error).toContain("overloaded");
    for (const r of rows) expect(await getDraft(store.id, r.id)).toBeNull();
  });

  it("enforces the monthly quota per store", async () => {
    const { actor, store } = await makeStore();
    setAiProvider(good());
    const limit = (await usageThisMonth(store.id)).limit;
    await withStore(store.id, (tx) =>
      tx.insert(aiCallLog).values(Array.from({ length: limit }, () => ({ storeId: store.id, task: "product_copy", provider: "test", model: "x", status: "ok" }))),
    );
    await expect(draftProductCopy(actor, { name: "x" })).rejects.toMatchObject({ code: "ai_quota" });
    // next month the quota resets
    const nextMonth = new Date();
    nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1, 2);
    await expect(draftProductCopy(actor, { name: "x" }, nextMonth)).resolves.toBeTruthy();
  });

  it("estimates cost per model", () => {
    expect(costMicroUsd("claude-haiku-5-5", 1_000_000, 0)).toBe(100_000);
    expect(costMicroUsd("unknown", 1000, 1000)).toBe(0);
  });

  it("runs end to end on the fake driver without a key", async () => {
    const { actor } = await makeStore();
    const r = await draftProductCopy(actor, { name: "مبخرة" });
    expect(r.model).toBe("fake");
    expect(r.draft.titleAr).toBe("مبخرة");
  });
});
