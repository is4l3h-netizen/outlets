"use client";

/**
 * Consent banner + GA4 / Meta Pixel loader for one store. Nothing from Google
 * or Meta loads until the visitor presses "موافق". The choice is kept for
 * 180 days in a first-party cookie and can be changed from the footer.
 */
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { CONSENT_COOKIE, ga4Params, metaEvent, type AnalyticsEvent } from "@/modules/analytics/events";

type W = Window & {
  dataLayer?: unknown[];
  gtag?: (...a: unknown[]) => void;
  fbq?: ((...a: unknown[]) => void) & { queue?: unknown[]; loaded?: boolean; version?: string; callMethod?: (...a: unknown[]) => void; push?: unknown };
  _fbq?: unknown;
  __otQ?: AnalyticsEvent[];
  __otSend?: (e: AnalyticsEvent) => void;
};

const OPEN_EVENT = "ot:consent-open";

function readConsent(): "1" | "0" | null {
  const m = document.cookie.match(new RegExp(`(?:^|; )${CONSENT_COOKIE}=([01])`));
  return (m?.[1] as "1" | "0" | undefined) ?? null;
}

function writeConsent(v: "1" | "0") {
  document.cookie = `${CONSENT_COOKIE}=${v}; Path=/; Max-Age=${180 * 86400}; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
}

function addScript(src: string) {
  if (document.querySelector(`script[src="${src}"]`)) return;
  const s = document.createElement("script");
  s.async = true;
  s.src = src;
  document.head.appendChild(s);
}

function loadGa4(id: string) {
  const w = window as W;
  if (w.gtag) return;
  w.dataLayer = w.dataLayer ?? [];
  w.gtag = function gtag() {
    // gtag.js expects the arguments object itself.
    // eslint-disable-next-line prefer-rest-params
    w.dataLayer!.push(arguments);
  };
  w.gtag("consent", "default", { analytics_storage: "granted", ad_storage: "granted", ad_user_data: "granted", ad_personalization: "granted" });
  w.gtag("js", new Date());
  w.gtag("config", id);
  addScript(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`);
}

function loadPixel(id: string) {
  const w = window as W;
  if (w.fbq) return;
  const q: unknown[] = [];
  const fbq = Object.assign((...a: unknown[]) => (fbq.callMethod ? fbq.callMethod(...a) : q.push(a)), { queue: q, loaded: true, version: "2.0", push: undefined as unknown, callMethod: undefined as undefined | ((...a: unknown[]) => void) });
  fbq.push = fbq;
  w.fbq = fbq;
  w._fbq = fbq;
  addScript("https://connect.facebook.net/en_US/fbevents.js");
  fbq("init", id);
  fbq("track", "PageView");
}

export function StoreAnalytics({ ga4Id, metaPixelId }: { ga4Id?: string; metaPixelId?: string }) {
  const [consent, setConsent] = useState<"1" | "0" | null | "unknown">("unknown");
  const pathname = usePathname();
  const lastPath = useRef<string | null>(null);

  useEffect(() => {
    setConsent(readConsent());
    const open = () => setConsent(null);
    window.addEventListener(OPEN_EVENT, open);
    return () => window.removeEventListener(OPEN_EVENT, open);
  }, []);

  useEffect(() => {
    const w = window as W;
    if (consent !== "1") {
      w.__otSend = undefined;
      if (consent === "0") w.__otQ = [];
      return;
    }
    if (ga4Id) loadGa4(ga4Id);
    if (metaPixelId) loadPixel(metaPixelId);
    w.__otSend = (e) => {
      if (ga4Id) w.gtag?.("event", e.name, ga4Params(e));
      if (metaPixelId) {
        const m = metaEvent(e);
        w.fbq?.("track", m.name, m.params, ...(m.options ? [m.options] : []));
      }
    };
    for (const e of w.__otQ?.splice(0) ?? []) w.__otSend(e);
  }, [consent, ga4Id, metaPixelId]);

  // Meta needs a PageView per client-side navigation (GA4 tracks history changes itself).
  useEffect(() => {
    if (consent !== "1" || !metaPixelId) return;
    // The pixel's init already counted the page it loaded on.
    if (lastPath.current !== null && lastPath.current !== pathname) (window as W).fbq?.("track", "PageView");
    lastPath.current = pathname;
  }, [pathname, consent, metaPixelId]);

  if (consent !== null) return null;
  const choose = (v: "1" | "0") => {
    writeConsent(v);
    setConsent(v);
  };
  return (
    <div role="dialog" aria-label="ملفات القياس" className="fixed inset-x-0 bottom-0 z-30 p-3 sm:p-4">
      <div className="card mx-auto grid max-w-2xl gap-3 shadow-lg sm:flex sm:items-center">
        <p className="text-sm text-stone-700 sm:flex-1">
          نستخدم ملفات قياس من Google وMeta لفهم زيارات المتجر وتحسين الإعلانات. لا نشغّلها إلا بموافقتك، ويمكنك تغيير اختيارك من أسفل الصفحة.
        </p>
        <div className="flex gap-2">
          <button type="button" className="btn grow sm:grow-0" onClick={() => choose("1")}>موافق</button>
          <button type="button" className="btn-secondary grow sm:grow-0" onClick={() => choose("0")}>لا، شكرًا</button>
        </div>
      </div>
    </div>
  );
}

/** Footer link that reopens the consent banner. */
export function ConsentLink() {
  return (
    <button type="button" className="underline hover:text-stone-800" onClick={() => window.dispatchEvent(new Event(OPEN_EVENT))}>
      تفضيلات ملفات القياس
    </button>
  );
}

/** Sends one e-commerce event once consent is given. `once` de-duplicates across reloads (purchase). */
export function TrackEvent({ event, once }: { event: AnalyticsEvent; once?: string }) {
  const key = JSON.stringify(event);
  useEffect(() => {
    const e = JSON.parse(key) as AnalyticsEvent;
    if (once) {
      const k = `ot:${once}`;
      try {
        if (localStorage.getItem(k)) return;
        localStorage.setItem(k, "1");
      } catch {
        // storage blocked: send anyway
      }
    }
    const w = window as W;
    if (w.__otSend) w.__otSend(e);
    else (w.__otQ = w.__otQ ?? []).push(e);
  }, [key, once]);
  return null;
}
