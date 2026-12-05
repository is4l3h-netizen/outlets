/** Shared pieces of the SEO screens: FAQ editor, search-result preview, length hint, form parsing. */
import { LIMITS } from "@/modules/seo";

export function parseFaq(form: FormData) {
  const out: { q: string; a: string }[] = [];
  for (let i = 0; i < LIMITS.faqMax; i++) {
    const q = String(form.get(`faq_q_${i}`) ?? "").trim();
    const a = String(form.get(`faq_a_${i}`) ?? "").trim();
    if (q && a) out.push({ q, a });
  }
  return out;
}

export function FaqEditor({ faq, rows = 5 }: { faq: { q: string; a: string }[]; rows?: number }) {
  const n = Math.min(LIMITS.faqMax, Math.max(rows, faq.length + 1));
  return (
    <fieldset className="grid gap-3">
      <legend className="label">الأسئلة الشائعة (تظهر في الصفحة وتقرؤها محركات البحث والإجابة)</legend>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="grid gap-2 rounded-xl border border-stone-200 p-3">
          <input name={`faq_q_${i}`} className="input" placeholder={`السؤال ${i + 1}`} defaultValue={faq[i]?.q} aria-label={`السؤال ${i + 1}`} />
          <textarea name={`faq_a_${i}`} className="input" rows={2} placeholder="الجواب: ابدأ بالإجابة مباشرة في أول جملة" defaultValue={faq[i]?.a} aria-label={`جواب السؤال ${i + 1}`} />
        </div>
      ))}
      <p className="text-xs text-stone-500">اترك الصف فارغًا لحذفه. حتى {LIMITS.faqMax} أسئلة.</p>
    </fieldset>
  );
}

/** How the page may look in Google results. */
export function SerpPreview({ title, description, url }: { title: string; description: string; url: string }) {
  const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
  return (
    <div className="rounded-xl border border-stone-200 bg-white p-4" aria-label="معاينة نتيجة البحث">
      <p className="text-xs text-stone-500">معاينة في نتائج البحث</p>
      <p className="mt-1 truncate text-xs text-emerald-800" dir="ltr">{url}</p>
      <p className="text-lg leading-7 text-blue-800">{cut(title || "بلا عنوان", 62)}</p>
      <p className="text-sm leading-6 text-stone-600">{cut(description || "لا يوجد وصف: ستختار محركات البحث نصًا من الصفحة.", 160)}</p>
    </div>
  );
}

export function LengthHint({ value, min, max }: { value: string; min: number; max: number }) {
  const n = value.length;
  const ok = n >= min && n <= max;
  return (
    <span className={`text-xs ${ok ? "text-teal-700" : "text-amber-700"}`}>
      {n} حرفًا · المناسب {min} إلى {max}
    </span>
  );
}

export function ScoreBadge({ score }: { score: number }) {
  const tone = score >= 80 ? "bg-teal-50 text-teal-800 ring-teal-200" : score >= 50 ? "bg-amber-50 text-amber-800 ring-amber-200" : "bg-red-50 text-red-800 ring-red-200";
  return <span className={`inline-flex min-w-12 justify-center rounded-full px-2 py-0.5 text-sm font-semibold ring-1 ${tone}`}>{score}%</span>;
}
