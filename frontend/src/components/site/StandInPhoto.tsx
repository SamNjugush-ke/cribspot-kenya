// frontend/src/components/site/StandInPhoto.tsx — W7d (A-64): page imagery (hero, collage, destination fallbacks,
// call-to-action bands, article fallbacks) through next/image `getImageProps`, as AVIF with a WebP fallback from
// pre-sized files: public/hub/<id>-<w> (480/800/1200/1400) and public/landing/<id>-<w> (480/800, 1200 where the
// source is that wide). Stand-ins only: never presented as a real listing's photo (docs/design/landing/README.md).
import { getImageProps, type ImageLoader } from "next/image";

/** Widths that exist on disk for each photo. */
const WIDTHS: Record<string, readonly number[]> = {
  "hub/rent": [480, 800, 1200, 1400],
  "hub/stay": [480, 800, 1200, 1400],
  "hub/sale": [480, 800, 1200, 1400],
  "landing/hero-city": [480, 800, 1200],
  "landing/rent-palms": [480, 800, 1200],
  "landing/r-balcony": [480, 800],
  "landing/r-bedroom": [480, 800],
  "landing/r-kitchen": [480, 800],
  "landing/r-street": [480, 800],
  "landing/s-bedroom": [480, 800],
  "landing/s-camp": [480, 800],
  "landing/s-house": [480, 800],
  "landing/s-pier": [480, 800],
};
export type StandIn = keyof typeof WIDTHS;

const loaderFor =
  (ext: "avif" | "webp"): ImageLoader =>
  ({ src, width }) => {
    const ws = WIDTHS[src] ?? [800];
    return `/${src}-${ws.find((w) => w >= width) ?? ws[ws.length - 1]}.${ext}`;
  };

export function StandInPhoto({ id, sizes, priority = false, className }: { id: StandIn; sizes: string; priority?: boolean; className?: string }) {
  const common = { src: id, alt: "", fill: true, sizes, priority } as const;
  const avif = getImageProps({ ...common, loader: loaderFor("avif") }).props;
  const { srcSet: webpSet, ...img } = getImageProps({ ...common, loader: loaderFor("webp") }).props;
  return (
    <picture>
      <source type="image/avif" srcSet={avif.srcSet} sizes={sizes} />
      {/* eslint-disable-next-line @next/next/no-img-element -- next/image props from getImageProps, inside <picture> */}
      <img {...img} srcSet={webpSet} alt="" className={className} />
    </picture>
  );
}
