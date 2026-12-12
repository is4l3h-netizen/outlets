import Link from "next/link";

export const metadata = { title: "الصفحة غير موجودة", robots: { index: false } };

export default function NotFound() {
  return (
    <main className="mx-auto grid min-h-dvh max-w-md place-content-center gap-4 p-6 text-center">
      <p className="text-6xl font-bold text-stone-300 num">404</p>
      <h1 className="page-title">الصفحة غير موجودة</h1>
      <p className="text-stone-600">ربما تغيّر الرابط أو لم يعد المتجر متاحًا.</p>
      <Link href="/" className="btn-secondary justify-self-center">الصفحة الرئيسية</Link>
    </main>
  );
}
