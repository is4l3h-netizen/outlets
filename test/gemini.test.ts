/** Gemini provider: request shape (JSON schema, thinking, key header), parsing, refusals, and per-store selection. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { geminiProvider } from "@/modules/ai/gemini";
import { draftProductCopy, getStoreAiSetting, saveStoreAiSetting } from "@/modules/ai";
import { makeStore } from "./helpers";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

type Captured = { url: string; headers: Headers; body: any };
function stubGemini(reply: (c: Captured) => unknown, status = 200) {
  const calls: Captured[] = [];
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.includes("generativelanguage.googleapis.com")) return realFetch(input, init);
    const c = { url, headers: new Headers(init?.headers), body: init?.body ? JSON.parse(String(init.body)) : null };
    calls.push(c);
    return new Response(JSON.stringify(reply(c)), { status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return calls;
}

const schema = z.object({ title: z.string(), tags: z.array(z.string()) });
const ok = (obj: unknown, finishReason = "STOP") => ({
  candidates: [{ content: { role: "model", parts: [{ text: JSON.stringify(obj) }] }, finishReason }],
  usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 40, thoughtsTokenCount: 60 },
  modelVersion: "gemini-3.8-flash-001",
});

describe("gemini provider", () => {
  it("sends the schema as JSON Schema with thinking level and the store key, and parses the reply", async () => {
    const calls = stubGemini(() => ok({ title: "عباية", tags: ["سوداء"] }));
    const r = await geminiProvider.generate({
      apiKey: "AIza-store-key-123456789",
      model: "gemini-3.8-flash",
      effort: "medium",
      maxTokens: 2000,
      system: "نظام",
      prompt: "اكتب",
      images: [{ mediaType: "image/jpeg", base64: "AAAA" }],
      schema,
    });
    expect(r).toEqual({ status: "ok", output: { title: "عباية", tags: ["سوداء"] }, model: "gemini-3.8-flash", inputTokens: 120, outputTokens: 100 });
    const c = calls[0]!;
    expect(c.url).toContain("models/gemini-3.8-flash:generateContent");
    expect(c.headers.get("x-goog-api-key")).toBe("AIza-store-key-123456789");
    expect(c.body.generationConfig.responseMimeType).toBe("application/json");
    expect(c.body.generationConfig.responseJsonSchema.properties.tags.type).toBe("array");
    expect(c.body.generationConfig.thinkingConfig.thinkingLevel).toBe("MEDIUM");
    expect(c.body.systemInstruction.parts[0].text).toBe("نظام");
    expect(c.body.contents[0].parts[0].inlineData.mimeType).toBe("image/jpeg");
  });

  it("reports refusals, truncation and schema mismatches", async () => {
    const base = { apiKey: "AIza-x-123456789012345", model: "gemini-3.8-flash", effort: "low" as const, maxTokens: 100, system: "s", prompt: "p", images: [], schema };
    stubGemini(() => ok({}, "SAFETY"));
    expect((await geminiProvider.generate(base)).status).toBe("refused");
    stubGemini(() => ({ promptFeedback: { blockReason: "PROHIBITED_CONTENT" }, candidates: [] }));
    expect((await geminiProvider.generate(base)).status).toBe("refused");
    stubGemini(() => ok({ title: "x" }, "MAX_TOKENS"));
    expect((await geminiProvider.generate(base)).status).toBe("invalid");
    stubGemini(() => ok({ title: 5 }));
    expect((await geminiProvider.generate(base)).status).toBe("invalid");
  });

  it("checks keys: rejected key → false", async () => {
    stubGemini(() => ({ error: { code: 400, message: "API key not valid", status: "INVALID_ARGUMENT" } }), 400);
    expect(await geminiProvider.verifyKey!("AIza-bad-key-0000000000", "gemini-3.8-flash")).toBe(false);
    stubGemini(() => ({ name: "models/gemini-3.8-flash" }));
    expect(await geminiProvider.verifyKey!("AIza-good-key-000000000", "gemini-3.8-flash")).toBe(true);
  });

  it("a store can choose Gemini; product copy then goes to Gemini with the store's key", async () => {
    const { actor, store } = await makeStore();
    const calls = stubGemini((c) =>
      c.url.includes(":generateContent")
        ? ok({ titleAr: "مبخرة", titleEn: "Burner", slug: "burner", descriptionAr: "مبخرة نحاس", highlights: ["نحاس"], imageAltAr: "مبخرة", seoTitleAr: "مبخرة", seoDescriptionAr: "مبخرة نحاس" })
        : { name: "models/gemini-3.8-flash" },
    );
    await expect(saveStoreAiSetting(actor, { provider: "gemini", model: "claude-opus-5-5", apiKey: "AIza-store-key-1234567890" })).rejects.toMatchObject({ code: "ai_model" });
    await saveStoreAiSetting(actor, { provider: "gemini", model: "gemini-3.8-flash", apiKey: "AIza-store-key-1234567890" });
    expect(await getStoreAiSetting(store.id)).toMatchObject({ provider: "gemini", model: "gemini-3.8-flash" });
    const r = await draftProductCopy(actor, { keywords: "مبخرة، نحاس" });
    expect(r.draft.titleAr).toBe("مبخرة");
    expect(calls.at(-1)!.headers.get("x-goog-api-key")).toBe("AIza-store-key-1234567890");
  });
});
