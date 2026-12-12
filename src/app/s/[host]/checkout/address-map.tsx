"use client";

/**
 * Pick the delivery location on a map or from the device's location, then
 * fill the address fields from it. Leaflet loads only when the customer asks
 * for the map, so it costs nothing on first paint.
 */
import { useEffect, useRef, useState } from "react";
import type { GeoAddress } from "@/modules/geo";
import { clientStoreBase } from "../client-base";
import type * as Leaflet from "leaflet";
import "leaflet/dist/leaflet.css";

const RIYADH: [number, number] = [24.7136, 46.6753];
const TILE_URL = process.env.NEXT_PUBLIC_MAP_TILE_URL ?? "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const TILE_ATTRIBUTION = process.env.NEXT_PUBLIC_MAP_ATTRIBUTION ?? '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';

type Props = {
  onResolve: (a: GeoAddress | null, point: { lat: number; lng: number }) => void;
  /** A point found elsewhere (e.g. from the short address): moves the pin without re-reading the address. */
  focus?: { lat: number; lng: number; seq: number };
};

export function AddressMap({ onResolve, focus }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<Leaflet.Map | null>(null);
  const marker = useRef<Leaflet.Marker | null>(null);
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<"idle" | "locating" | "resolving" | "done" | "error" | "denied" | "outside">("idle");
  const [formatted, setFormatted] = useState<string>();
  const pending = useRef<{ lat: number; lng: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  async function resolve(lat: number, lng: number) {
    setStatus("resolving");
    try {
      const res = await fetch(`${clientStoreBase()}/geo/reverse?lat=${lat.toFixed(6)}&lng=${lng.toFixed(6)}`);
      if (res.status === 400) {
        setStatus("outside");
        return;
      }
      const body = (await res.json()) as { address: GeoAddress | null };
      onResolve(body.address, { lat, lng });
      setFormatted(body.address?.formatted);
      setStatus(body.address ? "done" : "error");
    } catch {
      onResolve(null, { lat, lng });
      setStatus("error");
    }
  }

  function place(lat: number, lng: number, zoom?: number) {
    if (!map.current) {
      pending.current = { lat, lng };
      return;
    }
    marker.current!.setLatLng([lat, lng]);
    map.current.setView([lat, lng], zoom ?? map.current.getZoom());
    clearTimeout(timer.current);
    timer.current = setTimeout(() => resolve(lat, lng), 350);
  }

  useEffect(() => {
    if (!open || map.current || !box.current) return;
    let cancelled = false;
    import("leaflet").then((L) => {
      if (cancelled || !box.current) return;
      const start = pending.current ? ([pending.current.lat, pending.current.lng] as [number, number]) : RIYADH;
      const m = L.map(box.current, { zoomControl: true, attributionControl: true }).setView(start, pending.current ? 17 : 11);
      L.tileLayer(TILE_URL, { maxZoom: 19, attribution: TILE_ATTRIBUTION }).addTo(m);
      const icon = L.divIcon({
        className: "",
        html: '<div style="width:28px;height:28px;margin:-28px 0 0 -14px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:var(--brand,#0f766e);border:3px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4)"></div>',
        iconSize: [0, 0],
      });
      const mk = L.marker(start, { draggable: true, icon, keyboard: true, title: "موقع التوصيل" }).addTo(m);
      mk.on("dragend", () => {
        const p = mk.getLatLng();
        place(p.lat, p.lng);
      });
      m.on("click", (e: Leaflet.LeafletMouseEvent) => place(e.latlng.lat, e.latlng.lng));
      map.current = m;
      marker.current = mk;
      if (pending.current) {
        const p = pending.current;
        pending.current = null;
        place(p.lat, p.lng, 17);
      }
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!focus) return;
    if (!map.current) {
      pending.current = { lat: focus.lat, lng: focus.lng };
      return;
    }
    marker.current!.setLatLng([focus.lat, focus.lng]);
    map.current.setView([focus.lat, focus.lng], 17);
  }, [focus]);

  useEffect(
    () => () => {
      map.current?.remove();
    },
    [],
  );

  function useMyLocation() {
    setOpen(true);
    if (!("geolocation" in navigator)) {
      setStatus("error");
      return;
    }
    setStatus("locating");
    navigator.geolocation.getCurrentPosition(
      (pos) => place(pos.coords.latitude, pos.coords.longitude, 17),
      (err) => setStatus(err.code === err.PERMISSION_DENIED ? "denied" : "error"),
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 },
    );
  }

  const messages: Record<typeof status, string | null> = {
    idle: open ? "اضغط على الخريطة أو اسحب الدبوس إلى موقعك." : null,
    locating: "نحدد موقعك…",
    resolving: "نقرأ العنوان من الخريطة…",
    done: "عبّأنا العنوان من الخريطة، راجعه قبل الدفع.",
    error: "تعذر قراءة العنوان من هذا الموقع، أكمل الحقول يدويًا.",
    denied: "لم يُسمح بالوصول للموقع. حدد موقعك على الخريطة بدلًا من ذلك.",
    outside: "الموقع خارج المملكة، اختر موقعًا داخلها.",
  };

  return (
    <div className="grid gap-2">
      <div className="grid grid-cols-2 gap-2">
        <button type="button" className="btn-secondary" onClick={useMyLocation}>
          📍 موقعي الحالي
        </button>
        <button type="button" className="btn-secondary" onClick={() => setOpen(true)} aria-expanded={open}>
          🗺️ حدد على الخريطة
        </button>
      </div>
      {open && <div ref={box} className="h-64 w-full overflow-hidden rounded-xl border border-stone-300" role="application" aria-label="خريطة لتحديد موقع التوصيل" />}
      {messages[status] && (
        <p role="status" aria-live="polite" className={`text-sm ${status === "done" ? "text-teal-800" : status === "idle" || status === "locating" || status === "resolving" ? "text-stone-600" : "text-amber-800"}`}>
          {messages[status]}
          {status === "done" && formatted && <span className="block text-xs text-stone-600">{formatted}</span>}
        </p>
      )}
    </div>
  );
}
