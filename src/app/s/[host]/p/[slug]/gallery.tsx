"use client";
import { useRef, useState } from "react";
import { Picture, type PictureProps } from "../../picture";

type Img = NonNullable<PictureProps["image"]>;

/**
 * Product photos: swipe between them on phones (scroll snap, no library), thumbnails below.
 * With one photo it is just the photo; with none, a quiet brand-tinted tile.
 */
export function Gallery({ images, alt, base, initial }: { images: Img[]; alt: string; base: string; initial: string }) {
  const track = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const usable = images.filter((i) => i.renditions["w640.webp"]);

  if (usable.length === 0) {
    return (
      <div aria-hidden className="bento grid aspect-square place-items-center self-start overflow-hidden" style={{ background: "color-mix(in srgb, var(--brand) 7%, white)" }}>
        <span className="text-7xl font-bold opacity-25" style={{ color: "var(--brand)" }}>{initial}</span>
      </div>
    );
  }

  const go = (i: number) => {
    const slide = track.current?.children[i] as HTMLElement | undefined;
    slide?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
  };

  return (
    <div className="grid content-start gap-3 self-start">
      <div className="bento relative overflow-hidden p-0">
        <div
          ref={track}
          className="flex snap-x snap-mandatory overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          onScroll={(e) => {
            const el = e.currentTarget;
            const i = Math.round(Math.abs(el.scrollLeft) / el.clientWidth);
            if (i !== index) setIndex(Math.min(usable.length - 1, i));
          }}
          aria-roledescription="معرض صور"
        >
          {usable.map((img, i) => (
            <div key={i} className="w-full shrink-0 snap-center" aria-label={`صورة ${i + 1} من ${usable.length}`} role="group">
              <Picture image={img} alt={img.alt.ar || alt} base={base} sizes="(max-width: 768px) 100vw, 50vw" priority={i === 0} />
            </div>
          ))}
        </div>
        {usable.length > 1 && (
          <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center gap-1.5" aria-hidden>
            {usable.map((_, i) => (
              <span key={i} className={`h-1.5 rounded-full transition-all ${i === index ? "w-5 bg-stone-900/70" : "w-1.5 bg-stone-900/25"}`} />
            ))}
          </div>
        )}
      </div>
      {usable.length > 1 && (
        <div className="flex gap-2 overflow-x-auto [scrollbar-width:none]">
          {usable.map((img, i) => (
            <button
              key={i}
              type="button"
              onClick={() => go(i)}
              aria-label={`عرض الصورة ${i + 1}`}
              aria-current={i === index}
              className={`w-16 shrink-0 overflow-hidden rounded-xl border-2 transition sm:w-20 ${i === index ? "border-[var(--brand)]" : "border-transparent opacity-70 hover:opacity-100"}`}
            >
              <Picture image={img} alt="" base={base} sizes="80px" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
