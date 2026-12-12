import { randomUUID } from "node:crypto";
import Link from "next/link";
import { storeForHost, storePath } from "@/app/_lib/storefront";
import { quote, type Cart } from "@/modules/checkout";
import { AppError } from "@/lib/errors";
import { formatSar } from "@/lib/money";
import { cookies } from "next/headers";
import { placeOrder, sendCheckoutCode, verifyCheckoutCode } from "./actions";
import { customerFromSession, SESSION_COOKIE } from "@/modules/otp";
import { CheckoutForm } from "./form";
import { TrackEvent } from "../_analytics/analytics";
import { shortAddressLookupEnabled } from "@/modules/geo";

export const metadata = { title: "إتمام الشراء", robots: { index: false } };

type Props = { params: Promise<{ host: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

function parseCart(sp: Record<string, string | string[] | undefined>): Cart {
  const vs = ([] as string[]).concat(sp.v ?? []);
  const qs = ([] as string[]).concat(sp.q ?? []);
  return vs.map((variantId, i) => ({ variantId, quantity: Math.max(1, Math.min(20, Number(qs[i] ?? 1) || 1)) }));
}

export default async function CheckoutPage({ params, searchParams }: Props) {
  const { host } = await params;
  const { store } = await storeForHost(host);
  const cart = parseCart(await searchParams);
  let q;
  try {
    q = await quote(store.id, cart);
  } catch (e) {
    return (
      <div className="mx-auto w-full max-w-2xl card text-center">
        <p className="mb-4">{e instanceof AppError ? e.userMessage : "السلة فارغة"}</p>
        <Link href={await storePath("/")} className="btn-secondary">العودة للمتجر</Link>
      </div>
    );
  }
  const unavailable = q.lines.find((l) => l.available < l.quantity);
  const me = q.cod.available ? await customerFromSession(store.id, (await cookies()).get(SESSION_COOKIE)?.value) : null;
  return (
    <div className="mx-auto grid w-full max-w-5xl gap-5">
      <div className="flex items-center justify-between gap-3">
        <h1 className="page-title">إتمام الشراء</h1>
        <span className="flex items-center gap-1.5 text-sm text-stone-500">
          <svg aria-hidden viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="5" y="10" width="14" height="10" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></svg>
          دفع آمن
        </span>
      </div>
      <TrackEvent event={{ name: "begin_checkout", currency: store.currency, valueHalalas: q.totalHalalas, items: q.lines.map((l) => ({ id: l.sku ?? l.variantId, name: l.title.ar, priceHalalas: l.unitPriceHalalas, quantity: l.quantity })) }} />
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <aside className="bento lg:sticky lg:top-20 lg:order-last" aria-label="ملخص الطلب">
          <details open className="group">
            <summary className="flex min-h-14 cursor-pointer items-center justify-between gap-3 px-5 lg:cursor-default">
              <span className="font-semibold">ملخص الطلب <span className="text-sm font-normal text-stone-500">({q.lines.reduce((a, l) => a + l.quantity, 0)})</span></span>
              <span aria-hidden className="text-stone-400 transition group-open:rotate-180 lg:hidden">⌄</span>
            </summary>
            <div className="grid gap-3 px-5 pb-5">
              <ul className="grid gap-3">
                {q.lines.map((l) => (
                  <li key={l.variantId} className="flex items-start justify-between gap-3 text-sm">
                    <span className="flex min-w-0 items-start gap-2">
                      <span className="num grid size-6 shrink-0 place-items-center rounded-lg bg-stone-100 text-xs font-semibold" aria-label={`الكمية ${l.quantity}`}>{l.quantity}</span>
                      <span className="leading-6">{l.title.ar}</span>
                    </span>
                    <span className="num shrink-0 font-medium">{formatSar(l.lineTotalHalalas)}</span>
                  </li>
                ))}
              </ul>
              <dl className="grid gap-1.5 border-t border-stone-100 pt-3 text-sm">
                {q.requiresShipping && (
                  <div className="flex justify-between"><dt className="text-stone-600">التوصيل</dt><dd className="num">{formatSar(q.shippingHalalas)}</dd></div>
                )}
                <div className="flex justify-between text-stone-500"><dt>منها ضريبة القيمة المضافة</dt><dd className="num">{formatSar(q.vatHalalas)}</dd></div>
                <div className="flex justify-between border-t border-stone-100 pt-2 text-lg font-bold"><dt>الإجمالي</dt><dd className="price">{formatSar(q.totalHalalas)}</dd></div>
              </dl>
            </div>
          </details>
        </aside>
        <div className="grid gap-5">
      {unavailable ? (
        <p className="alert-warn">نفدت الكمية المطلوبة من «{unavailable.title.ar}».</p>
      ) : (
        <CheckoutForm
          action={placeOrder.bind(null, host, cart)}
          idempotencyKey={randomUUID()}
          requiresShipping={q.requiresShipping}
          hasDigital={q.hasDigital}
          shortLookup={await shortAddressLookupEnabled(store.id)}
          cod={
            q.cod.available
              ? {
                  feeLabel: q.cod.feeHalalas > 0 ? `رسوم ${formatSar(q.cod.feeHalalas)}` : "بدون رسوم إضافية",
                  payLabel: `أكّد الطلب والدفع عند الاستلام ${formatSar(q.cod.totalHalalas)}`,
                }
              : null
          }
          verifiedPhone={me?.phone ?? undefined}
          sendCode={sendCheckoutCode.bind(null, host)}
          verifyCode={verifyCheckoutCode.bind(null, host)}
          payLabel={q.hasDigital && !q.requiresShipping ? `ادفع واستلم الآن ${formatSar(q.totalHalalas)}` : `ادفع ${formatSar(q.totalHalalas)}`}
        />
      )}
          <p className="text-center text-xs text-stone-600">
            بإتمام الطلب فأنت توافق على{" "}
            <Link href={await storePath("/policies/terms")} className="underline underline-offset-4">الشروط والأحكام</Link> و
            <Link href={await storePath("/policies/returns")} className="underline underline-offset-4">سياسة الاسترجاع</Link>.
          </p>
        </div>
      </div>
    </div>
  );
}
