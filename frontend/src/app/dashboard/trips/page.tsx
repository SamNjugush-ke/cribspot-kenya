'use client';
// frontend/src/app/dashboard/trips/page.tsx — the signed-in user's BnB bookings (W4-B4, spec §7), from
// GET /reservations/mine: requests in progress, upcoming confirmed stays, past stays and cancelled or
// disputed ones. Any account can book a stay, so this page is shared by customers and listers. W7e (A-65): the
// approved list of trip cards (status pill, dates, payment timing).
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { apiGet } from '@/lib/api';
import { ACTIVE, type Reservation } from '@/lib/reservations';
import { todayNairobi } from '@/lib/stays';
import { TripRow } from '@/components/reservations/TripRow';
import { Button } from '@/components/ui/button';
import { EmptyState, PageHeader } from '@/components/dashboard/blocks';

type Group = { key: string; title: string; empty: string; items: Reservation[] };

function groups(all: Reservation[]): Group[] {
  const today = todayNairobi();
  const inProgress = all.filter((r) => ACTIVE.includes(r.status));
  const upcoming = all.filter((r) => r.status === 'CONFIRMED' && r.checkOut > today).sort((a, b) => a.checkIn.localeCompare(b.checkIn));
  const issues = all.filter((r) => r.status === 'DISPUTED' || r.status === 'CANCELLATION_REFUND_PENDING');
  const past = all.filter((r) => ['COMPLETED', 'NO_SHOW'].includes(r.status) || (r.status === 'CONFIRMED' && r.checkOut <= today));
  const closed = all.filter((r) => ['DECLINED', 'EXPIRED', 'CANCELLED_BY_GUEST', 'CANCELLED_BY_HOST', 'CANCELLED_BY_ADMIN', 'REFUNDED'].includes(r.status));
  return [
    { key: 'progress', title: 'Requests in progress', empty: 'No open requests.', items: inProgress },
    { key: 'upcoming', title: 'Upcoming stays', empty: 'No confirmed stays coming up.', items: upcoming },
    { key: 'issues', title: 'Refunds and disputes', empty: '', items: issues },
    { key: 'past', title: 'Past stays', empty: '', items: past },
    { key: 'closed', title: 'Declined, expired and cancelled', empty: '', items: closed },
  ];
}

export default function TripsPage() {
  const [items, setItems] = useState<Reservation[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const load = () => {
    setError(null);
    apiGet<Reservation[]>('/reservations/mine').then((r) => {
      if (r.ok && Array.isArray(r.data)) setItems(r.data);
      else setError(r.status === 404 ? 'BnB Stays is not available right now.' : r.error || 'We could not load your trips.');
    });
  };
  useEffect(load, []);
  const g = useMemo(() => (items ? groups(items) : []), [items]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Trips"
        description="Your BnB requests and stays. Each host chooses when you pay: now with M-PESA through CribSpot (held until your stay), on arrival, or at check-out."
        actions={
          <Button asChild>
            <Link href="/stays">Find a stay</Link>
          </Button>
        }
      />
      {error ? (
        <EmptyState title={error} action={<Button variant="outline" onClick={load}>Try again</Button>} />
      ) : !items ? (
        <div className="space-y-3" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-28 animate-pulse rounded-xl bg-secondary" />
          ))}
        </div>
      ) : !items.length ? (
        <EmptyState title="No trips yet" text="When you request a stay, it appears here with every step and deadline." />
      ) : (
        g.map((grp) =>
          grp.items.length || grp.empty ? (
            <section key={grp.key} aria-labelledby={`g-${grp.key}`}>
              <h2 id={`g-${grp.key}`} className="mb-2 text-base font-bold text-[#00214F]">
                {grp.title} {grp.items.length ? <span className="text-muted-foreground">({grp.items.length})</span> : null}
              </h2>
              {grp.items.length ? (
                <>
                  <ul className="space-y-3">
                    {(expanded[grp.key] || grp.key === 'progress' || grp.key === 'upcoming' ? grp.items : grp.items.slice(0, 5)).map((r) => (
                      <TripRow key={r.id} r={r} href={`/dashboard/trips/${r.id}`} />
                    ))}
                  </ul>
                  {grp.items.length > 5 && !expanded[grp.key] && grp.key !== 'progress' && grp.key !== 'upcoming' ? (
                    <Button variant="outline" size="sm" className="mt-3" onClick={() => setExpanded((e) => ({ ...e, [grp.key]: true }))}>
                      Show all {grp.items.length}
                    </Button>
                  ) : null}
                </>
              ) : (
                <p className="text-sm text-muted-foreground">{grp.empty}</p>
              )}
            </section>
          ) : null
        )
      )}
    </div>
  );
}
