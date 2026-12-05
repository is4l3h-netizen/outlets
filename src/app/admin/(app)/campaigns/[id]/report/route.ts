import { getDashboardContext } from "@/modules/auth";
import { campaignReport, reportToCsv } from "@/modules/donations";
import { sessionToken } from "../../../../_lib/session";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getDashboardContext(await sessionToken());
  if (!ctx) return new Response(null, { status: 401 });
  const { id } = await params;
  try {
    const r = await campaignReport(ctx, id);
    return new Response(reportToCsv(r), {
      headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="campaign-${r.campaign.slug}.csv"` },
    });
  } catch {
    return new Response(null, { status: 404 });
  }
}
