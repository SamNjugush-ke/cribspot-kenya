'use client';
// W7h (A-65): the console's reservation table columns (BnB home queue, reservations list) — code, stay, dates,
// status as a pill, payment line and an Open link. Presentation only.
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { dateLabel, plural } from '@/lib/format';
import type { Reservation } from '@/lib/reservations';
import type { Column } from './blocks';
import { ReservationPill, paymentLine } from './ReservationPill';
import { ListingCell } from '@/components/host/ListingTabs';

export function adminReservationColumns(href: (r: Reservation) => string): Column<Reservation>[] {
  return [
    {
      key: 'code',
      header: 'Booking',
      cell: (r) => (
        <Link href={href(r)} className="dash-focus rounded font-semibold text-[#004AAD] hover:text-[#003a8a]">
          {r.code}
        </Link>
      ),
    },
    { key: 'stay', header: 'Stay', cell: (r) => <ListingCell cover={r.listing.coverPhotoUrl ?? null} title={r.listing.title} sub={[r.listing.area, r.listing.county].filter(Boolean).join(', ') || undefined} /> },
    {
      key: 'dates',
      header: 'Dates',
      cell: (r) => (
        <span className="whitespace-nowrap">
          {dateLabel(r.checkIn)} – {dateLabel(r.checkOut)}
          <span className="block text-xs text-[#5F6673]">
            {plural(r.nights, 'night')} · {plural(r.guests, 'guest')}
          </span>
        </span>
      ),
    },
    { key: 'status', header: 'Status', cell: (r) => <ReservationPill r={r} /> },
    { key: 'pay', header: 'Payment', cell: (r) => <span className="whitespace-nowrap">{paymentLine(r)}</span> },
    {
      key: 'open',
      header: 'Actions',
      srOnlyHeader: true,
      className: 'text-right',
      cell: (r) => (
        <Button size="sm" variant="outline" asChild>
          <Link href={href(r)} aria-label={`Open booking ${r.code}`}>
            Open
          </Link>
        </Button>
      ),
    },
  ];
}
