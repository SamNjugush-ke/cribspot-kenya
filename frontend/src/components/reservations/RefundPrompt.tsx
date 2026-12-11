'use client';
// frontend/src/components/reservations/RefundPrompt.tsx — CF-1 (A-53): on the customer overview, every booking
// whose refund was sent (reference recorded) asks "Did you receive it?". "Yes" confirms here (→ Refunded);
// "No" opens the trip page's missing-refund dialog, which opens a dispute.
import Link from 'next/link';
import { useState } from 'react';
import { Banknote } from 'lucide-react';
import { apiPost } from '@/lib/api';
import { kes } from '@/lib/format';
import { notify } from '@/lib/feedback';
import { guestCan, type Reservation } from '@/lib/reservations';
import { Button } from '@/components/ui/button';

export function RefundPrompts({ trips, onDone }: { trips: Reservation[]; onDone: () => void }) {
  const due = trips.filter((t) => guestCan(t).confirmRefund);
  if (!due.length) return null;
  return (
    <section className="min-w-0 rounded-xl border border-brand-blue bg-white p-4 md:p-5" aria-labelledby="refunds-h">
      <h2 id="refunds-h" className="mb-3 flex items-center gap-2 text-lg font-semibold">
        <Banknote className="h-5 w-5 text-brand-blue" aria-hidden /> Did you receive your refund?
      </h2>
      <ul className="space-y-3">
        {due.map((r) => (
          <RefundRow key={r.id} r={r} onDone={onDone} />
        ))}
      </ul>
    </section>
  );
}

function RefundRow({ r, onDone }: { r: Reservation; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const yes = async () => {
    setBusy(true);
    const res = await apiPost(`/reservations/${r.id}/refund-confirmation`, { received: true });
    setBusy(false);
    if (res.ok) {
      notify('Thank you. The refund is recorded as received.');
      onDone();
    } else notify(res.error || 'Not saved.', 'error');
  };
  return (
    <li className="rounded-lg border p-3">
      <p className="min-w-0 truncate font-medium">
        <Link href={`/dashboard/trips/${r.id}`} className="hover:underline">
          {r.listing.title}
        </Link>{' '}
        <span className="text-sm font-normal text-muted-foreground">· {r.code}</span>
      </p>
      <p className="text-sm">
        {kes(r.cancellation?.refundEntitledKes ?? r.price.totalKes)} sent back · reference <span className="font-semibold">{r.cancellation?.reversalReference}</span>
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button size="sm" onClick={yes} disabled={busy}>
          Yes, I received it
        </Button>
        <Button size="sm" variant="outline" asChild>
          <Link href={`/dashboard/trips/${r.id}?refund=missing`}>No, it has not arrived</Link>
        </Button>
      </div>
    </li>
  );
}
