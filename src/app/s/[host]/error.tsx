"use client";

import { useEffect } from "react";

/** A store page failed: keep the store's header and footer around this. */
export default function StoreError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => console.error(error), [error]);
  return (
    <div className="mx-auto grid max-w-md gap-4 py-10 text-center">
      <h1 className="page-title">تعذّر عرض هذه الصفحة</h1>
      <p className="text-stone-600">حاول مرة أخرى بعد لحظات. لن تُدفع أي مبالغ مرتين.</p>
      {error.digest && <p className="num text-xs text-stone-500" dir="ltr">{error.digest}</p>}
      <button type="button" onClick={reset} className="btn justify-self-center">حاول مرة أخرى</button>
    </div>
  );
}
