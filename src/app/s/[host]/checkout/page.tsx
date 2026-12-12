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
    <div className="mx-auto w-full max-w-2xl grid gap-5">
      <h1 className="text-xl font-bold">إتمام الشراء</h1>
      <TrackEvent event={{ name: "begin_checkout", currency: store.currency, valueHalalas: q.totalHalalas, items: q.lines.map((l) => ({ id: l.sku ?? l.variantId, name: l.title.ar, priceHalalas: l.unitPriceHalalas, quantity: l.quantity })) }} />
      <section className="card">
        <ul className="grid gap-2">
          {q.lines.map((l) => (
            <li key={l.variantId} className="flex justify-between gap-2">
              <span>
                {l.title.ar} × {l.quantity}
              </span>
              <span>{formatSar(l.lineTotalHalalas)}</span>
            </li>
          ))}
        </ul>
        <dl className="mt-3 grid gap-1 border-t border-stone-200 pt-3 text-sm">
          {q.requiresShipping && (
            <div className="flex justify-between"><dt>التوصيل</dt><dd>{formatSar(q.shippingHalalas)}</dd></div>
          )}
          <div className="flex justify-between text-stone-500"><dt>منها ضريبة القيمة المضافة</dt><dd>{formatSar(q.vatHalalas)}</dd></div>
          <div className="flex justify-between text-lg font-bold"><dt>الإجمالي</dt><dd>{formatSar(q.totalHalalas)}</dd></div>
        </dl>
      </section>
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
  );
}
