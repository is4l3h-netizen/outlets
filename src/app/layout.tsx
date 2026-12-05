import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = { title: "منصة المتاجر", description: "متاجر ومنتجات رقمية وتبرعات" };
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0f766e" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ar" dir="rtl">
      <body className="min-h-dvh font-sans">{children}</body>
    </html>
  );
}
