'use client';
// frontend/src/components/finance/CollectionsTable.tsx — W6: pay-now M-PESA payments (stay payments) for admins.
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { apiGet } from '@/lib/api';
import { dateTimeLabel, kes } from '@/lib/format';
import { mpesaWords } from '@/lib/mpesaCodes';
import { DataTable, EmptyState, StatusPill, type Column, type Tone } from '@/components/dashboard/blocks';

type Row = { id: string; status: string; amountKes: number; callbackAmountKes: number | null; receipt: string | null; phone: string; disposition: string | null; suspenseReason: string | null; failureReason: string | null; mpesa?: Mpesa; createdAt: string; reservation: { id: string; code: string; status: string; listing: { title: string } } };
type Answer = { code: string | number | null; description: string | null };
type Mpesa = { stkResponse: Answer | null; early: (Answer & { at: string | null }) | null; result: (Answer & { via: string | null }) | null };
const VIA: Record<string, string> = { CALLBACK: 'callback', LEGACY_CALLBACK: 'callback (old path)', QUERY: 'status check', RECONCILE: 'status check', CALLBACK_CONFIRMED_BY_QUERY: 'callback + status check', QUERY_CONTRADICTS_CALLBACK: 'status check' };

/** W6c: what M-PESA itself answered, for support — the guest only ever sees the plain reason. W7h: in words, code kept. */
function MpesaAnswer({ m }: { m?: Mpesa }) {
  if (!m || (!m.stkResponse && !m.early && !m.result)) return <span className="text-[#5F6673]">—</span>;
  const line = (a: Answer) => (
    <>
      {mpesaWords(a.code, a.description)} <code className="text-[11px] text-[#5F6673]">{a.code ?? '—'}</code>
    </>
  );
  return (
    <ul className="min-w-[220px] space-y-0.5 whitespace-normal text-xs">
      {m.result ? (
        <li>
          <span className="text-[#5F6673]">Result:</span> {line(m.result)}
          {m.result.via ? <span className="text-[#5F6673]"> · from {VIA[m.result.via] ?? m.result.via}</span> : null}
        </li>
      ) : null}
      {m.early ? (
        <li>
          <span className="text-[#5F6673]">Early (not final):</span> {line(m.early)}
          {m.early.at ? <span className="text-[#5F6673]"> · {dateTimeLabel(m.early.at)}</span> : null}
        </li>
      ) : null}
      {m.stkResponse ? (
        <li>
          <span className="text-[#5F6673]">Prompt request:</span> {line(m.stkResponse)}
        </li>
      ) : null}
    </ul>
  );
}

const STATUS: Record<string, string> = { PENDING: 'Waiting for M-PESA', SUCCESS: 'Received', FAILED: 'Failed', EXPIRED: 'Expired' };
const TONE: Record<string, Tone> = { PENDING: 'amber', SUCCESS: 'green', FAILED: 'red', EXPIRED: 'grey' };
const WHY: Record<string, string> = { LATE: 'Paid after the deadline', DUPLICATE: 'Booking already paid', AMOUNT_MISMATCH: 'Wrong amount', NOT_PAYABLE: 'Booking no longer waiting for payment' };

export function CollectionsTable({ query = '', caption = 'Collections' }: { query?: string; caption?: string }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [filter, setFilter] = useState('ALL');
  useEffect(() => {
    apiGet<Row[]>(`/admin/finance/collections${query}`).then((r) => setRows(r.ok && r.data ? r.data : []));
  }, [query]);
  const shown = useMemo(() => (rows ?? []).filter((p) => filter === 'ALL' || p.status === filter), [rows, filter]);
  const cols: Column<Row>[] = [
    { key: 'when', header: 'When', cell: (p) => <span className="whitespace-nowrap">{dateTimeLabel(p.createdAt)}</span> },
    {
      key: 'booking',
      header: 'Booking',
      cell: (p) => (
        <span className="block min-w-[180px]">
          <Link className="dash-focus rounded font-semibold text-[#004AAD] hover:text-[#003a8a]" href={`/dashboard/super/bnb/reservations/${p.reservation.id}`}>
            {p.reservation.code}
          </Link>
          <span className="block truncate text-xs text-[#5F6673]">{p.reservation.listing.title}</span>
        </span>
      ),
    },
    {
      key: 'amount',
      header: 'Amount',
      cell: (p) => (
        <span className="whitespace-nowrap">
          {kes(p.amountKes)}
          {p.callbackAmountKes !== null && p.callbackAmountKes !== p.amountKes ? <span className="block text-xs text-[#B3261E]">received {kes(p.callbackAmountKes)}</span> : null}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      cell: (p) => (
        <span className="block">
          <StatusPill tone={TONE[p.status] ?? 'grey'}>{STATUS[p.status] ?? p.status}</StatusPill>
          {p.failureReason ? <span className="mt-1 block max-w-[200px] whitespace-normal text-xs text-[#5F6673]">{p.failureReason}</span> : null}
        </span>
      ),
    },
    { key: 'receipt', header: 'Receipt', cell: (p) => p.receipt ?? '—' },
    { key: 'mpesa', header: 'M-PESA answer', cell: (p) => <MpesaAnswer m={p.mpesa} /> },
    {
      key: 'to',
      header: 'Went to',
      cell: (p) =>
        p.disposition === 'BOOKING' ? (
          <StatusPill tone="green">The booking</StatusPill>
        ) : p.disposition === 'SUSPENSE' ? (
          <StatusPill tone="amber">Suspense · {WHY[p.suspenseReason ?? ''] ?? 'to refund'}</StatusPill>
        ) : (
          '—'
        ),
    },
  ];
  return (
    <DataTable
      caption={caption}
      rows={shown}
      columns={cols}
      rowKey={(p) => p.id}
      loading={!rows}
      searchText={(p) => `${p.reservation.code} ${p.reservation.listing.title} ${p.receipt ?? ''}`}
      searchLabel="Search booking code or receipt"
      filterLabel="Payment status"
      filters={[{ value: 'ALL', label: 'All' }, ...Object.entries(STATUS).map(([value, label]) => ({ value, label }))]}
      filter={filter}
      onFilter={setFilter}
      empty={<EmptyState title="No payments here yet" />}
    />
  );
}
