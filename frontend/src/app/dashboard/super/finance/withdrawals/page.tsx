'use client';
// frontend/src/app/dashboard/super/finance/withdrawals/page.tsx — W6 (A-55, spec §6, OD-7): hosts' withdrawals, paid
// by one admin by hand (no second approval). "Mark paid" opens a review with every detail (payout details decrypted
// for this view only, and audited); the amount sent must equal the amount requested and the admin ticks the
// confirmation. Reject returns the money to the host. Also: first payout methods waiting for a name check.
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import RequirePermission from '@/components/super/RequirePermission';
import { apiGet, apiPost } from '@/lib/api';
import { notify } from '@/lib/feedback';
import { dateLabel, dateTimeLabel, kes } from '@/lib/format';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { DataTable, EmptyState, KeyValue, PageHeader, SidePanel, StatusPill, type Column, type Tone } from '@/components/dashboard/blocks';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { formatKenyanPhone } from '@/lib/phone';

type Row = { id: string; amountKes: number; status: string; method: { display?: string; accountName?: string }; createdAt: string; paidAt: string | null; reference: string | null; host: { id: string; name: string; email: string } | null };
type Review = {
  withdrawal: { id: string; amountKes: number; status: string; createdAt: string };
  host: { id: string; name: string; email: string; phone: string | null };
  payoutMethod: { type: 'MPESA' | 'BANK'; accountName: string; mpesaPhone: string | null; bankName: string | null; bankBranch: string | null; accountNumber: string | null; lastChangedAt: string; addedAt: string; nameCheck: string };
  balances: { availableKes: number; inWithdrawalKes: number; pendingKes: number; debtKes: number };
  sourceBookings: { id: string; code: string; checkIn: string; hostNetKes: number | null; releasedAt: string | null; listing: { title: string } }[];
  cribspotBearsMpesaCharges: boolean;
};
type NameCheck = { id: string; type: string; accountName: string; display: string; createdAt: string; host: { name: string; email: string; phone: string | null } | null };
const STATUS: Record<string, string> = { REQUESTED: 'To pay', APPROVED: 'Approved', PROCESSING: 'Being paid', PAID: 'Paid', FAILED: 'Failed', REJECTED: 'Rejected', CANCELLED: 'Cancelled by the host' };
const phoneText = (p: string | null | undefined) => (p ? formatKenyanPhone(p) : ''); // W6c: one phone standard

const TONE: Record<string, Tone> = { REQUESTED: 'amber', APPROVED: 'blue', PROCESSING: 'blue', PAID: 'green', FAILED: 'red', REJECTED: 'red', CANCELLED: 'grey' };
type Tab = 'REQUESTED' | 'PAID' | 'REJECTED' | 'ALL';

