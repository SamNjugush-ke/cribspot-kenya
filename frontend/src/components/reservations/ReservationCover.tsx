'use client';
// W7f (A-66): a booking's cover photo (the stay's first photo, from the API), or the stay stand-in when it has none.
// Decorative: the title next to it names the stay.
import { resolveUploadUrl } from '@/lib/apiOrigin';
import { StandInPhoto } from '@/components/site/StandInPhoto';
import { cn } from '@/lib/utils';

export function ReservationCover({ url, className, sizes = '160px' }: { url?: string | null; className?: string; sizes?: string }) {
  return (
    <div className={cn('relative overflow-hidden rounded-xl bg-[#EAF3FE]', className)} aria-hidden>
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element -- listing photos from the API origin, as on the search cards
        <img src={resolveUploadUrl(url)} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
      ) : (
        <StandInPhoto id="hub/stay" sizes={sizes} className="object-cover" />
      )}
    </div>
  );
}
