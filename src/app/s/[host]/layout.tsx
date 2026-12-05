import Link from "next/link";
import type { Metadata } from "next";
import { requestOrigin, storeForHost } from "@/app/_lib/storefront";

export async function generateMetadata({ params }: { params: Promise<{ host: string }> }): Promise<Metadata> {
  const { store } = await storeForHost((await params).host);
  const seo = store.seo ?? {};
  const origin = await requestOrigin();
  return {
    metadataBase: new URL(origin),
    title: { default: seo.title || store.name.ar, template: `%s | ${store.name.ar}` },
    description: seo.description || undefined,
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
  return (
    <div style={{ ["--brand" as string]: store.theme.primary, ["--accent" as string]: store.theme.accent }}>
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-3">
          <Link href="/" className="text-lg font-bold" style={{ color: "var(--brand)" }}>
            {store.name.ar}
          </Link>
          <div className="flex items-center gap-3">
            {store.kind === "charity" && <span className="badge">جمعية</span>}
            <Link href="/account" className="text-sm text-stone-700 underline-offset-4 hover:underline">
              حسابي
            </Link>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-6">{children}</main>
      <footer className="mx-auto max-w-3xl px-4 py-8 text-center text-xs text-stone-500">
        {store.vatNumber && <p>الرقم الضريبي: {store.vatNumber}</p>}
        <p>الأسعار شاملة ضريبة القيمة المضافة</p>
      </footer>
    </div>
  );
}
