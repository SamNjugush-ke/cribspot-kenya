'use client';
// frontend/src/components/finance/RefundQueue.tsx — W6 (A-55, spec §3): the refund queue. Every refund
// CribSpot owes a guest: cancellations and dispute decisions on bookings paid through CribSpot, and suspense
// (late, duplicate or wrong-amount payments). The admin sends the money by hand, then "Mark refunded" opens a review
// with every detail; the amount sent must equal the amount due and the admin ticks the confirmation.
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import RequirePermission from '@/components/super/RequirePermission';
import { apiGet, apiPost } from '@/lib/api';
import { notify } from '@/lib/feedback';
import { dateTimeLabel, kes } from '@/lib/format';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { DataTable, EmptyState, StatusPill, type Column } from '@/components/dashboard/blocks';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';

export type RefundItem = {
  id: string;
  reservationId: string | null;
  phone: string | null;
  amountKes: number;
  source: 'CANCELLATION' | 'SUSPENSE' | 'DISPUTE';
  status: 'DUE' | 'PAID';
  reason: string;
  reference: string | null;
  amountSentKes: number | null;
  chargesKes: number | null;
  paidAt: string | null;
  createdAt: string;
  guest: { id: string; name: string; email: string; phone: string | null } | null;
  reservation: { id: string; code: string; status: string; totalKes: number; listing?: { title: string } } | null;
};
const SOURCE: Record<RefundItem['source'], string> = { CANCELLATION: 'Cancellation', DISPUTE: 'Dispute decision', SUSPENSE: 'Suspense (late, duplicate or wrong amount)' };
const phoneText = (p: string | null | undefined) => (p ? (p.startsWith('254') ? `0${p.slice(3)}` : p) : 'no phone on record');

