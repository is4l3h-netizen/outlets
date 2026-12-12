"use client";

/** Last resort when the root layout itself fails; keeps its own html/body. */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="ar" dir="rtl">
      <body style={{ fontFamily: "system-ui, sans-serif", display: "grid", placeContent: "center", minHeight: "100dvh", textAlign: "center", gap: 12, padding: 24 }}>
        <h1 style={{ fontSize: 22, margin: 0 }}>حدث خطأ غير متوقع</h1>
        <p style={{ color: "#57534e", margin: 0 }}>حاول مرة أخرى بعد قليل.</p>
        {error.digest && <p dir="ltr" style={{ color: "#78716c", fontSize: 13, margin: 0 }}>{error.digest}</p>}
        <button type="button" onClick={reset} style={{ padding: "10px 20px", borderRadius: 10, border: 0, background: "#0f766e", color: "#fff", fontSize: 16, cursor: "pointer" }}>
          حاول مرة أخرى
        </button>
      </body>
    </html>
  );
}
