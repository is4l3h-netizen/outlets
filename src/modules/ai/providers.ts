/**
 * AI providers behind one interface, so a task can move between models or
 * vendors by changing a row in ai_task_config. Anthropic (Claude) is the first
 * live provider; "fake" returns canned output for development and tests.
 */
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";

export type ImageInput = { mediaType: "image/jpeg" | "image/png" | "image/webp"; base64: string };

export type GenerateRequest<S extends z.ZodType> = {
  /** The store's own key; absent → the platform's key from the environment. */
  apiKey?: string;
  model: string;
  effort: "low" | "medium" | "high" | "xhigh" | "max";
  maxTokens: number;
  system: string;
  prompt: string;
  images: ImageInput[];
  schema: S;
};

export type GenerateResult<T> =
  | { status: "ok"; output: T; model: string; inputTokens: number; outputTokens: number }
  | { status: "refused" | "invalid"; model: string; inputTokens: number; outputTokens: number; error: string };

export interface AiProvider {
  name: string;
  /** Models a store may choose for this provider, cheapest last. */
  models?: { id: string; label: string }[];
  generate<S extends z.ZodType>(req: GenerateRequest<S>): Promise<GenerateResult<z.infer<S>>>;
  /** Checks a key without spending tokens. Resolves true if usable. */
  verifyKey?(apiKey: string, model: string): Promise<boolean>;
}

/** USD per million tokens [input, output] for cost estimates in the call log. */
export const PRICES: Record<string, [number, number]> = {
  "claude-opus-5-5": [4, 20],
  "claude-sonnet-5-5": [2, 10],
  "claude-haiku-5-5": [0.1, 0.5],
  "claude-opus-4-8": [5, 25],
  // Gemini list prices (2027 rates; promotional rates until then are lower).
  "gemini-4-argon": [4, 20],
  "gemini-3.8-flash": [1.5, 7.5],
  "gemini-3.5-flash-lite": [0.3, 2.5],
  fake: [0, 0],
};

export function costMicroUsd(model: string, inputTokens: number, outputTokens: number) {
  const [i, o] = PRICES[model] ?? [0, 0];
  return Math.round(inputTokens * i + outputTokens * o); // tokens × $/M = µ$
}

const clients = new Map<string, Anthropic>();
function anthropic(apiKey?: string) {
  const k = apiKey ?? "";
  let c = clients.get(k);
  if (!c) {
    if (clients.size > 500) clients.clear();
    c = new Anthropic({ timeout: 90_000, ...(apiKey ? { apiKey } : {}) });
    clients.set(k, c);
  }
  return c;
}

export const anthropicProvider: AiProvider = {
  name: "anthropic",
  models: [
    { id: "claude-opus-5-5", label: "Claude Opus 5.5 (أعلى جودة)" },
    { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5 (متوازن)" },
    { id: "claude-haiku-5-5", label: "Claude Haiku 5.5 (الأرخص)" },
  ],
  async verifyKey(apiKey, model) {
    try {
      await anthropic(apiKey).models.retrieve(model);
      return true;
    } catch (e) {
      if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError || e instanceof Anthropic.NotFoundError) return false;
      throw e;
    }
  },
  async generate(req) {
    const client = anthropic(req.apiKey);
    const res = await client.beta.messages.parse({
      model: req.model,
      max_tokens: req.maxTokens,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: req.effort, format: betaZodOutputFormat(req.schema) },
      system: req.system,
      messages: [
        {
          role: "user",
          content: [
            ...req.images.map((img) => ({ type: "image" as const, source: { type: "base64" as const, media_type: img.mediaType, data: img.base64 } })),
            { type: "text" as const, text: req.prompt },
          ],
        },
      ],
    });
    const base = { model: res.model, inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens };
    if (res.stop_reason === "refusal") return { ...base, status: "refused", error: res.stop_details?.category ?? "refusal" };
    if (res.stop_reason === "max_tokens" || !res.parsed_output) return { ...base, status: "invalid", error: `no parsed output (${res.stop_reason})` };
    return { ...base, status: "ok", output: res.parsed_output };
  },
};

/** Deterministic stand-in: fills the schema from the hints so the whole flow runs without a key. */
export const fakeProvider: AiProvider = {
  name: "fake",
  async generate(req) {
    const hint =
      req.prompt.match(/الاسم المقترح من التاجر: (.+)/)?.[1]?.trim() ||
      req.prompt.match(/^اسم المنتج: (.+)$/m)?.[1]?.trim() ||
      req.prompt.match(/^اسم المتجر: (.+)$/m)?.[1]?.trim() ||
      req.prompt.match(/الكلمات المفتاحية من التاجر[^:]*: ([^،,\n]+)/)?.[1]?.trim() ||
      "منتج";
    const output = {
      titleAr: hint,
      titleEn: "Product",
      slug: `draft-${Math.random().toString(36).slice(2, 8)}`,
      descriptionAr: `${hint} مصنوع بعناية ليناسب استخدامك اليومي. (مسودة تجريبية: فعّل مزود الذكاء الاصطناعي للحصول على وصف حقيقي مبني على كلماتك.)`,
      highlights: ["خامة مريحة", "تصميم أنيق", "مناسب للمناسبات"],
      imageAltAr: `صورة ${hint}`,
      seoTitleAr: hint,
      seoDescriptionAr: `اشترِ ${hint} أونلاين مع توصيل داخل السعودية.`,
      // Fields of the SEO tasks (one canned object serves every task schema; zod drops the rest).
      title: `${hint} | تسوق أونلاين بتوصيل داخل السعودية`,
      description: `${hint} بجودة عالية وسعر شامل الضريبة، مع توصيل سريع داخل المملكة ودفع آمن بمدى والبطاقات وApple Pay.`,
      keywords: `${hint}، شراء ${hint}، ${hint} أونلاين`,
      about: `متجر سعودي يقدم ${hint} بجودة عالية. (نص تجريبي: فعّل مزود الذكاء الاصطناعي للحصول على نص حقيقي.)`,
      faq: [
        { q: "كم يستغرق التوصيل؟", a: "يصل الطلب عادة خلال 2 إلى 5 أيام عمل داخل المملكة." },
        { q: "ما طرق الدفع المتاحة؟", a: "مدى والبطاقات الائتمانية وApple Pay عبر صفحة دفع آمنة." },
      ],
    };
    const parsed = req.schema.safeParse(output);
    if (!parsed.success) return { status: "invalid", model: "fake", inputTokens: 0, outputTokens: 0, error: parsed.error.message };
    return { status: "ok", output: parsed.data, model: "fake", inputTokens: 0, outputTokens: 0 };
  },
};
