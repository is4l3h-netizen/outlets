const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

type Rendered = { subject: string; text: string; html: string };

const wrap = (body: string) =>
  `<!doctype html><html lang="ar" dir="rtl"><body style="font-family:Tahoma,Arial,sans-serif;line-height:1.7">${body}</body></html>`;

const templates: Record<string, (v: Record<string, any>) => Rendered> = {
  digital_delivery: (v) => ({
    subject: `منتجك جاهز للتنزيل: طلب رقم ${v.orderNumber}`,
    text: `شكرًا لشرائك من ${v.storeName}.\nنزّل ملفاتك من الرابط التالي (حتى ${v.maxDownloads} مرات لكل ملف):\n${v.downloadsUrl}`,
    html: wrap(
      `<p>شكرًا لشرائك من <b>${esc(v.storeName)}</b>.</p><p>نزّل ملفاتك من الرابط التالي (حتى ${esc(v.maxDownloads)} مرات لكل ملف):</p><p><a href="${esc(v.downloadsUrl)}">صفحة التنزيل</a></p>`,
    ),
  }),
  donation_receipt: (v) => ({
    subject: `إيصال تبرع رقم ${v.receiptNumber}`,
    text: `جزاك الله خيرًا. استلمت ${v.charityName} تبرعك بمبلغ ${v.amount} لحملة «${v.campaignTitle}».\nرقم الإيصال: ${v.receiptNumber}\nترخيص الحملة: ${v.licenseNumber ?? "—"}${v.sandbox ? "\n(تبرع اختباري في بيئة التجربة، لم يُحصَّل أي مبلغ)" : ""}\n${v.receiptUrl}`,
    html: wrap(
      `<p>جزاك الله خيرًا.</p><p>استلمت <b>${esc(v.charityName)}</b> تبرعك بمبلغ <b>${esc(v.amount)}</b> لحملة «${esc(v.campaignTitle)}».</p><p>رقم الإيصال: ${esc(v.receiptNumber)}<br/>ترخيص الحملة: ${esc(v.licenseNumber ?? "—")}</p>${v.sandbox ? "<p><b>تبرع اختباري في بيئة التجربة، لم يُحصَّل أي مبلغ.</b></p>" : ""}<p><a href="${esc(v.receiptUrl)}">عرض الإيصال</a></p>`,
    ),
  }),
};

export function renderTemplate(name: string, _locale: "ar" | "en", vars: Record<string, unknown>): Rendered {
  const t = templates[name];
  if (!t) throw new Error(`unknown template ${name}`);
  return t(vars);
}
