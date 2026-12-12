"use client";

import { useEffect } from "react";

/** Shown when a page fails on the platform host (dashboard, invitations). */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => console.error(error), [error]);
  return (
    <main className="mx-auto grid min-h-[60dvh] max-w-md place-content-center gap-4 p-6 text-center">
      <h1 className="page-title">حدث خطأ غير متوقع</h1>
      <p className="text-stone-600">لم يُحفظ شيء لم يكتمل. حاول مرة أخرى، وإذا تكرر الخطأ أرسل لنا هذا الرمز:</p>
      {error.digest && <p className="num text-sm text-stone-500" dir="ltr">{error.digest}</p>}
      <button type="button" onClick={reset} className="btn justify-self-center">حاول مرة أخرى</button>
    </main>
  );
}
