'use client';
// BnB summary on the lister / host overview (W4-B5, §16.9): stays by status and the reservations that need an
// answer, with links into the BnB area. Hidden while BnB Stays is switched off.
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { BedDouble } from 'lucide-react';
import { apiGet } from '@/lib/api';
import { useBnbEnabled, type HostStay } from '@/lib/hostStays';
import type { Reservation } from '@/lib/reservations';
import { todayNairobi } from '@/lib/stays';
import { Button } from '@/components/ui/button';

export function HostBnbSummary() {
  const bnb = useBnbEnabled();
  const [stays, setStays] = useState<HostStay[] | null>(null);
  const [res, setRes] = useState<Reservation[] | null>(null);
  useEffect(() => {
    if (!bnb) return;
    apiGet<HostStay[]>('/host/stays').then((r) => setStays(r.ok && Array.isArray(r.data) ? r.data : []));
    apiGet<Reservation[]>('/host/reservations').then((r) => setRes(r.ok && Array.isArray(r.data) ? r.data : []));
  }, [bnb]);
  if (!bnb) return null;
  const today = todayNairobi();
  const needs = (res ?? []).filter((r) => r.status === 'REQUESTED' || r.status === 'PAYMENT_SUBMITTED' || (r.status === 'CANCELLATION_REFUND_PENDING' && !r.cancellation?.reversalReference)).length;
  const upcoming = (res ?? []).filter((r) => r.status === 'CONFIRMED' && r.checkOut > today).length;
  const tiles = [
    ['Published stays', (stays ?? []).filter((s) => s.status === 'PUBLISHED').length, '/dashboard/lister/stays'],
    ['Drafts', (stays ?? []).filter((s) => s.status === 'DRAFT' || s.status === 'UNPUBLISHED').length, '/dashboard/lister/stays'],
    ['Need your answer', needs, '/dashboard/lister/reservations'],
    ['Upcoming stays', upcoming, '/dashboard/lister/reservations'],
  ] as const;
  return (
    <section className="rounded-[18px] border border-[#E8EBF0] bg-white p-5" aria-labelledby="bnb-sum">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="bnb-sum" className="flex items-center gap-2 text-lg font-semibold">
          <BedDouble className="h-5 w-5 text-brand-blue" aria-hidden /> BnB Stays
        </h2>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" asChild>
            <Link href="/dashboard/lister/reservations">Reservations</Link>
          </Button>
          <Button size="sm" asChild>
            <Link href="/dashboard/lister/stays/new">Add a stay</Link>
          </Button>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {tiles.map(([label, n, href]) => (
          <Link key={label} href={href} className={`rounded-xl border p-3 hover:border-brand-blue ${label === 'Need your answer' && n > 0 ? 'border-amber-300 bg-amber-50' : ''}`}>
            <p className="text-sm text-muted-foreground">{label}</p>
            <p className="text-2xl font-semibold">{stays && res ? n : '…'}</p>
          </Link>
        ))}
      </div>
    </section>
  );
}
