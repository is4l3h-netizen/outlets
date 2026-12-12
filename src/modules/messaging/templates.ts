const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

type Rendered = { subject: string; text: string; html: string };

const wrap = (body: string) =>
  `<!doctype html><html lang="ar" dir="rtl"><body style="font-family:Tahoma,Arial,sans-serif;line-height:1.7">${body}</body></html>`;

type Item = { title: string; quantity: number; total: string };
const itemsTable = (items: Item[] = []) =>
  items.length
    ? `<table cellpadding="6" style="border-collapse:collapse;margin:8px 0">${items
        .map((i) => `<tr><td>${esc(i.title)} × ${esc(i.quantity)}</td><td style="text-align:left">${esc(i.total)}</td></tr>`)
        .join("")}</table>`
    : "";

const templates: Record<string, (v: Record<string, any>) => Rendered> = {
  password_reset: (v) => ({
    subject: "إعادة تعيين كلمة المرور",
    text: `أهلًا ${v.name}،\nلتعيين كلمة مرور جديدة للوحة التحكم افتح الرابط التالي خلال ${v.minutes} دقيقة:\n${v.url}\nإذا لم تطلب ذلك فتجاهل هذه الرسالة، وكلمة مرورك الحالية تبقى كما هي.`,
    html: wrap(
      `<p>أهلًا ${esc(v.name)}،</p><p>لتعيين كلمة مرور جديدة للوحة التحكم اضغط الرابط التالي خلال ${esc(v.minutes)} دقيقة:</p><p><a href="${esc(v.url)}">تعيين كلمة مرور جديدة</a></p><p>إذا لم تطلب ذلك فتجاهل هذه الرسالة، وكلمة مرورك الحالية تبقى كما هي.</p>`,
    ),
  }),
  order_placed: (v) => {
    const pay = v.cod ? `الدفع عند الاستلام: ${v.total}` : `المبلغ المدفوع: ${v.total}`;
    return {
      subject: `استلمنا طلبك رقم ${v.orderNumber} من ${v.storeName}`,
      text: `${v.storeName}: استلمنا طلبك رقم ${v.orderNumber}. ${pay}. تابع طلبك: ${v.orderUrl}`,
      html: wrap(
        `<p>أهلًا ${esc(v.customerName)}،</p><p>شكرًا لطلبك من <b>${esc(v.storeName)}</b>. استلمنا طلبك رقم <b>${esc(v.orderNumber)}</b> ونجهّزه الآن.</p>${itemsTable(v.items)}<p><b>${esc(pay)}</b></p><p><a href="${esc(v.orderUrl)}">تابع حالة طلبك</a></p>`,
      ),
    };
  },
  order_shipped: (v) => ({
    subject: `طلبك رقم ${v.orderNumber} في الطريق إليك`,
    text: `${v.storeName}: طلبك رقم ${v.orderNumber} خرج للشحن${v.carrier ? ` مع ${v.carrier}` : ""}${v.trackingNumber ? `، رقم التتبع ${v.trackingNumber}` : ""}. ${v.orderUrl}`,
    html: wrap(
      `<p>أهلًا ${esc(v.customerName)}،</p><p>طلبك رقم <b>${esc(v.orderNumber)}</b> من <b>${esc(v.storeName)}</b> في الطريق إليك.</p>${v.carrier ? `<p>شركة الشحن: ${esc(v.carrier)}<br/>رقم التتبع: <span dir="ltr">${esc(v.trackingNumber)}</span></p>` : ""}${v.cod ? `<p>جهّز مبلغ <b>${esc(v.total)}</b> للدفع عند الاستلام.</p>` : ""}<p><a href="${esc(v.orderUrl)}">تفاصيل الطلب</a></p>`,
    ),
  }),
  order_delivered: (v) => ({
    subject: `تم تسليم طلبك رقم ${v.orderNumber}`,
    text: `${v.storeName}: تم تسليم طلبك رقم ${v.orderNumber}. شكرًا لثقتك. ${v.orderUrl}`,
    html: wrap(
      `<p>أهلًا ${esc(v.customerName)}،</p><p>تم تسليم طلبك رقم <b>${esc(v.orderNumber)}</b> من <b>${esc(v.storeName)}</b>. نتمنى أن ينال إعجابك.</p><p><a href="${esc(v.orderUrl)}">تفاصيل الطلب</a></p>`,
    ),
  }),
  order_new_staff: (v) => ({
    subject: `طلب جديد رقم ${v.orderNumber} · ${v.total}${v.cod ? " · دفع عند الاستلام" : ""}`,
    text: `طلب جديد في ${v.storeName}: رقم ${v.orderNumber}، ${v.total}${v.cod ? " (دفع عند الاستلام)" : ""}. العميل: ${v.customerName} ${v.phone}. ${v.adminUrl}`,
    html: wrap(
      `<p>طلب جديد في <b>${esc(v.storeName)}</b>.</p><p>رقم الطلب: <b>${esc(v.orderNumber)}</b><br/>الإجمالي: <b>${esc(v.total)}</b>${v.cod ? " (دفع عند الاستلام)" : ""}<br/>العميل: ${esc(v.customerName)} <span dir="ltr">${esc(v.phone)}</span></p>${itemsTable(v.items)}<p><a href="${esc(v.adminUrl)}">افتح الطلب في لوحة التحكم</a></p>`,
    ),
  }),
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
