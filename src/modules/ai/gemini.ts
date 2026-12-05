/**
 * Google Gemini as an AI provider, for stores that bring their own Gemini key.
 * Structured output: the zod schema is sent as JSON Schema and the reply is
 * validated with the same zod schema.
 */
import { ApiError, FinishReason, GoogleGenAI, ThinkingLevel } from "@google/genai";
import { z } from "zod";
import type { AiProvider } from "./providers";

const clients = new Map<string, GoogleGenAI>();
function gemini(apiKey?: string) {
  const k = apiKey ?? process.env.GEMINI_API_KEY ?? "";
  let c = clients.get(k);
  if (!c) {
    if (clients.size > 500) clients.clear();
    c = new GoogleGenAI({ apiKey: k, httpOptions: { timeout: 90_000 } });
    clients.set(k, c);
  }
  return c;
}

/** Our effort levels → Gemini thinking levels (Gemini 3.x supports low/medium/high). */
const THINKING: Record<string, ThinkingLevel> = {
  low: ThinkingLevel.LOW,
  medium: ThinkingLevel.MEDIUM,
  high: ThinkingLevel.HIGH,
  xhigh: ThinkingLevel.HIGH,
  max: ThinkingLevel.HIGH,
};

export const geminiProvider: AiProvider = {
  name: "gemini",
  models: [
    { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash (متوازن)" },
    { id: "gemini-4-argon", label: "Gemini 4 Argon (أعلى جودة)" },
    { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite (الأرخص)" },
  ],
  async verifyKey(apiKey, model) {
    try {
      await gemini(apiKey).models.get({ model });
      return true;
    } catch (e) {
      if (e instanceof ApiError && [400, 401, 403, 404].includes(e.status)) return false;
      throw e;
    }
  },
  async generate(req) {
    const res = await gemini(req.apiKey).models.generateContent({
      model: req.model,
      contents: [
        {
          role: "user",
          parts: [...req.images.map((img) => ({ inlineData: { mimeType: img.mediaType, data: img.base64 } })), { text: req.prompt }],
        },
      ],
      config: {
        systemInstruction: req.system,
        maxOutputTokens: req.maxTokens,
        responseMimeType: "application/json",
        responseJsonSchema: z.toJSONSchema(req.schema, { target: "draft-2020-12", unrepresentable: "any" }),
        thinkingConfig: { thinkingLevel: THINKING[req.effort] ?? ThinkingLevel.MEDIUM },
      },
    });
    const u = res.usageMetadata ?? {};
    const base = {
      // The requested id, so prices in the call log match (modelVersion may carry a suffix).
      model: req.model,
      inputTokens: u.promptTokenCount ?? 0,
      // Thinking tokens are billed as output.
      outputTokens: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0),
    };
    const finish = res.candidates?.[0]?.finishReason;
    if (res.promptFeedback?.blockReason || finish === FinishReason.SAFETY || finish === FinishReason.PROHIBITED_CONTENT) {
      return { ...base, status: "refused", error: String(res.promptFeedback?.blockReason ?? finish) };
    }
    if (finish === FinishReason.MAX_TOKENS) return { ...base, status: "invalid", error: "max tokens" };
    let json: unknown;
    try {
      json = JSON.parse(res.text ?? "");
    } catch {
      return { ...base, status: "invalid", error: `not JSON (${finish ?? "no finish reason"})` };
    }
    const parsed = req.schema.safeParse(json);
    if (!parsed.success) return { ...base, status: "invalid", error: parsed.error.message.slice(0, 500) };
    return { ...base, status: "ok", output: parsed.data };
  },
};
