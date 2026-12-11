'use client';
// The red "not taking bookings" banner (§17.5) and the suspension notice, shown across the lister / host
// workspace while it applies. Derived by the server from overdue payment confirmations; never a manual flag.
import Link from 'next/link';
import { AlertOctagon } from 'lucide-react';
import { dateTimeLabel } from '@/lib/format';
import { useBnbEnabled, useHostStatus } from '@/lib/hostStays';

export function HostStatusBanner() {
  const bnb = useBnbEnabled();
  const s = useHostStatus(!!bnb);
  if (!s || (s.takingBookings && !s.suspended)) return null;
  return (
    <div role="alert" className="mb-4 rounded-xl border border-red-300 bg-red-50 p-4 text-red-900">
      <p className="flex items-center gap-2 font-semibold">
        <AlertOctagon className="h-5 w-5 shrink-0" aria-hidden />
        {s.suspended ? 'Your hosting is suspended by CribSpot' : 'You are not taking bookings right now'}
      </p>
      {s.suspended ? (
        <p className="mt-1 text-sm">{s.suspendedUntil ? `Until ${dateTimeLabel(s.suspendedUntil)}.` : 'Until CribSpot lifts it.'} Your stays are hidden and new requests are refused. Confirmed bookings stay in place. Contact support if you have questions.</p>
      ) : (
        <>
          <p className="mt-1 text-sm">Guests are waiting for you to confirm their payments. Until you confirm or decline each one, your stays show &quot;Not taking bookings right now&quot; and new requests are refused.</p>
          <ul className="mt-2 space-y-1 text-sm">
            {s.overdue.map((o) => (
              <li key={o.id}>
                <Link href={`/dashboard/lister/reservations/${o.id}`} className="font-semibold underline">
                  {o.code}
                </Link>{' '}
                — was due {dateTimeLabel(o.hostConfirmDueAt)}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
