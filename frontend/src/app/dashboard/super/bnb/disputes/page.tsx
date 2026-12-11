'use client';
// frontend/src/app/dashboard/super/bnb/disputes/page.tsx — the BnB disputes queue (W4-B6, §17.8): read both
// sides and decide (restore the booking's previous state, mark it completed, or cancel it) with a note both
// parties receive; optionally suspend the host. Each dispute is decided once.
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import RequirePermission from '@/components/super/RequirePermission';
import { apiGet, apiPost } from '@/lib/api';
import { notify } from '@/lib/feedback';
import { dateTimeLabel, kes } from '@/lib/format';
import { STATUS, type ReservationStatus } from '@/lib/reservations';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ArrowLeft } from 'lucide-react';
import { DataTable, EmptyState, KeyValue, PageHeader, SidePanel, StatusPill, type Column } from '@/components/dashboard/blocks';
import { RefundFields, emptyRefund, refundBody, type RefundDraft } from '@/components/super/RefundFields';

type D = {
  id: string;
  openedBy: string;
  statement: string;
  evidence: string | null;
  status: 'OPEN' | 'RESOLVED';
  previousStatus: ReservationStatus;
  outcome: ReservationStatus | null;
  decisionNote: string | null;
  createdAt: string;
  reservation: { id: string; code: string; status: ReservationStatus; totalKes: number; collectedViaCribSpot?: boolean; listing: { title: string } };
};
const OUTCOMES = [
  { v: 'RESTORE', l: 'Restore the booking to how it was before the dispute' },
  { v: 'COMPLETED', l: 'Mark the stay completed' },
  { v: 'CANCELLED_BY_ADMIN', l: 'Cancel the booking' },
] as const;
type Outcome = (typeof OUTCOMES)[number]['v'];

export default function DisputesPage() {
  const [tab, setTab] = useState<'OPEN' | 'RESOLVED'>('OPEN');
  const [items, setItems] = useState<D[] | null>(null);
  const [active, setActive] = useState<D | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const load = useCallback(() => {
    setItems(null);
    apiGet<D[]>('/admin/stay-disputes', { params: { status: tab } }).then((r) => {
      const list = r.ok && Array.isArray(r.data) ? r.data : [];
      setItems(list);
      setSelectedId((cur) => (cur && list.some((d) => d.id === cur) ? cur : list[0]?.id ?? null));
    });
  }, [tab]);
  useEffect(load, [load]);
  const sel = items?.find((d) => d.id === selectedId) ?? null;
  const cols: Column<D>[] = [
    {
      key: 'code',
      header: 'Booking',
      cell: (d) => (
        <Link href={`/dashboard/super/bnb/reservations/${d.reservation.id}`} className="dash-focus rounded font-semibold text-[#004AAD] hover:text-[#003a8a]">
          {d.reservation.code}
        </Link>
      ),
    },
    { key: 'stay', header: 'Stay', cell: (d) => <span className="block max-w-[220px] truncate">{d.reservation.listing.title}</span> },
    { key: 'by', header: 'Opened by', cell: (d) => (d.openedBy === 'GUEST' ? 'Guest' : d.openedBy === 'HOST' ? 'Host' : sentenceCase(d.openedBy)) },
    { key: 'when', header: 'Opened', cell: (d) => <span className="whitespace-nowrap">{dateTimeLabel(d.createdAt)}</span> },
    { key: 'total', header: 'Total', cell: (d) => kes(d.reservation.totalKes) },
    {
      key: 'status',
      header: 'Status',
      cell: (d) => (d.status === 'OPEN' ? <StatusPill tone="amber">Open</StatusPill> : <StatusPill tone="grey">Decided: {d.outcome ? STATUS[d.outcome].label : '—'}</StatusPill>),
    },
    {
      key: 'review',
      header: 'Actions',
      srOnlyHeader: true,
      className: 'text-right',
      cell: (d) => (
        <Button size="sm" variant={selectedId === d.id ? 'default' : 'outline'} onClick={() => setSelectedId(d.id)} aria-label={`Review the dispute on ${d.reservation.code}`}>
          Review
        </Button>
      ),
    },
  ];
  return (
    <RequirePermission anyOf={['RESOLVE_RESERVATION_DISPUTES']}>
      <div className="space-y-5">
        <Link href="/dashboard/super/bnb" className="dash-focus inline-flex items-center gap-1 rounded text-sm font-semibold text-[#004AAD] hover:text-[#003a8a]">
          <ArrowLeft className="h-4 w-4" aria-hidden /> BnB administration
        </Link>
        <PageHeader title="Disputes" description="Read both sides and decide. The note goes to the guest and the host; a decision cannot be changed." />
        <div className={`grid gap-5 ${sel ? 'lg:grid-cols-[minmax(0,1fr)_360px]' : ''}`}>
          <DataTable
            caption="Disputes"
            rows={items ?? []}
            columns={cols}
            rowKey={(d) => d.id}
            loading={!items}
            filterLabel="Disputes"
            filters={[
              { value: 'OPEN', label: 'Open' },
              { value: 'RESOLVED', label: 'Decided' },
            ]}
            filter={tab}
            onFilter={(v) => setTab(v as 'OPEN' | 'RESOLVED')}
            empty={<EmptyState title={tab === 'OPEN' ? 'No open disputes.' : 'No decided disputes yet.'} />}
          />
          {sel ? (
            <SidePanel title={`${sel.reservation.code} · ${sel.reservation.listing.title}`} onClose={() => setSelectedId(null)}>
              <KeyValue
                rows={[
                  ['Opened by', sel.openedBy === 'GUEST' ? 'Guest' : sel.openedBy === 'HOST' ? 'Host' : sentenceCase(sel.openedBy)],
                  ['Opened', dateTimeLabel(sel.createdAt)],
                  ['Total', kes(sel.reservation.totalKes)],
                  ['Before the dispute', STATUS[sel.previousStatus].label],
                  ...(sel.reservation.collectedViaCribSpot ? ([['Paid', 'Through CribSpot']] as [string, string][]) : []),
                ]}
              />
              <div>
                <p className="text-xs font-semibold text-[#5F6673]">Statement</p>
                <p className="mt-1 whitespace-pre-line text-sm">{sel.statement}</p>
              </div>
              {sel.evidence ? (
                <div>
                  <p className="text-xs font-semibold text-[#5F6673]">Evidence</p>
                  <p className="mt-1 whitespace-pre-line text-sm">{sel.evidence}</p>
                </div>
              ) : null}
              {sel.decisionNote ? (
                <div>
                  <p className="text-xs font-semibold text-[#5F6673]">Decision note</p>
                  <p className="mt-1 text-sm">{sel.decisionNote}</p>
                </div>
              ) : null}
              {sel.status === 'OPEN' ? <Button onClick={() => setActive(sel)}>Decide</Button> : <p className="text-sm">Outcome: {sel.outcome ? STATUS[sel.outcome].label : '—'}</p>}
            </SidePanel>
          ) : null}
        </div>
      </div>
      <DecideDialog
        d={active}
        onClose={() => setActive(null)}
        onDone={() => {
          setActive(null);
          load();
        }}
      />
    </RequirePermission>
  );
}

