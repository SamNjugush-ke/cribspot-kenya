// frontend/src/components/hub/HubPhoto.tsx — W7c (A-63): a hub panel photo through next/image (`getImageProps`),
// served as AVIF with a WebP fallback from pre-sized files in public/hub/ (made from docs/design/hub/*.jpg:
// <id>-<width>.avif|.webp at HUB_PHOTO_WIDTHS). All three photos are the hub's LCP, so all are `priority`.
import { getImageProps, type ImageLoader } from "next/image";

export const HUB_PHOTO_WIDTHS = [480, 800, 1200, 1400] as const;

const loaderFor =
  (ext: "avif" | "webp"): ImageLoader =>
  ({ src, width }) =>
    `/hub/${src}-${HUB_PHOTO_WIDTHS.find((w) => w >= width) ?? HUB_PHOTO_WIDTHS[HUB_PHOTO_WIDTHS.length - 1]}.${ext}`;

// Phones: full-width bands; tablets: a third; desktops: a third that may grow to 1.5 / 3.5 of the width.
const SIZES = "(max-width: 767px) 100vw, (max-width: 1023px) 34vw, 43vw";

export function HubPhoto({ id, className }: { id: "rent" | "stay" | "sale"; className?: string }) {
  const common = { src: id, alt: "", fill: true, sizes: SIZES, priority: true } as const;
  const avif = getImageProps({ ...common, loader: loaderFor("avif") }).props;
  const { srcSet: webpSet, ...img } = getImageProps({ ...common, loader: loaderFor("webp") }).props;
  return (
    <picture>
      <source type="image/avif" srcSet={avif.srcSet} sizes={SIZES} />
      {/* eslint-disable-next-line @next/next/no-img-element -- next/image props from getImageProps, inside <picture> */}
      <img {...img} srcSet={webpSet} alt="" className={className} />
    </picture>
  );
}
