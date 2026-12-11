'use client';
// frontend/src/components/host/EarningsCard.tsx — W6 (A-55, OD-6): the host's earnings from bookings paid through
// CribSpot, shown apart from what the host pays CribSpot for packages. Hidden when there is nothing to show.
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { apiGet } from '@/lib/api';
import { kes } from '@/lib/format';

type Tiles = { pendingKes: number; availableKes: number; inWithdrawalKes: number; paidOutKes: number; feesKes: number; debtKes: number };

export function EarningsCard() {
  const [t, setT] = useState<Tiles | null>(null);
  useEffect(() => {
    apiGet<{ tiles: Tiles }>('/wallet').then((r) => r.ok && r.data && setT(r.data.tiles));
  }, []);
  if (!t || (!t.pendingKes && !t.availableKes && !t.inWithdrawalKes && !t.paidOutKes && !t.debtKes)) return null;
  return (
    <section className="rounded-[18px] border border-[#E8EBF0] bg-white p-4" aria-labelledby="earn" data-testid="earnings-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="earn" className="text-base font-semibold">
          Earnings from bookings
        </h2>
        <Link href="/dashboard/lister/earnings" className="text-sm font-medium text-brand-blue hover:underline">
          Earnings and withdrawals
        </Link>
      </div>
      <p className="text-xs text-muted-foreground">Paid by guests through CribSpot and held until each stay starts. Separate from your package payments.</p>
      <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <div>
          <dt className="text-muted-foreground">Pending</dt>
          <dd className="font-semibold">{kes(t.pendingKes)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Available</dt>
          <dd className="font-semibold text-brand-blue">{kes(t.availableKes)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">In withdrawal</dt>
          <dd className="font-semibold">{kes(t.inWithdrawalKes)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Paid out</dt>
          <dd className="font-semibold">{kes(t.paidOutKes)}</dd>
        </div>
      </dl>
    </section>
  );
}
