'use client';
// frontend/src/components/rentals/RentalCard.tsx — rental listing card (W4-B3, §6.2): photo first, then place,
// unit type and size, "KES 25,000/month", featured badge, saved state, and a clear link to the details.

import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { BedDouble, Bath, Heart, MapPin, Star } from 'lucide-react';
import { cn } from '@/lib/utils';
import { bedroomsText, perMonth, placeLine } from '@/lib/format';
import { useFavorites } from '@/lib/favorites';
import { loginTo } from '@/lib/routes';

export type RentalCardItem = {
  id: string;
  title: string;
  location?: string | null;
  area?: string | null;
  county?: string | null;
  featured?: boolean;
  images?: { url: string }[];
  units?: { type?: string | null; bedrooms?: number | null; bathrooms?: number | null; rent?: number | null }[];
};

export const rentalHref = (id: string) => `/rentals/${id}`;

export function RentalCard({ item, priority = false }: { item: RentalCardItem; priority?: boolean }) {
  const router = useRouter();
  const { ids, toggle } = useFavorites();
  const saved = ids.has(item.id);
  const units = (item.units ?? []).filter((u) => Number(u.rent) > 0);
  const rents = units.map((u) => Number(u.rent));
  const minRent = rents.length ? Math.min(...rents) : null;
  const cheapest = units.find((u) => Number(u.rent) === minRent) ?? item.units?.[0];
  const place = placeLine([item.area || item.location, item.county]);
  const photo = item.images?.[0]?.url;

  const onSave = async () => {
    const ok = await toggle(item.id);
    if (!ok) router.push(loginTo(rentalHref(item.id)));
  };

  return (
    <article className="group relative flex flex-col overflow-hidden rounded-xl border bg-white shadow-card transition-shadow hover:shadow-md">
      <div className="relative aspect-[4/3] bg-secondary">
        {photo ? (
          <Image src={photo} alt={item.title} fill unoptimized priority={priority} sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw" className="object-cover" />
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-muted-foreground">No photo yet</div>
        )}
        {item.featured ? (
          <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-full bg-white/95 px-2 py-1 text-xs font-semibold text-brand-blue shadow-sm">
            <Star className="h-3.5 w-3.5 fill-current" aria-hidden /> Featured
          </span>
        ) : null}
        <button
          type="button"
          onClick={onSave}
          aria-pressed={saved}
          aria-label={saved ? `Remove ${item.title} from saved` : `Save ${item.title}`}
          className="absolute right-2 top-2 z-10 inline-flex h-9 w-9 items-center justify-center rounded-full bg-white/95 shadow-sm hover:bg-white"
        >
          <Heart className={cn('h-4 w-4', saved ? 'fill-brand-red text-brand-red' : 'text-foreground')} aria-hidden />
        </button>
      </div>
      <div className="flex flex-1 flex-col gap-1.5 p-3">
        <h3 className="line-clamp-1 text-base font-semibold">
          <Link href={rentalHref(item.id)} className="after:absolute after:inset-0 after:content-[''] focus-visible:outline-none">
            {item.title}
          </Link>
        </h3>
        {place ? (
          <p className="flex items-center gap-1 text-sm text-muted-foreground">
            <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <span className="line-clamp-1">{place}</span>
          </p>
        ) : null}
        {cheapest ? (
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-foreground/80">
            {cheapest.type ? <span>{cheapest.type}</span> : null}
            {bedroomsText(cheapest.type, cheapest.bedrooms, true) ? (
              <span className="inline-flex items-center gap-1">
                <BedDouble className="h-3.5 w-3.5" aria-hidden /> {bedroomsText(cheapest.type, cheapest.bedrooms, true)}
              </span>
            ) : null}
            {cheapest.bathrooms != null ? (
              <span className="inline-flex items-center gap-1">
                <Bath className="h-3.5 w-3.5" aria-hidden /> {cheapest.bathrooms} bath
              </span>
            ) : null}
          </p>
        ) : null}
        <p className="mt-auto pt-1 text-base font-semibold text-foreground">
          {minRent != null ? (
            <>
              {rents.length > 1 && new Set(rents).size > 1 ? <span className="text-sm font-normal text-muted-foreground">From </span> : null}
              {perMonth(minRent)}
            </>
          ) : (
            <span className="text-sm font-normal text-muted-foreground">Rent on request</span>
          )}
        </p>
      </div>
    </article>
  );
}

export function RentalCardSkeleton() {
  return (
    <div className="overflow-hidden rounded-xl border bg-white" aria-hidden>
      <div className="aspect-[4/3] animate-pulse bg-secondary" />
      <div className="space-y-2 p-3">
        <div className="h-4 w-3/4 animate-pulse rounded bg-secondary" />
        <div className="h-3 w-1/2 animate-pulse rounded bg-secondary" />
        <div className="h-4 w-1/3 animate-pulse rounded bg-secondary" />
      </div>
    </div>
  );
}
