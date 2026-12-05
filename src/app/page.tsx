import Link from "next/link";

export default function Home() {
  return (
    <main className="mx-auto max-w-xl p-8 text-center">
      <h1 className="mb-3 text-3xl font-bold">منصة المتاجر</h1>
      <p className="mb-6 text-stone-600">متاجر عينية ورقمية وحملات تبرع، بالعربية أولًا.</p>
      <Link href="/admin" className="btn">الدخول إلى لوحة التحكم</Link>
    </main>
  );
}
