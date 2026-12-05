import Link from "next/link";
import { storeForHost } from "@/app/_lib/storefront";

export default async function StoreLayout({ children, params }: { children: React.ReactNode; params: Promise<{ host: string }> }) {
  const { store } = await storeForHost((await params).host);
  return (
    <div style={{ ["--brand" as string]: store.theme.primary, ["--accent" as string]: store.theme.accent }}>
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-3">
          <Link href="/" className="text-lg font-bold" style={{ color: "var(--brand)" }}>
            {store.name.ar}
          </Link>
          {store.kind === "charity" && <span className="badge">جمعية</span>}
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
