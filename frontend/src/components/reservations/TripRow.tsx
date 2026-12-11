'use client';
// One reservation in a list (guest trips and the host's reservation queue): listing, dates, status, total and
// the server's deadline for the current step.
import Link from 'next/link';
import { CalendarDays, MapPin } from 'lucide-react';
import { dateLabel, plural } from '@/lib/format';
import type { Reservation } from '@/lib/reservations';
import { Deadline } from '@/components/reservations/ReservationBits';
import { ReservationPill, paymentLine } from '@/components/dashboard/ReservationPill';
import { ReservationCover } from '@/components/reservations/ReservationCover';

export function TripRow({ r, href, host = false }: { r: Reservation; href: string; host?: boolean }) {
  return (
    <li className="flex gap-4 rounded-[18px] border border-[#E8EBF0] bg-white p-4">
      <ReservationCover url={r.listing.coverPhotoUrl} className="hidden h-24 w-32 shrink-0 sm:block" />
      <div className="min-w-0 flex-1">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <Link href={href} className="dash-focus rounded font-bold hover:text-[#004AAD]">
            {r.listing.title}
          </Link>
          <p className="mt-0.5 flex flex-wrap gap-x-3 text-sm text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <CalendarDays className="h-4 w-4" aria-hidden /> {dateLabel(r.checkIn)} – {dateLabel(r.checkOut)} · {plural(r.nights, 'night')}
            </span>
            {r.listing.area || r.listing.county ? (
              <span className="inline-flex items-center gap-1">
                <MapPin className="h-4 w-4" aria-hidden /> {[r.listing.area, r.listing.county].filter(Boolean).join(', ')}
              </span>
            ) : null}
          </p>
        </div>
        <div className="text-right">
          <ReservationPill r={r} />
          <p className="mt-1 text-sm font-bold text-[#004AAD]">{paymentLine(r)}</p>
        </div>
      </div>
      <div className="mt-2 space-y-1">
        <Deadline label={host ? "Answer by" : "Host answers by"} at={r.deadlines.hostResponseBy} />
        <Deadline label={host ? "Guest pays by" : "Pay and enter the reference by"} at={r.deadlines.paymentBy} />
        <Deadline label={host ? "Confirm the payment by" : "Host confirms by"} at={r.deadlines.hostConfirmationBy} />
      </div>
      <p className="mt-2 text-xs text-muted-foreground">Booking code {r.code}</p>
      </div>
    </li>
  );
}