export function RefundQueue({ only }: { only?: 'SUSPENSE' }) {
  const [tab, setTab] = useState<'DUE' | 'PAID'>('DUE');
  const [rows, setRows] = useState<RefundItem[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<RefundItem | null>(null);
  const load = useCallback(() => {
    setRows(null);
    apiGet<RefundItem[]>(`/admin/finance/refunds?status=${tab}`).then((r) => (r.ok && r.data ? setRows(only ? r.data.filter((x) => x.source === only) : r.data) : setErr(r.error || 'The refund queue could not be loaded.')));
  }, [tab, only]);
  useEffect(load, [load]);
  const cols: Column<RefundItem>[] = [
    { key: 'amount', header: 'Amount', cell: (it) => <strong className="whitespace-nowrap">{kes(it.amountKes)}</strong> },
    {
      key: 'guest',
      header: 'Guest',
      cell: (it) => (
        <span className="block">
          {it.guest?.name ?? 'Unknown guest'}
          <span className="block text-xs text-[#5F6673]">{phoneText(it.phone ?? it.guest?.phone)}</span>
        </span>
      ),
    },
    {
      key: 'why',
      header: 'Why',
      cell: (it) => (
        <span className="block min-w-[200px] whitespace-normal">
          <StatusPill tone={it.source === 'SUSPENSE' ? 'amber' : 'blue'}>{SOURCE[it.source]}</StatusPill>
          <span className="mt-1 block text-xs text-[#5F6673]">{it.reason}</span>
        </span>
      ),
    },
    {
      key: 'booking',
      header: 'Booking',
      cell: (it) =>
        it.reservation ? (
          <Link className="dash-focus rounded font-semibold text-[#004AAD] hover:text-[#003a8a]" href={`/dashboard/super/bnb/reservations/${it.reservation.id}`}>
            {it.reservation.code}
          </Link>
        ) : (
          '—'
        ),
    },
    { key: 'added', header: 'Added', cell: (it) => <span className="whitespace-nowrap">{dateTimeLabel(it.createdAt)}</span> },
    {
      key: 'status',
      header: 'Status',
      cell: (it) =>
        it.status === 'PAID' ? (
          <span className="block">
            <StatusPill tone="green">Sent</StatusPill>
            <span className="mt-1 block text-xs text-[#5F6673]">
              Reference {it.reference} · {dateTimeLabel(it.paidAt)}
              {it.chargesKes ? ` · charges ${kes(it.chargesKes)}` : ''}
            </span>
          </span>
        ) : (
          <StatusPill tone="amber">To send</StatusPill>
        ),
    },
    {
      key: 'act',
      header: 'Actions',
      srOnlyHeader: true,
      className: 'text-right',
      cell: (it) => (it.status === 'DUE' ? <Button size="sm" onClick={() => setOpen(it)}>Mark refunded</Button> : null),
    },
  ];
  return (
    <div className="space-y-3">
      {err ? (
        <p className="text-sm text-red-700" role="alert">
          {err}
        </p>
      ) : null}
      <DataTable
        caption={only ? 'Suspense refunds' : 'Refund queue'}
        rows={rows ?? []}
        columns={cols}
        rowKey={(it) => it.id}
        loading={!rows && !err}
        rowAttrs={() => ({ 'data-testid': 'refund-item' })}
        searchText={(it) => `${it.guest?.name ?? ''} ${it.reservation?.code ?? ''} ${it.reference ?? ''}`}
        searchLabel="Search guest, booking or reference"
        filterLabel="Refund status"
        filters={[
          { value: 'DUE', label: 'To send' },
          { value: 'PAID', label: 'Sent' },
        ]}
        filter={tab}
        onFilter={(v) => setTab(v as 'DUE' | 'PAID')}
        empty={<EmptyState title={tab === 'DUE' ? 'Nothing to refund right now' : 'No refunds sent yet'} />}
      />
      <MarkRefundedDialog item={open} onClose={() => setOpen(null)} onDone={load} />
    </div>
  );
}

function MarkRefundedDialog({ item, onClose, onDone }: { item: RefundItem | null; onClose: () => void; onDone: () => void }) {
  const [ref, setRef] = useState('');
  const [sent, setSent] = useState('');
  const [date, setDate] = useState('');
  const [charges, setCharges] = useState('');
  const [tick, setTick] = useState(false);
  const [bears, setBears] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!item) return;
    setRef('');
    setSent('');
    setDate(new Date().toISOString().slice(0, 10));
    setCharges('');
    setTick(false);
    setErr(null);
    apiGet<{ cribspotBearsMpesaCharges: boolean }>(`/admin/finance/refunds/${item.id}`).then((r) => r.ok && r.data && setBears(r.data.cribspotBearsMpesaCharges));
  }, [item]);
  if (!item) return null;
  const due = bears ? item.amountKes : item.amountKes - (Number(charges) || 0);
  const who = `${item.guest?.name ?? 'the guest'}, ${phoneText(item.phone ?? item.guest?.phone)}`;
  const refOk = /^[A-Za-z0-9-]{6,40}$/.test(ref.trim());
  const matches = Number(sent) === due;
  const ready = refOk && matches && !!date && tick;
  const submit = async () => {
    setBusy(true);
    setErr(null);
    const r = await apiPost(`/admin/finance/refunds/${item.id}/mark-paid`, { reference: ref.trim().toUpperCase(), amountSentKes: Number(sent), sentAt: date, ...(charges ? { chargesKes: Number(charges) } : {}), confirm: true });
    setBusy(false);
    if (!r.ok) return setErr(r.error || 'Not recorded.');
    notify('Refund recorded. The guest is asked to confirm it.');
    onClose();
    onDone();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Check the refund before recording it</DialogTitle>
          <DialogDescription>Send the money first (M-PESA or bank), then record exactly what you sent.</DialogDescription>
        </DialogHeader>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-lg bg-secondary/60 p-3 text-sm">
          <dt className="text-muted-foreground">Guest</dt>
          <dd className="font-medium">{item.guest?.name ?? 'Unknown'}</dd>
          <dt className="text-muted-foreground">M-PESA number</dt>
          <dd className="font-medium">{phoneText(item.phone ?? item.guest?.phone)}</dd>
          <dt className="text-muted-foreground">Amount due</dt>
          <dd className="font-medium">{kes(item.amountKes)}</dd>
          <dt className="text-muted-foreground">Booking</dt>
          <dd className="font-medium">{item.reservation ? `${item.reservation.code}${item.reservation.listing ? ` · ${item.reservation.listing.title}` : ''}` : 'Not linked'}</dd>
          <dt className="text-muted-foreground">Source</dt>
          <dd className="font-medium">{SOURCE[item.source]}</dd>
          <dt className="text-muted-foreground">Why</dt>
          <dd>{item.reason}</dd>
        </dl>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor="rf-ref">Reference of the transfer</Label>
            <Input id="rf-ref" value={ref} onChange={(e) => setRef(e.target.value.toUpperCase())} maxLength={40} autoComplete="off" />
          </div>
          <div>
            <Label htmlFor="rf-date">Date sent</Label>
            <Input id="rf-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="rf-amount">Amount sent (KES)</Label>
            <Input id="rf-amount" inputMode="numeric" value={sent} onChange={(e) => setSent(e.target.value.replace(/[^0-9]/g, ''))} aria-invalid={sent !== '' && !matches} aria-describedby="rf-amount-h" />
            <p id="rf-amount-h" className={`mt-1 text-xs ${sent !== '' && !matches ? 'text-red-700' : 'text-muted-foreground'}`}>
              Must be exactly {kes(due)}.
            </p>
          </div>
          <div>
            <Label htmlFor="rf-charges">M-PESA or bank charges (KES, optional)</Label>
            <Input id="rf-charges" inputMode="numeric" value={charges} onChange={(e) => setCharges(e.target.value.replace(/[^0-9]/g, ''))} />
            <p className="mt-1 text-xs text-muted-foreground">{bears ? 'CribSpot pays these.' : 'Taken from the refund.'}</p>
          </div>
        </div>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" checked={tick} onChange={(e) => setTick(e.target.checked)} className="mt-1 h-4 w-4" />
          <span>
            I have sent {kes(Number(sent) || due)} to {who} and the reference is correct.
          </span>
        </label>
        {err ? (
          <p className="text-sm text-red-700" role="alert">
            {err}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" disabled={!ready || busy} onClick={submit}>
            {busy ? 'Recording…' : 'Record the refund'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