export default function WithdrawalsPage() {
  const [tab, setTab] = useState<Tab>('REQUESTED');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [checks, setChecks] = useState<NameCheck[]>([]);
  const [review, setReview] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<Row | null>(null);
  const load = useCallback(() => {
    setRows(null);
    apiGet<Row[]>(`/admin/finance/withdrawals${tab === 'ALL' ? '' : `?status=${tab}`}`).then((r) => setRows(r.ok && r.data ? r.data : []));
    apiGet<NameCheck[]>('/admin/finance/payout-name-checks').then((r) => setChecks(r.ok && r.data ? r.data : []));
  }, [tab]);
  useEffect(load, [load]);
  const decide = async (id: string, approve: boolean) => {
    const r = await apiPost(`/admin/finance/payout-name-checks/${id}/${approve ? 'approve' : 'reject'}`, approve ? {} : { reason: 'The account name does not match the host.' });
    notify(r.ok ? (approve ? 'Name check approved.' : 'Name check rejected.') : r.error || 'Not saved.', r.ok ? 'success' : 'error');
    load();
  };
  const reviewing = rows?.find((w) => w.id === review) ?? null;
  const cols: Column<Row>[] = [
    { key: 'when', header: 'Requested', cell: (w) => <span className="whitespace-nowrap">{dateTimeLabel(w.createdAt)}</span> },
    { key: 'host', header: 'Host', cell: (w) => <strong>{w.host?.name ?? '—'}</strong> },
    { key: 'amount', header: 'Amount', cell: (w) => <span className="whitespace-nowrap">{kes(w.amountKes)}</span> },
    { key: 'to', header: 'Send to', cell: (w) => w.method?.display ?? '—' },
    {
      key: 'status',
      header: 'Status',
      cell: (w) => (
        <StatusPill tone={TONE[w.status] ?? 'grey'}>
          {STATUS[w.status] ?? w.status}
          {w.reference ? `, ${w.reference}` : ''}
        </StatusPill>
      ),
    },
    {
      key: 'act',
      header: 'Actions',
      srOnlyHeader: true,
      className: 'text-right',
      cell: (w) =>
        w.status === 'REQUESTED' ? (
          <Button size="sm" variant={review === w.id ? 'default' : 'outline'} onClick={() => setReview(w.id)} aria-label={`Review the withdrawal of ${kes(w.amountKes)} for ${w.host?.name ?? 'the host'}`}>
            Review
          </Button>
        ) : null,
    },
  ];
  const checkCols: Column<NameCheck>[] = [
    { key: 'host', header: 'Host', cell: (c) => <span className="block"><strong>{c.host?.name}</strong><span className="block text-xs text-[#5F6673]">{c.host?.email}</span></span> },
    { key: 'method', header: 'Payout method', cell: (c) => c.display },
    { key: 'name', header: 'Account name', cell: (c) => <strong>{c.accountName}</strong> },
    { key: 'added', header: 'Added', cell: (c) => <span className="whitespace-nowrap">{dateTimeLabel(c.createdAt)}</span> },
    {
      key: 'act',
      header: 'Actions',
      srOnlyHeader: true,
      className: 'text-right',
      cell: (c) => (
        <span className="flex justify-end gap-2">
          <Button size="sm" onClick={() => decide(c.id, true)}>
            Name matches
          </Button>
          <Button size="sm" variant="outline" onClick={() => decide(c.id, false)}>
            Does not match
          </Button>
        </span>
      ),
    },
  ];
  return (
    <RequirePermission anyOf={['PROCESS_PAYOUTS']}>
      <div className="space-y-5">
        <PageHeader title="Withdrawals" description="Host payouts to send by hand. Send the money by M-PESA or bank, then record it here after checking the details. Nobody can process a withdrawal to their own account." />
        {checks.length ? (
          <section className="space-y-3" aria-labelledby="nc">
            <h2 id="nc" className="text-base font-bold text-[#00214F]">
              Name checks ({checks.length})
            </h2>
            <p className="text-sm text-[#5F6673]">A host&apos;s first payout method: confirm the account name matches the host.</p>
            <DataTable caption="Payout methods waiting for a name check" rows={checks} columns={checkCols} rowKey={(c) => c.id} pageSize={10} />
          </section>
        ) : null}
        <div className={`grid gap-5 ${reviewing ? 'lg:grid-cols-[minmax(0,1fr)_400px]' : ''}`}>
          <DataTable
            caption="Withdrawals"
            rows={rows ?? []}
            columns={cols}
            rowKey={(w) => w.id}
            loading={!rows}
            rowAttrs={() => ({ 'data-testid': 'withdrawal-row' })}
            filterLabel="Withdrawal status"
            filters={[
              { value: 'REQUESTED', label: 'To pay' },
              { value: 'PAID', label: 'Paid' },
              { value: 'REJECTED', label: 'Rejected' },
              { value: 'ALL', label: 'All' },
            ]}
            filter={tab}
            onFilter={(v) => {
              setTab(v as Tab);
              setReview(null);
            }}
            empty={<EmptyState title="Nothing here" />}
          />
          {reviewing ? (
            <SidePanel title="Check before recording the payment" onClose={() => setReview(null)}>
              <ReviewPanel
                key={reviewing.id}
                id={reviewing.id}
                onReject={() => setRejecting(reviewing)}
                onDone={() => {
                  setReview(null);
                  load();
                }}
              />
            </SidePanel>
          ) : null}
        </div>
        <RejectDialog
          row={rejecting}
          onClose={() => setRejecting(null)}
          onDone={() => {
            setReview(null);
            load();
          }}
        />
      </div>
    </RequirePermission>
  );
}

