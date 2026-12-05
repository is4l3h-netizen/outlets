import Link from "next/link";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireCtx } from "../../_lib/session";
import { CAMPAIGN_STATUS_AR } from "../../_lib/labels";
import { createCampaign, listCampaigns } from "@/modules/donations";
import { AppError } from "@/lib/errors";
import { formatSar, sarToHalalas } from "@/lib/money";

export const dynamic = "force-dynamic";

async function createAction(form: FormData) {
  "use server";
  const ctx = await requireCtx("campaigns.manage");
  const g = (k: string) => String(form.get(k) ?? "").trim();
  try {
    await createCampaign(ctx, {
      slug: g("slug").toLowerCase(),
      title: { ar: g("title") },
      description: { ar: g("description") },
      purpose: g("purpose"),
      beneficiaries: g("beneficiaries"),
      goalHalalas: sarToHalalas(Number(g("goal"))),
      suggestedAmounts: g("amounts").split(/[,،]/).map((x) => sarToHalalas(Number(x.trim()))).filter((x) => x > 0),
      licenseNumber: g("licenseNumber") || undefined,
      licensingAuthority: g("licensingAuthority") || undefined,
      approvedIban: g("iban").replace(/\s/g, "").toUpperCase() || undefined,
      startsAt: new Date(g("startsAt")),
      endsAt: new Date(g("endsAt")),
    });
  } catch (e) {
    redirect(`/admin/campaigns?error=${encodeURIComponent(e instanceof AppError ? e.userMessage : "تحقق من الحقول")}`);
  }
  revalidatePath("/admin/campaigns");
}

export default async function Campaigns({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const ctx = await requireCtx("campaigns.manage");
  const { error } = await searchParams;
  const list = await listCampaigns(ctx.storeId);
  const today = new Date().toISOString().slice(0, 10);
  return (
    <div className="grid gap-6">
      <h1 className="text-2xl font-bold">الحملات</h1>
      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-800">{error}</p>}
      <div className="grid gap-3">
        {list.map((c) => (
          <Link key={c.id} href={`/admin/campaigns/${c.id}`} className="card flex items-center justify-between hover:border-stone-400">
            <span>{c.title.ar} · المستهدف {formatSar(c.goalHalalas)}</span>
            <span className="badge">{CAMPAIGN_STATUS_AR[c.status]}</span>
          </Link>
        ))}
      </div>
      <form action={createAction} className="card grid gap-3 sm:grid-cols-2">
        <h2 className="font-semibold sm:col-span-2">حملة جديدة (تبدأ في بيئة التجربة)</h2>
        <label className="block"><span className="label">العنوان</span><input name="title" className="input" required /></label>
        <label className="block"><span className="label">الرابط</span><input name="slug" className="input" required pattern="[a-z0-9-]+" dir="ltr" /></label>
        <label className="block sm:col-span-2"><span className="label">الوصف</span><textarea name="description" className="input" rows={2} /></label>
        <label className="block"><span className="label">الغرض</span><input name="purpose" className="input" required /></label>
        <label className="block"><span className="label">المستفيدون</span><input name="beneficiaries" className="input" required /></label>
        <label className="block"><span className="label">المستهدف (ر.س)</span><input name="goal" className="input" required inputMode="decimal" /></label>
        <label className="block"><span className="label">مبالغ مقترحة (50، 100، 500)</span><input name="amounts" className="input" required defaultValue="50, 100, 500" /></label>
        <label className="block"><span className="label">رقم ترخيص الحملة</span><input name="licenseNumber" className="input" /></label>
        <label className="block"><span className="label">الجهة المرخِّصة</span><input name="licensingAuthority" className="input" /></label>
        <label className="block sm:col-span-2"><span className="label">الآيبان المعتمد</span><input name="iban" className="input" dir="ltr" placeholder="SA…" /></label>
        <label className="block"><span className="label">البداية</span><input name="startsAt" type="date" className="input" required defaultValue={today} /></label>
        <label className="block"><span className="label">النهاية</span><input name="endsAt" type="date" className="input" required /></label>
        <button className="btn sm:col-span-2">إنشاء الحملة</button>
      </form>
    </div>
  );
}
