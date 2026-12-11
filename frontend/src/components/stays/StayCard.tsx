'use client';
// frontend/src/components/stays/StayCard.tsx — BnB stay card (W4-B3, spec §6.4): photo, stay type, place,
// capacity, and the server's total for the chosen dates (or one night). Hosts with an overdue payment
// confirmation stay visible but are marked "Not taking bookings right now" (§17.5).

import Image from 'next/image';
import Link from 'next/link';
import { BedDouble, CalendarX, MapPin, Star, Users } from 'lucide-react';
import { kes, perNight } from '@/lib/format';
import { STAY_TYPE_LABEL, stayHref, type StayCardItem } from '@/lib/stays';
import { StayHeart } from '@/components/stays/StayHeart';

/** `priceOnly` (homepage, S-1): just the nightly price, e.g. "KES 8,000 /night"; the breakdown stays on the stay page. */
export function StayCard({ item, dates, priority = false, priceOnly = false }: { item: StayCardItem; dates?: { checkIn?: string; checkOut?: string; guests?: string }; priority?: boolean; priceOnly?: boolean }) {
  const photo = [...(item.photos ?? [])].sort((a, b) => a.position - b.position)[0];
  const place = [item.area, item.county].filter(Boolean).join(', ');
  const price = item.price;
  return (
    <article className="group relative flex flex-col overflow-hidden rounded-xl border bg-white shadow-card transition-shadow hover:shadow-md">
      <div className="relative aspect-[4/3] bg-secondary">
        {photo ? (
          <Image src={photo.url} alt={photo.alt || item.title} fill unoptimized priority={priority} sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 25vw" className="object-cover" />
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-muted-foreground">No photo yet</div>
        )}
        <span className="absolute left-2 top-2 rounded-full bg-white/95 px-2 py-1 text-xs font-semibold text-foreground shadow-sm">{STAY_TYPE_LABEL[item.stayType]}</span>
        <StayHeart stayId={item.id} title={item.title} back={stayHref(item, dates)} className="absolute right-2 top-2" />
        {item.featured ? (
          <span className="absolute left-2 top-10 inline-flex items-center gap-1 rounded-full bg-white/95 px-2 py-1 text-xs font-semibold text-brand-blue shadow-sm">
            <Star className="h-3.5 w-3.5 fill-current" aria-hidden /> Featured
          </span>
        ) : null}
      </div>
      <div className="flex flex-1 flex-col gap-1.5 p-3">
        <h3 className="line-clamp-1 text-base font-semibold">
          <Link href={stayHref(item, dates)} className="after:absolute after:inset-0 after:content-['']">
            {item.title}
          </Link>
        </h3>
        {place ? (
          <p className="flex items-center gap-1 text-sm text-muted-foreground">
            <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <span className="line-clamp-1">{place}</span>
          </p>
        ) : null}
        <p className="flex flex-wrap gap-x-3 text-sm text-foreground/80">
          <span className="inline-flex items-center gap-1">
            <Users className="h-3.5 w-3.5" aria-hidden /> Up to {item.maxGuests} guest{item.maxGuests === 1 ? '' : 's'}
          </span>
          <span className="inline-flex items-center gap-1">
            <BedDouble className="h-3.5 w-3.5" aria-hidden /> {item.beds} bed{item.beds === 1 ? '' : 's'}
          </span>
        </p>
        {!item.takingBookings ? (
          <p className="inline-flex items-center gap-1.5 self-start rounded-md bg-amber-50 px-2 py-1 text-xs font-medium text-amber-900">
            <CalendarX className="h-3.5 w-3.5" aria-hidden /> Not taking bookings right now
          </p>
        ) : null}
        <div className="mt-auto pt-1">
          {priceOnly ? (
            <p className="text-base font-semibold">
              {kes(item.nightlyPriceKes)} <span className="text-sm font-normal text-muted-foreground">/night</span>
            </p>
          ) : (
          <>
          {price ? (
            <p className="text-base font-semibold">
              {kes(price.totalKes)} <span className="text-sm font-normal text-muted-foreground">{price.forDates ? `total for ${price.nights} night${price.nights === 1 ? '' : 's'}` : 'for 1 night'}</span>
            </p>
          ) : null}
          <p className="text-xs text-muted-foreground">{perNight(item.nightlyPriceKes)}{item.charges?.length ? ' · fees and discounts included in the total' : ''}</p>
          </>
          )}
        </div>
      </div>
    </article>
  );
}

export function StayCardSkeleton() {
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