function ReviewPanel({ id, onReject, onDone }: { id: string; onReject: () => void; onDone: () => void }) {
  const [r, setR] = useState<Review | null>(null);
  const [ref, setRef] = useState('');
  const [sent, setSent] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [charges, setCharges] = useState('');
  const [tick, setTick] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    apiGet<Review>(`/admin/finance/withdrawals/${id}`).then((x) => (x.ok && x.data ? setR(x.data) : setErr(x.error || 'Could not load the details.')));
  }, [id]);
  const m = r?.payoutMethod;
  const due = r ? (r.cribspotBearsMpesaCharges ? r.withdrawal.amountKes : r.withdrawal.amountKes - (Number(charges) || 0)) : 0;
  const to = m ? `${m.accountName}, ${m.type === 'MPESA' ? phoneText(m.mpesaPhone) : `${m.bankName} ${m.accountNumber}`}` : '';
  const ready = !!r && /^[A-Za-z0-9-]{6,40}$/.test(ref.trim()) && Number(sent) === due && !!date && tick;
  if (!r || !m)
    return err ? (
      <p className="text-sm text-red-700" role="alert">
        {err}
      </p>
    ) : (
      <div className="h-32 animate-pulse rounded-xl bg-[#EEF1F5]" aria-busy="true" />
    );
  return (
    <>
      <p className="text-sm text-[#5F6673]">Send the money first, then record exactly what you sent. These payout details are shown to you only here, and your viewing is recorded.</p>
      <div data-testid="withdrawal-review">
        <KeyValue
          rows={[
            ['Host', `${r.host.name} · ${r.host.email}`],
            ['Amount requested', kes(r.withdrawal.amountKes)],
            ['Pay to', m.type === 'MPESA' ? `M-PESA ${phoneText(m.mpesaPhone)}` : `${m.bankName}${m.bankBranch ? `, ${m.bankBranch}` : ''}, account ${m.accountNumber}`],
            ['Account name', m.accountName],
            ['Method last changed', dateTimeLabel(m.lastChangedAt)],
            ['Available', kes(r.balances.availableKes)],
            ['In withdrawal', kes(r.balances.inWithdrawalKes)],
            ['Pending', kes(r.balances.pendingKes)],
            ...(r.balances.debtKes ? ([['Owes CribSpot', kes(r.balances.debtKes)]] as [string, string][]) : []),
          ]}
        />
        <p className="mt-3 text-xs font-semibold text-[#5F6673]">From bookings</p>
        <p className="text-sm">
          {r.sourceBookings.length
            ? r.sourceBookings.slice(0, 6).map((b) => (
                <span key={b.id} className="mr-2 inline-block">
                  <Link className="text-[#004AAD] hover:underline" href={`/dashboard/super/bnb/reservations/${b.id}`}>
                    {b.code}
                  </Link>{' '}
                  ({kes(b.hostNetKes ?? 0)}, {dateLabel(b.checkIn)})
                </span>
              ))
            : '—'}
        </p>
      </div>
      <div className="grid gap-3">
        <div>
          <Label htmlFor="wr-ref">Reference of the transfer</Label>
          <Input id="wr-ref" value={ref} onChange={(e) => setRef(e.target.value.toUpperCase())} maxLength={40} autoComplete="off" />
        </div>
        <div>
          <Label htmlFor="wr-date">Date sent</Label>
          <Input id="wr-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="wr-amount">Amount sent (KES)</Label>
          <Input id="wr-amount" inputMode="numeric" value={sent} onChange={(e) => setSent(e.target.value.replace(/[^0-9]/g, ''))} aria-describedby="wr-amount-h" />
          <p id="wr-amount-h" className={`mt-1 text-xs ${sent !== '' && Number(sent) !== due ? 'text-red-700' : 'text-[#5F6673]'}`}>
            Must be exactly {kes(due)}.
          </p>
        </div>
        <div>
          <Label htmlFor="wr-charges">Transfer charges (KES, optional)</Label>
          <Input id="wr-charges" inputMode="numeric" value={charges} onChange={(e) => setCharges(e.target.value.replace(/[^0-9]/g, ''))} />
          <p className="mt-1 text-xs text-[#5F6673]">{r.cribspotBearsMpesaCharges ? 'CribSpot pays these.' : 'Taken from the withdrawal.'}</p>
        </div>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" checked={tick} onChange={(e) => setTick(e.target.checked)} className="mt-1 h-4 w-4" />
        <span>
          I have sent {kes(Number(sent) || due)} to {to} and the reference is correct.
        </span>
      </label>
      {err ? (
        <p className="text-sm text-red-700" role="alert">
          {err}
        </p>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" onClick={onReject}>
          Reject
        </Button>
        <Button
          type="button"
          disabled={!ready || busy}
          onClick={async () => {
            setBusy(true);
            setErr(null);
            const x = await apiPost(`/admin/finance/withdrawals/${id}/mark-paid`, { reference: ref.trim().toUpperCase(), amountSentKes: Number(sent), sentAt: date, ...(charges ? { chargesKes: Number(charges) } : {}), confirm: true });
            setBusy(false);
            if (!x.ok) return setErr(x.error || 'Not recorded.');
            notify('Withdrawal recorded as paid. The host has been told.');
            onDone();
          }}
        >
          {busy ? 'Recording…' : 'Record as paid'}
        </Button>
      </div>
    </>
  );
}

function RejectDialog({ row, onClose, onDone }: { row: Row | null; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setReason('');
    setErr(null);
  }, [row]);
  if (!row) return null;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Reject this withdrawal?</DialogTitle>
          <DialogDescription>{kes(row.amountKes)} returns to {row.host?.name ?? 'the host'}&apos;s available balance. The host sees your reason.</DialogDescription>
        </DialogHeader>
        <Label htmlFor="rj-reason">Reason</Label>
        <Textarea id="rj-reason" rows={2} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
        {err ? (
          <p className="text-sm text-red-700" role="alert">
            {err}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={reason.trim().length < 3}
            onClick={async () => {
              const x = await apiPost(`/admin/finance/withdrawals/${row.id}/reject`, { reason: reason.trim() });
              if (!x.ok) return setErr(x.error || 'Not rejected.');
              notify('Withdrawal rejected. The host has been told.');
              onClose();
              onDone();
            }}
          >
            Reject
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
