import Link from "next/link";
import type { Metadata } from "next";
import { requestOrigin, storeBase, storeForHost } from "@/app/_lib/storefront";
import { cookies } from "next/headers";
import { ConsentLink, StoreAnalytics } from "./_analytics/analytics";
import { CONSENT_COOKIE } from "@/modules/analytics/events";
import { CartButton } from "./cart/cart-button";
import { paymentModeOf } from "@/modules/payments";
import { POLICY_KINDS, POLICY_TITLES } from "@/modules/legal";

export async function generateMetadata({ params }: { params: Promise<{ host: string }> }): Promise<Metadata> {
  const { store } = await storeForHost((await params).host);
  const seo = store.seo ?? {};
  const origin = await requestOrigin();
  return {
    metadataBase: new URL(origin),
    title: { default: seo.title || store.name.ar, template: `%s | ${store.name.ar}` },
    // Until the store writes its own (SEO page), a plain factual default keeps search snippets sensible.
    description:
      seo.description ||
      (store.kind === "charity"
        ? `${store.name.ar}: تبرّع إلكترونيًا بأمان وتصلك رسالة تأكيد بالإيصال.`
        : `تسوّق من ${store.name.ar}: الأسعار شاملة ضريبة القيمة المضافة، والدفع بمدى والبطاقات وApple Pay.`),
    applicationName: store.name.ar,
    openGraph: { siteName: store.name.ar, locale: "ar_SA", type: "website" },
    verification: {
      google: seo.googleVerification || undefined,
      other: seo.bingVerification ? { "msvalidate.01": seo.bingVerification } : undefined,
    },
  };
}

export default async function StoreLayout({ children, params }: { children: React.ReactNode; params: Promise<{ host: string }> }) {
  const { store } = await storeForHost((await params).host);
  const base = await storeBase();
  const paymentMode = store.kind === "commerce" ? await paymentModeOf(store.id) : null;
  const analytics = store.analytics ?? {};
  const measured = Boolean(analytics.ga4Id || analytics.metaPixelId);
  // Rendered on the server so the banner is part of the first paint (no late layout work).
  const c = measured ? (await cookies()).get(CONSENT_COOKIE)?.value : undefined;
  const consent = c === "1" || c === "0" ? c : null;
  return (
    <div data-store-base={base} className="flex min-h-dvh flex-col" style={{ ["--brand" as string]: store.theme.primary, ["--accent" as string]: store.theme.accent }}>
      {paymentMode === "test" && (
        <p role="note" className="bg-amber-100 px-4 py-1.5 text-center text-xs font-semibold text-amber-900">
          متجر في وضع التجربة: الدفع تجريبي ولا تُحصَّل أي مبالغ، والطلبات لا تُشحن.
        </p>
      )}
      <header className="sticky top-0 z-20 border-b border-stone-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-2">
          <Link href={base || "/"} className="flex min-h-11 items-center gap-2 text-lg font-bold" style={{ color: "var(--brand)" }}>
            <span aria-hidden className="grid size-8 place-items-center rounded-lg text-sm text-white" style={{ background: "var(--brand)" }}>
              {store.name.ar.trim().charAt(0)}
            </span>
            {store.name.ar}
          </Link>
          <div className="flex items-center gap-1">
            {store.kind === "charity" && <span className="badge">جمعية</span>}
            {store.kind === "commerce" && <CartButton base={base} />}
            <Link href={`${base}/account`} className="btn-ghost text-sm">
              <svg aria-hidden viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8"><circle cx="12" cy="8" r="4" /><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" strokeLinecap="round" /></svg>
              حسابي
            </Link>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-6 sm:py-8">{children}</main>
      <footer className="border-t border-stone-200 bg-white">
        <div className="mx-auto grid max-w-5xl gap-1 px-4 py-6 text-center text-xs text-stone-600">
          <p className="font-semibold text-stone-700">{store.legal.legalName || store.name.ar}</p>
          <nav aria-label="سياسات المتجر" className="my-1 flex flex-wrap justify-center gap-x-4 gap-y-1">
            {POLICY_KINDS.map((k) => (
              <Link key={k} href={`${base}/policies/${k}`} className="inline-flex min-h-8 items-center underline-offset-4 hover:underline">
                {POLICY_TITLES[k]}
              </Link>
            ))}
          </nav>
          {store.legal.crNumber && (
            <p className="num">
              {store.legal.crKind === "freelance" ? "وثيقة العمل الحر" : "السجل التجاري"}: {store.legal.crNumber}
              {store.vatNumber && <> · الرقم الضريبي: {store.vatNumber}</>}
            </p>
          )}
          {!store.legal.crNumber && store.vatNumber && <p className="num">الرقم الضريبي: {store.vatNumber}</p>}
          {store.legal.address && <p>{store.legal.address}</p>}
          {(store.legal.phone || store.legal.email) && (
            <p className="flex flex-wrap justify-center gap-x-3">
              {store.legal.phone && <a href={`tel:${store.legal.phone.replace(/[\s-]/g, "")}`} dir="ltr" className="num">{store.legal.phone}</a>}
              {store.legal.email && <a href={`mailto:${store.legal.email}`} dir="ltr">{store.legal.email}</a>}
            </p>
          )}
          {store.legal.businessCenterUrl && (
            <p>
              <a href={store.legal.businessCenterUrl} rel="noopener" target="_blank" className="underline underline-offset-4">موثّق في المركز السعودي للأعمال</a>
            </p>
          )}
          <p>الأسعار شاملة ضريبة القيمة المضافة · الدفع بمدى والبطاقات وApple Pay</p>
          {measured && <p><ConsentLink /></p>}
        </div>
      </footer>
      {measured && <StoreAnalytics ga4Id={analytics.ga4Id} metaPixelId={analytics.metaPixelId} initialConsent={consent} />}
    </div>
  );
}
