import type { Invoice } from "@/modules/invoice";
import { formatSar } from "@/lib/money";
import { PrintButton } from "./print-button";

const dateFmt = new Intl.DateTimeFormat("ar-SA-u-nu-latn-ca-gregory", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Riyadh" });

/** Printable simplified tax invoice (or receipt when the store has no VAT number). */
export function InvoiceView({ inv }: { inv: Invoice }) {
  return (
    <article className="mx-auto grid w-full max-w-2xl gap-4 print:max-w-none">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="grid gap-1">
          <h1 className="page-title">{inv.kind === "tax" ? "فاتورة ضريبية مبسطة" : "إيصال شراء"}</h1>
          <p className="text-sm text-stone-600">
            رقم الفاتورة <span className="num" dir="ltr">{inv.number}</span> · {dateFmt.format(inv.issuedAt)}
          </p>
        </div>
        {inv.qrSvg && (
          <div
            role="img"
            aria-label="رمز الفاتورة الضريبية (QR)"
            className="size-32 shrink-0 [&>svg]:size-full"
            dangerouslySetInnerHTML={{ __html: inv.qrSvg }}
          />
        )}
      </header>
      <section className="card grid gap-1 text-sm">
        <p className="font-semibold">{inv.seller.name}</p>
        {inv.seller.vatNumber && <p>الرقم الضريبي: <span className="num">{inv.seller.vatNumber}</span></p>}
        {inv.seller.crNumber && <p>السجل: <span className="num">{inv.seller.crNumber}</span></p>}
        {inv.seller.address && <p>{inv.seller.address}</p>}
        {(inv.buyer.name || inv.buyer.phone) && (
          <p className="mt-2 text-stone-600">
            العميل: {inv.buyer.name} {inv.buyer.phone && <span dir="ltr" className="num">{inv.buyer.phone}</span>}
          </p>
        )}
      </section>
      <div className="card overflow-x-auto p-0">
        <table className="table w-full text-sm">
          <thead>
            <tr>
              <th scope="col">البند</th>
              <th scope="col">الكمية</th>
              <th scope="col">سعر الوحدة قبل الضريبة</th>
              <th scope="col">الضريبة</th>
              <th scope="col">الإجمالي شامل الضريبة</th>
            </tr>
          </thead>
          <tbody>
            {inv.lines.map((l, i) => (
              <tr key={i}>
                <td>{l.description}</td>
                <td className="num">{l.quantity}</td>
                <td className="num">{formatSar(l.unitExVatHalalas)}</td>
                <td className="num">{formatSar(l.vatHalalas)}</td>
                <td className="num">{formatSar(l.totalHalalas)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="card grid gap-1 text-sm">
        <div className="flex justify-between"><dt>الإجمالي قبل الضريبة</dt><dd className="num">{formatSar(inv.totalExVatHalalas)}</dd></div>
        <div className="flex justify-between"><dt>ضريبة القيمة المضافة ({inv.vatRatePercent}%)</dt><dd className="num">{formatSar(inv.vatHalalas)}</dd></div>
        <div className="flex justify-between text-base font-bold"><dt>الإجمالي شامل الضريبة</dt><dd className="num">{formatSar(inv.totalHalalas)}</dd></div>
        <div className="flex justify-between text-stone-600"><dt>طريقة الدفع</dt><dd>{inv.paymentMethod === "cod" ? "نقدًا عند الاستلام" : "دفع إلكتروني"}</dd></div>
        {inv.refundedHalalas > 0 && (
          <div className="flex justify-between text-amber-800"><dt>المسترد</dt><dd className="num">{formatSar(inv.refundedHalalas)}</dd></div>
        )}
      </dl>
      <div className="print:hidden"><PrintButton /></div>
    </article>
  );
}
