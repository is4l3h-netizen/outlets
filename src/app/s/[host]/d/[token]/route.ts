import { storeForHost, clientIp } from "@/app/_lib/storefront";
import { download } from "@/modules/fulfillment";

const MESSAGES = {
  invalid: "الرابط غير صالح",
  expired: "انتهت صلاحية الرابط (15 دقيقة). ارجع لصفحة الطلب لإنشاء رابط جديد.",
  revoked: "أُلغي هذا التنزيل بعد استرداد المبلغ",
  exhausted: "استنفدت عدد التنزيلات المسموح",
  wrong_store: "الرابط غير صالح",
} as const;

export async function GET(req: Request, { params }: { params: Promise<{ host: string; token: string }> }) {
  const p = await params;
  const { store } = await storeForHost(p.host);
  const r = await download(decodeURIComponent(p.token), store.id, { ip: await clientIp(), userAgent: req.headers.get("user-agent") ?? undefined });
  if (!r.ok) return new Response(MESSAGES[r.reason], { status: 403, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  return new Response(new Uint8Array(r.data), {
    headers: {
      "Content-Type": r.contentType,
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(r.filename)}`,
      "Cache-Control": "private, no-store",
    },
  });
}
