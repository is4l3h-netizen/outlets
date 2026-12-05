/**
 * AI content. One entry point, generate(task, input, actor), that looks up the
 * task's provider/model in ai_task_config, enforces the store's monthly quota,
 * calls the provider and writes ai_call_log (tokens, cost, outcome, output).
 * Output is always a draft that a person reviews before it is saved.
 *
 * First task: product_copy — Arabic title, description, highlights, image alt
 * text and SEO fields built on the merchant's keywords and short description
 * (a photo is optional extra context).
 */
import { geminiProvider } from "./gemini";
import { and, eq, gte, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { platformDb, withStore } from "@/db/client";
import { aiCallLog, aiTaskConfig, storeAiSetting } from "@/db/schema";
import { env } from "@/lib/env";
import { openSecret, sealSecret } from "@/lib/crypto";
import { audit } from "../tenancy";
import { AppError } from "@/lib/errors";
import { assertPermission } from "../auth";
import type { Actor } from "../catalog";
import { storage, storeKey, assertKeyInStore } from "../storage";
import { anthropicProvider, costMicroUsd, fakeProvider, type AiProvider, type ImageInput } from "./providers";

export { PRICES, costMicroUsd, type AiProvider } from "./providers";

export const productCopySchema = z.object({
  titleAr: z.string().describe("اسم المنتج بالعربية، قصير وواضح، بلا مبالغة"),
  titleEn: z.string().describe("Short English product name"),
  slug: z.string().describe("URL slug: lowercase English letters, digits and hyphens"),
  descriptionAr: z.string().describe("وصف عربي من فقرتين قصيرتين"),
  highlights: z.array(z.string()).describe("3 إلى 5 مزايا قصيرة"),
  imageAltAr: z.string().describe("نص بديل للصورة يصف ما يظهر فيها"),
  seoTitleAr: z.string().describe("عنوان لمحركات البحث، 60 حرفاً أو أقل"),
  seoDescriptionAr: z.string().describe("وصف لمحركات البحث، 155 حرفاً أو أقل"),
});
export type ProductCopy = z.infer<typeof productCopySchema>;

const PRODUCT_COPY_SYSTEM = `أنت كاتب محتوى لمتاجر إلكترونية سعودية. تكتب بالعربية الفصحى البسيطة القريبة من لغة السوق السعودي، بنبرة ودودة وواضحة.
قواعد:
- ابنِ المحتوى على كلمات التاجر ووصفه المختصر، ولا تضف إلا ما ذكره التاجر أو يظهر بوضوح في الصورة إن وُجدت. لا تخترع مقاسات أو خامات أو نسباً أو شهادات أو أسعاراً أو ادعاءات صحية.
- إن لم تتأكد من الخامة أو اللون فاستخدم وصفاً عاماً بدلاً من التخمين.
- لا تذكر المنافسين ولا تستخدم صيغ التفضيل المطلق (الأفضل، رقم 1).
- slug بالإنجليزية بحروف صغيرة وشرطات فقط.`;

export const providers: Record<string, AiProvider> = { anthropic: anthropicProvider, gemini: geminiProvider };
export const PROVIDER_LABELS: Record<string, string> = { anthropic: "Anthropic (Claude)", gemini: "Google (Gemini)" };
let override: AiProvider | undefined;
/** Test hook: route every task to this provider. */
export const setAiProvider = (p: AiProvider | undefined) => (override = p);
const providerFor = (name: string) => override ?? providers[name];

// ───────────── per-store provider account (entered by the owner) ─────────────

const settingInput = z.object({
  provider: z.string().refine((p) => p in providers, "مزود غير مدعوم"),
  model: z.string().min(1),
  apiKey: z.string().trim().min(20, "المفتاح قصير").max(300),
});

/** Saves the store's own AI key (sealed) after checking it with the provider. */
export async function saveStoreAiSetting(actor: Actor, raw: z.input<typeof settingInput>) {
  assertPermission(actor, "ai.keys");
  const input = settingInput.parse(raw);
  const p = providerFor(input.provider)!;
  if (p.models && !p.models.some((m) => m.id === input.model)) throw new AppError("ai_model", "النموذج غير متاح لهذا المزود");
  let ok: boolean;
  try {
    ok = p.verifyKey ? await p.verifyKey(input.apiKey, input.model) : true;
  } catch {
    throw new AppError("ai_verify", "تعذر التحقق من المفتاح الآن، حاول بعد قليل", 502);
  }
  if (!ok) throw new AppError("ai_bad_key", "المفتاح غير صحيح أو لا يملك صلاحية لهذا النموذج");
  const values = { provider: input.provider, model: input.model, apiKeyEnc: sealSecret(input.apiKey), keyHint: input.apiKey.slice(-4), updatedAt: new Date() };
  await withStore(actor.storeId, async (tx) => {
    await tx.insert(storeAiSetting).values({ storeId: actor.storeId, ...values }).onConflictDoUpdate({ target: storeAiSetting.storeId, set: values });
    await audit(tx, actor.storeId, actor.accountId, "ai.key_saved", input.provider, { provider: input.provider, model: input.model, keyHint: values.keyHint });
  });
}

/** Changes the model without re-entering the key. */
export async function setStoreAiModel(actor: Actor, model: string) {
  assertPermission(actor, "ai.keys");
  const cur = await getStoreAiSetting(actor.storeId);
  if (!cur) throw new AppError("ai_no_key", "أضف مفتاح المزود أولاً");
  const p = providerFor(cur.provider);
  if (p?.models && !p.models.some((m) => m.id === model)) throw new AppError("ai_model", "النموذج غير متاح لهذا المزود");
  await withStore(actor.storeId, async (tx) => {
    await tx.update(storeAiSetting).set({ model, updatedAt: new Date() }).where(eq(storeAiSetting.storeId, actor.storeId));
    await audit(tx, actor.storeId, actor.accountId, "ai.model_changed", cur.provider, { model });
  });
}

export async function removeStoreAiSetting(actor: Actor) {
  assertPermission(actor, "ai.keys");
  await withStore(actor.storeId, async (tx) => {
    await tx.delete(storeAiSetting).where(eq(storeAiSetting.storeId, actor.storeId));
    await audit(tx, actor.storeId, actor.accountId, "ai.key_removed", null);
  });
}

/** What the dashboard may show: never the key itself. */
export async function getStoreAiSetting(storeId: string) {
  const [row] = await withStore(storeId, (tx) => tx.select().from(storeAiSetting).where(eq(storeAiSetting.storeId, storeId)));
  return row ? { provider: row.provider, model: row.model, keyHint: row.keyHint, updatedAt: row.updatedAt } : null;
}

async function storeKey_(storeId: string) {
  const [row] = await withStore(storeId, (tx) => tx.select().from(storeAiSetting).where(eq(storeAiSetting.storeId, storeId)));
  return row ? { provider: row.provider, model: row.model, apiKey: openSecret(row.apiKeyEnc) } : null;
}

async function taskConfig(task: string) {
  const [row] = await platformDb().select().from(aiTaskConfig).where(eq(aiTaskConfig.task, task));
  return row ?? { task, provider: "anthropic", model: "claude-opus-5-5", effort: "medium", maxTokens: 4000, enabled: true };
}

function monthStart(now: Date) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

export async function usageThisMonth(storeId: string, now = new Date()) {
  const [r] = await withStore(storeId, (tx) =>
    tx
      .select({ calls: sql<number>`count(*)::int`, cost: sql<number>`coalesce(sum(${aiCallLog.costMicroUsd}),0)::int` })
      .from(aiCallLog)
      .where(and(gte(aiCallLog.createdAt, monthStart(now)))),
  );
  return { calls: r?.calls ?? 0, costMicroUsd: r?.cost ?? 0, limit: env().AI_MONTHLY_LIMIT };
}

/** Normalises an uploaded photo for the model: rotated, ≤1568px, JPEG. */
async function prepareImage(data: Buffer): Promise<Buffer> {
  const sharp = (await import("sharp")).default;
  return sharp(data).rotate().resize({ width: 1568, height: 1568, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
}

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

/** Drafts product copy from the merchant's keywords and short description (photo optional). Returns the log id (the draft id) and the draft. */
export async function draftProductCopy(
  actor: Actor,
  input: { keywords?: string; brief?: string; name?: string; image?: { data: Buffer; contentType: string }; type?: "physical" | "digital" },
  now = new Date(),
) {
  assertPermission(actor, "catalog.write");
  // The merchant's own words drive the copy; the photo is optional extra context.
  if (!input.keywords?.trim() && !input.brief?.trim()) throw new AppError("ai_empty", "اكتب كلمات مفتاحية أو وصفاً مختصراً للمنتج");
  if (input.image && !IMAGE_TYPES.includes(input.image.contentType)) throw new AppError("bad_image", "نوع الصورة غير مدعوم");
  if (input.image && input.image.data.length > 10 * 1024 * 1024) throw new AppError("too_large", "حجم الصورة أكبر من 10 ميغابايت");

  // Check the quota before storing the photo.
  await resolveRunner(actor.storeId, "product_copy", now);

  let imageKey: string | null = null;
  const images: ImageInput[] = [];
  if (input.image) {
    const jpeg = await prepareImage(input.image.data);
    imageKey = storeKey(actor.storeId, "ai-drafts", `${randomUUID()}.jpg`);
    await storage().put("private", imageKey, jpeg, "image/jpeg");
    images.push({ mediaType: "image/jpeg", base64: jpeg.toString("base64") });
  }

  const prompt = [
    "اكتب محتوى صفحة منتج لمتجر إلكتروني سعودي، مبنياً على ما كتبه التاجر أدناه.",
    `نوع المنتج: ${input.type === "digital" ? "رقمي (ملف للتنزيل)" : "منتج عيني يُشحن"}`,
    input.name?.trim() ? `الاسم المقترح من التاجر: ${input.name.trim().slice(0, 200)}` : "",
    input.keywords?.trim() ? `الكلمات المفتاحية من التاجر (استخدمها بشكل طبيعي في الاسم والوصف وحقول البحث): ${input.keywords.trim().slice(0, 500)}` : "",
    input.brief?.trim() ? `وصف مختصر من التاجر:\n${input.brief.trim().slice(0, 2000)}` : "",
    images.length
      ? "الصورة المرفقة للسياق فقط: اعتمد على كلام التاجر أولاً، واستعن بالصورة في التفاصيل الظاهرة والنص البديل، ولا تخالف ما كتبه التاجر."
      : "لا توجد صورة؛ اعتمد على كلام التاجر فقط، واكتب النص البديل للصورة عاماً بحسب اسم المنتج.",
  ]
    .filter(Boolean)
    .join("\n");

  const r = await runAiTask(actor, { task: "product_copy", system: PRODUCT_COPY_SYSTEM, prompt, images, schema: productCopySchema, imageKey, clean: cleanCopy }, now);
  return { id: r.id, draft: r.output, model: r.model, inputTokens: r.inputTokens, outputTokens: r.outputTokens, costMicroUsd: r.costMicroUsd };
}

/** Which provider, model and key a task runs with for this store; enforces the platform quota. */
async function resolveRunner(storeId: string, task: string, now: Date) {
  const cfg = await taskConfig(task);
  if (!cfg.enabled) throw new AppError("ai_disabled", "توليد المحتوى متوقف حالياً");
  // The store's own key (from the dashboard) wins; otherwise the platform's, which is rationed per month.
  const own = await storeKey_(storeId);
  if (!own) {
    const usage = await usageThisMonth(storeId, now);
    if (usage.calls >= usage.limit) throw new AppError("ai_quota", `بلغت حد ${usage.limit} مسودة هذا الشهر. أضف مفتاحك من الإعدادات لتجاوز الحد.`, 429);
  }
  const provider = own ? providerFor(own.provider) : override ?? (env().AI_DRIVER === "fake" ? fakeProvider : providers[cfg.provider]);
  if (!provider) throw new AppError("ai_provider", "مزود الذكاء الاصطناعي غير مهيأ");
  return { cfg, provider, apiKey: own?.apiKey, model: own?.model ?? cfg.model };
}

/**
 * Runs one AI task for a store: provider/model/key resolution, quota, call,
 * structured output, and the call log. The output is a draft for review.
 */
export async function runAiTask<S extends z.ZodType>(
  actor: Actor,
  t: { task: string; system: string; prompt: string; images?: ImageInput[]; schema: S; imageKey?: string | null; clean?: (o: z.infer<S>) => z.infer<S> },
  now = new Date(),
) {
  const { cfg, provider, apiKey, model } = await resolveRunner(actor.storeId, t.task, now);
  const imageKey = t.imageKey ?? null;
  const started = Date.now();
  let result;
  try {
    result = await provider.generate({ apiKey, model, effort: cfg.effort as "medium", maxTokens: cfg.maxTokens, system: t.system, prompt: t.prompt, images: t.images ?? [], schema: t.schema });
  } catch (e) {
    await log(actor, t.task, { provider: provider.name, model, status: "error", error: (e as Error).message.slice(0, 500), latencyMs: Date.now() - started, imageKey });
    throw new AppError("ai_failed", "تعذر توليد المحتوى الآن، حاول بعد قليل", 502);
  }
  const latencyMs = Date.now() - started;
  const tokens = { inputTokens: result.inputTokens, outputTokens: result.outputTokens, costMicroUsd: costMicroUsd(result.model, result.inputTokens, result.outputTokens) };
  if (result.status !== "ok") {
    await log(actor, t.task, { provider: provider.name, model: result.model, status: result.status, error: result.error, latencyMs, imageKey, ...tokens });
    throw new AppError("ai_failed", result.status === "refused" ? "رفض النموذج هذا الطلب، جرّب صياغة أخرى" : "لم يكتمل الرد، حاول مرة أخرى", 502);
  }
  const output = (t.clean ? t.clean(result.output) : result.output) as z.infer<S>;
  const id = await log(actor, t.task, { provider: provider.name, model: result.model, status: "ok", output: output as Record<string, unknown>, latencyMs, imageKey, ...tokens });
  return { id, output, model: result.model, ...tokens };
}

function cleanCopy(c: ProductCopy): ProductCopy {
  const slug = c.slug.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "product";
  return {
    ...c,
    slug,
    highlights: c.highlights.map((h) => h.trim()).filter(Boolean).slice(0, 6),
    seoTitleAr: c.seoTitleAr.slice(0, 70),
    seoDescriptionAr: c.seoDescriptionAr.slice(0, 170),
  };
}

async function log(
  actor: Actor,
  task: string,
  r: { provider: string; model: string; status: string; error?: string; output?: Record<string, unknown>; latencyMs: number; imageKey: string | null; inputTokens?: number; outputTokens?: number; costMicroUsd?: number },
) {
  const [row] = await withStore(actor.storeId, (tx) =>
    tx
      .insert(aiCallLog)
      .values({
        storeId: actor.storeId,
        accountId: actor.accountId,
        task,
        provider: r.provider,
        model: r.model,
        status: r.status,
        error: r.error,
        output: r.output,
        latencyMs: r.latencyMs,
        imageKey: r.imageKey,
        inputTokens: r.inputTokens ?? 0,
        outputTokens: r.outputTokens ?? 0,
        costMicroUsd: r.costMicroUsd ?? 0,
      })
      .returning({ id: aiCallLog.id }),
  );
  return row!.id;
}

/** A saved draft of this store, for pre-filling the product form. */
export async function getDraft(storeId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [row] = await withStore(storeId, (tx) =>
    tx.select().from(aiCallLog).where(and(eq(aiCallLog.id, id), eq(aiCallLog.status, "ok"), eq(aiCallLog.task, "product_copy"))),
  );
  if (!row) return null;
  return { id: row.id, draft: row.output as ProductCopy, imageKey: row.imageKey, model: row.model };
}

/** The draft's photo, to attach to the product created from it. */
export async function draftImage(storeId: string, imageKey: string) {
  assertKeyInStore(imageKey, storeId);
  return storage().get("private", imageKey);
}

/** Composes the description saved on the product from the draft parts. */
export function composeDescription(d: Pick<ProductCopy, "descriptionAr" | "highlights">) {
  return [d.descriptionAr.trim(), ...d.highlights.map((h) => `• ${h}`)].filter(Boolean).join("\n\n");
}
