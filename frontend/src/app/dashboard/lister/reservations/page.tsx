'use client';
// frontend/src/app/dashboard/lister/reservations/page.tsx — the host's booking queue (W4-B5, spec §8):
// what needs an answer now (new requests, payments to confirm, refunds to record) first, then upcoming
// stays, then the rest. Deadlines come from the server.
import { formatDays, formatHours, usePlatformRules, within } from '@/lib/platformRules';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import Guard from '@/components/auth/Guard';
import { apiGet } from '@/lib/api';
import { useBnbEnabled } from '@/lib/hostStays';
import type { Reservation } from '@/lib/reservations';
import { todayNairobi } from '@/lib/stays';
import { DataTable, EmptyState, PageHeader, type Column } from '@/components/dashboard/blocks';
import { ReservationPill, paymentLine } from '@/components/dashboard/ReservationPill';
import { Deadline } from '@/components/reservations/ReservationBits';
import { ListingCell } from '@/components/host/ListingTabs';
import { dateLabel, plural } from '@/lib/format';
import { Button } from '@/components/ui/button';

export default function HostReservationsPage() {
  const rules = usePlatformRules();
  const bnb = useBnbEnabled();
  const [items, setItems] = useState<Reservation[] | null>(null);
  useEffect(() => {
    if (bnb) apiGet<Reservation[]>('/host/reservations').then((r) => setItems(r.ok && Array.isArray(r.data) ? r.data : []));
  }, [bnb]);
  const today = todayNairobi();
  const groups = useMemo(() => {
    const all = items ?? [];
    const act = all.filter((r) => r.status === 'REQUESTED' || r.status === 'PAYMENT_SUBMITTED' || (r.status === 'CANCELLATION_REFUND_PENDING' && !r.cancellation?.reversalReference) || (r.status === 'COMPLETED' && r.paymentMode !== 'PAY_NOW' && !r.paymentOutcome));
    const waiting = all.filter((r) => r.status === 'AWAITING_PAYMENT');
    const upcoming = all.filter((r) => r.status === 'CONFIRMED' && r.checkOut > today).sort((a, b) => a.checkIn.localeCompare(b.checkIn));
    const shown = new Set([...act, ...waiting, ...upcoming].map((r) => r.id));
    const rest = all.filter((r) => !shown.has(r.id));
    return [
      { key: 'act', title: 'Needs your answer', empty: 'Nothing waiting for you.', items: act },
      { key: 'wait', title: 'Waiting for the guest to pay', empty: 'No bookings waiting for payment.', items: waiting },
      { key: 'up', title: 'Upcoming stays', empty: 'No confirmed stays coming up.', items: upcoming },
      { key: 'rest', title: 'Past, cancelled and other', empty: 'No past or cancelled bookings.', items: rest },
    ];
  }, [items, today]);

  const [filter, setFilter] = useState<string | null>(null);
  const counts = Object.fromEntries(groups.map((g) => [g.key, g.items.length]));
  const current = filter ?? (counts.act ? 'act' : 'all');
  const rows = current === 'all' ? items ?? [] : groups.find((g) => g.key === current)?.items ?? [];
  const columns: Column<Reservation>[] = [
    {
      key: 'stay',
      header: 'Stay',
      cell: (r) => <ListingCell cover={r.listing.coverPhotoUrl} title={r.listing.title} href={`/dashboard/lister/reservations/${r.id}`} sub={`Booking ${r.code}`} />,
    },
    {
      key: 'dates',
      header: 'Dates',
      cell: (r) => (
        <span className="flex flex-col whitespace-nowrap">
          <span>
            {dateLabel(r.checkIn)} – {dateLabel(r.checkOut)}
          </span>
          <span className="text-xs text-[#5F6673]">
            {plural(r.nights, 'night')} · {plural(r.guests, 'guest')}
          </span>
        </span>
      ),
    },
    { key: 'status', header: 'Status', cell: (r) => <ReservationPill r={r} /> },
    { key: 'payment', header: 'Payment', cell: (r) => <span className="whitespace-nowrap">{paymentLine(r)}</span> },
    {
      key: 'next',
      header: 'Next deadline',
      cell: (r) => (
        <span className="block min-w-[200px] space-y-1">
          <Deadline label="Answer by" at={r.deadlines.hostResponseBy} />
          <Deadline label="Guest pays by" at={r.deadlines.paymentBy} />
          <Deadline label="Confirm the payment by" at={r.deadlines.hostConfirmationBy} />
          {!r.deadlines.hostResponseBy && !r.deadlines.paymentBy && !r.deadlines.hostConfirmationBy ? <span className="text-[#5F6673]">—</span> : null}
        </span>
      ),
    },
    {
      key: 'open',
      header: 'Open',
      srOnlyHeader: true,
      className: 'text-right',
      cell: (r) => (
        <Button size="sm" variant="outline" asChild>
          <Link href={`/dashboard/lister/reservations/${r.id}`} aria-label={`Open booking ${r.code}`}>
            Open
          </Link>
        </Button>
      ),
    },
  ];

  if (bnb === false) return <EmptyState title="BnB Stays is not available right now" />;
  return (
    <Guard allowed={['LISTER']}>
      <div className="space-y-5">
        <PageHeader
          title="Reservations"
          description={`Booking requests and stays at your BnB listings. Answer requests ${within(rules.bnb.timing.hostAnswerHours)}.`}
          actions={
            <Button variant="outline" asChild>
              <Link href="/dashboard/lister/stays">My stays</Link>
            </Button>
          }
        />
        <DataTable
          caption="Your reservations"
          rows={rows}
          columns={columns}
          rowKey={(r) => r.id}
          loading={!items}
          searchText={(r) => `${r.code} ${r.listing.title}`}
          searchLabel="Search by booking code or stay"
          filters={[
            { value: 'act', label: `Needs your answer (${counts.act ?? 0})` },
            { value: 'wait', label: `Waiting for payment (${counts.wait ?? 0})` },
            { value: 'up', label: `Upcoming (${counts.up ?? 0})` },
            { value: 'rest', label: 'Past and cancelled' },
            { value: 'all', label: 'All' },
          ]}
          filter={current}
          onFilter={setFilter}
          empty={
            items?.length ? (
              <EmptyState title={groups.find((g) => g.key === current)?.empty || 'Nothing here'} />
            ) : (
              <EmptyState
                title="No reservations yet"
                text="Requests for your published stays appear here."
                action={
                  <Button variant="outline" asChild>
                    <Link href="/dashboard/lister/stays">My stays</Link>
                  </Button>
                }
              />
            )
          }
          footer={items ? <span>{plural(items.length, 'reservation')} in total</span> : undefined}
        />
      </div>
    </Guard>
  );
}
