/** Responsive AVIF/WebP picture from the worker's renditions; fixed aspect ratio avoids layout shift. */
type Img = { renditions: Record<string, string>; alt: { ar: string } } | undefined;

export type PictureProps = { image: Img; alt: string; sizes: string; priority?: boolean; base: string };

/** Usable from server and client components; the caller passes the store base path ("/demo" or ""). */
export function Picture({ image, alt, sizes, priority, base }: PictureProps) {
  const src = (k: string) => `${base}/media/${image!.renditions[k]}`;
  if (!image || !image.renditions["w640.webp"]) {
    return <div className="aspect-square w-full bg-stone-100" aria-hidden />;
  }
  const set = (fmt: string) => [320, 640, 1080].map((w) => `${src(`w${w}.${fmt}`)} ${w}w`).join(", ");
  return (
    <picture>
      <source type="image/avif" srcSet={set("avif")} sizes={sizes} />
      <img
        src={src("w640.webp")}
        srcSet={set("webp")}
        sizes={sizes}
        alt={image.alt.ar || alt}
        width={640}
        height={640}
        className="aspect-square w-full object-cover"
        loading={priority ? "eager" : "lazy"}
        fetchPriority={priority ? "high" : "auto"}
      />
    </picture>
  );
}