const sentenceCase = (t: string) => t.charAt(0) + t.slice(1).toLowerCase();

function DecideDialog({ d, onClose, onDone }: { d: D | null; onClose: () => void; onDone: () => void }) {
  const [outcome, setOutcome] = useState<Outcome>('RESTORE');
  const [note, setNote] = useState('');
  const [suspend, setSuspend] = useState(false);
  const [reason, setReason] = useState('');
  const [until, setUntil] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [refund, setRefund] = useState<RefundDraft>(emptyRefund());
  useEffect(() => {
    if (d) {
      setRefund(emptyRefund(d.reservation.totalKes, !!d.reservation.collectedViaCribSpot));
      setOutcome('RESTORE');
      setNote('');
      setSuspend(false);
      setReason('');
      setUntil('');
      setErr(null);
    }
  }, [d]);
  const ready = note.trim().length >= 3 && (!suspend || reason.trim().length >= 3);
  const submit = async () => {
    if (!d) return;
    setBusy(true);
    setErr(null);
    const extra = outcome === 'CANCELLED_BY_ADMIN' ? refundBody(refund) : {};
    if (typeof extra === 'string') {
      setBusy(false);
      return setErr(extra);
    }
    const body: Record<string, unknown> = { outcome, note: note.trim(), ...extra };
    if (suspend) body.suspendHost = { reason: reason.trim(), ...(until ? { until: new Date(`${until}T23:59:59+03:00`).toISOString() } : {}) };
    const r = await apiPost(`/admin/stay-disputes/${d.id}/decide`, body);
    setBusy(false);
    if (r.ok) {
      notify('Dispute decided.');
      onDone();
    } else setErr(r.error || 'Not saved.');
  };
  return (
    <Dialog open={!!d} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Decide {d?.reservation.code}</DialogTitle>
          <DialogDescription>Both the guest and the host receive your note. This cannot be changed afterwards.</DialogDescription>
        </DialogHeader>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Outcome</legend>
          {OUTCOMES.map((o) => (
            <label key={o.v} className="flex items-center gap-2 text-sm">
              <input type="radio" name="outcome" checked={outcome === o.v} onChange={() => setOutcome(o.v)} className="h-4 w-4 accent-[#004AAD]" /> {o.l}
            </label>
          ))}
        </fieldset>
        <div>
          <Label htmlFor="dn">Note to both parties</Label>
          <Textarea id="dn" rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        {outcome === 'CANCELLED_BY_ADMIN' && <RefundFields value={refund} onChange={setRefund} idPrefix="dr" />}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={suspend} onChange={(e) => setSuspend(e.target.checked)} className="h-4 w-4 accent-[#004AAD]" /> Also suspend the host
        </label>
        {suspend && (
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Label htmlFor="sr">Suspension reason</Label>
              <Input id="sr" maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="su">Until (empty for no end date)</Label>
              <Input id="su" type="date" value={until} onChange={(e) => setUntil(e.target.value)} />
            </div>
          </div>
        )}
        {err ? (
          <p className="text-sm text-red-700" role="alert">
            {err}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!ready || busy} onClick={submit}>
            {busy ? 'Saving…' : 'Decide'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
