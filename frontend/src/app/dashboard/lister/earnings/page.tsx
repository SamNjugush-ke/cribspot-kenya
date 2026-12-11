'use client';
// frontend/src/app/dashboard/lister/earnings/page.tsx — W6 (A-55, spec §5–§6): the host's earnings from bookings paid
// through CribSpot (pay now). W7g (A-65, HostEarnings board): balance tiles, the request-withdrawal form on the page
// (minimum, release delay and payout-method waiting period from settings, SC-21; password; one Idempotency-Key per
// attempt), earnings by booking and the withdrawals table. "Request withdrawal" says in words why it is not possible yet.
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import Guard from '@/components/auth/Guard';
import { API_BASE, apiGet, apiPost } from '@/lib/api';
import { notify } from '@/lib/feedback';
import { dateLabel, dateTimeLabel, dayLabel, kes } from '@/lib/format';
import { formatDays, formatHours, usePlatformRules } from '@/lib/platformRules';
import { newAttemptKey } from '@/lib/reservations';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { DataTable, EmptyState, FormSection, PageHeader, StatTile, StatusPill, TileSkeleton, type Column } from '@/components/dashboard/blocks';

type Method = { id: string; type: 'MPESA' | 'BANK'; accountName: string; display: string };
type Withdrawal = { id: string; amountKes: number; status: string; method: { display?: string }; reference: string | null; rejectReason: string | null; createdAt: string; paidAt: string | null; chargesDeductedKes?: number; receivedKes?: number };
type Booking = { id: string; code: string; status: string; checkIn: string; totalKes: number; hostNetKes: number | null; pendingKes: number; releasedKes: number; feeKes: number; releaseAt: string | null; releasedAt: string | null; listing: { title: string } };
type Wallet = {
  tiles: { pendingKes: number; availableKes: number; inWithdrawalKes: number; paidOutKes: number; feesKes: number; debtKes: number };
  minWithdrawalKes: number;
  canWithdraw: boolean;
  blockers: string[];
  payoutMethods: Method[];
  bookings: Booking[];
  withdrawals: Withdrawal[];
};
const W_STATUS: Record<string, string> = { REQUESTED: 'Waiting to be paid', APPROVED: 'Approved', PROCESSING: 'Being paid', PAID: 'Paid', FAILED: 'Failed', REJECTED: 'Not paid', CANCELLED: 'Cancelled' };
const W_TONE: Record<string, 'green' | 'amber' | 'blue' | 'grey' | 'red'> = { REQUESTED: 'amber', APPROVED: 'blue', PROCESSING: 'blue', PAID: 'green', FAILED: 'red', REJECTED: 'red', CANCELLED: 'grey' };

export default function EarningsPage() {
  const rules = usePlatformRules();
  const [w, setW] = useState<Wallet | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [filter, setFilter] = useState('all');
  const load = useCallback(() => apiGet<Wallet>('/wallet').then((r) => (r.ok && r.data ? setW(r.data) : setErr(r.error || 'Your earnings could not be loaded.'))), []);
  useEffect(() => {
    void load();
  }, [load]);

  const downloadCsv = async () => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('rk_token') : null;
    const res = await fetch(`${API_BASE}/wallet/statement.csv`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!res.ok) return notify('The statement could not be downloaded.', 'error');
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = url;
    a.download = 'cribspot-earnings-statement.csv';
    a.click();
    URL.revokeObjectURL(url);
  };
  const bookings = useMemo(() => {
    const all = w?.bookings ?? [];
    return filter === 'pending' ? all.filter((b) => b.pendingKes > 0) : filter === 'released' ? all.filter((b) => b.releasedKes > 0) : all;
  }, [w, filter]);
  const releaseText = rules.payments.releaseDelayDays ? `${formatDays(rules.payments.releaseDelayDays)} after check-in` : 'on the check-in date';
  const lastRequest = w?.withdrawals.find((x) => x.status === 'REQUESTED' || x.status === 'APPROVED' || x.status === 'PROCESSING');

  const bookingCols: Column<Booking>[] = [
    {
      key: 'code',
      header: 'Booking',
      cell: (b) => (
        <Link className="dash-focus rounded font-semibold text-[#004AAD] hover:text-[#003a8a]" href={`/dashboard/lister/reservations/${b.id}`}>
          {b.code}
        </Link>
      ),
    },
    { key: 'stay', header: 'Stay', cell: (b) => <span className="block max-w-[220px] truncate">{b.listing.title}</span> },
    { key: 'checkin', header: 'Check-in', cell: (b) => <span className="whitespace-nowrap">{dateLabel(b.checkIn)}</span> },
    { key: 'paid', header: 'Guest paid', cell: (b) => kes(b.totalKes) },
    { key: 'fee', header: 'Fee', cell: (b) => kes(b.feeKes) },
    { key: 'net', header: 'You receive', cell: (b) => <strong>{kes(b.pendingKes + b.releasedKes)}</strong> },
    {
      key: 'status',
      header: 'Status',
      cell: (b) =>
        b.status === 'DISPUTED' ? (
          <StatusPill tone="red">In dispute</StatusPill>
        ) : b.releasedAt ? (
          <StatusPill tone="green">Available since {dateLabel(b.releasedAt)}</StatusPill>
        ) : b.releaseAt ? (
          <StatusPill tone="amber">Pending until {dateLabel(b.releaseAt)}</StatusPill>
        ) : (
          <StatusPill tone="grey">—</StatusPill>
        ),
    },
  ];
  const wdCols: Column<Withdrawal>[] = [
    { key: 'amount', header: 'Amount', cell: (x) => <strong>{kes(x.amountKes)}</strong> },
    { key: 'to', header: 'Sent to', cell: (x) => x.method?.display ?? 'Your payout method' },
    { key: 'when', header: 'Requested', cell: (x) => <span className="whitespace-nowrap">{dateTimeLabel(x.createdAt)}</span> },
    { key: 'status', header: 'Status', cell: (x) => <StatusPill tone={W_TONE[x.status] ?? 'grey'}>{W_STATUS[x.status] ?? x.status}</StatusPill> },
    {
      key: 'detail',
      header: 'Details',
      cell: (x) => (
        <span className="block min-w-[180px] whitespace-normal text-xs text-[#5F6673]">
          {[
            x.reference ? `Reference ${x.reference}` : null,
            x.chargesDeductedKes ? `Transfer charges of ${kes(x.chargesDeductedKes)} deducted, ${kes(x.receivedKes ?? x.amountKes - x.chargesDeductedKes)} sent to you` : null,
            x.rejectReason,
          ]
            .filter(Boolean)
            .join(' · ') || '—'}
        </span>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      srOnlyHeader: true,
      className: 'text-right',
      cell: (x) =>
        x.status === 'REQUESTED' ? (
          <Button
            size="sm"
            variant="outline"
            onClick={async () => {
              const r = await apiPost(`/wallet/withdrawals/${x.id}/cancel`, {});
              notify(r.ok ? 'Withdrawal cancelled. The money is available again.' : r.error || 'Not cancelled.', r.ok ? 'success' : 'error');
              void load();
            }}
          >
            Cancel
          </Button>
        ) : null,
    },
  ];

  return (
    <Guard allowed={['LISTER']}>
      <div className="space-y-5">
        <PageHeader
          title="Earnings and withdrawals"
          description={`Money guests paid through CribSpot for your stays. CribSpot holds it until ${releaseText}, keeps its fee and then makes it available to withdraw. Withdrawals carry no fee.`}
          actions={
            <Button variant="outline" onClick={downloadCsv} disabled={!w}>
              Download statement (CSV)
            </Button>
          }
        />
        {!w ? (
          err ? (
            <p className="text-sm text-red-700" role="alert">
              {err}
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              {Array.from({ length: 5 }, (_, i) => (
                <TileSkeleton key={i} />
              ))}
            </div>
          )
        ) : (
          <>
            <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5" aria-label="Balances" data-testid="earnings-tiles">
              <StatTile label="Available to withdraw" value={kes(w.tiles.availableKes)} hint={`Minimum ${kes(Math.max(1, w.minWithdrawalKes))}`} className="border-[#004AAD]" />
              <StatTile label="Pending" value={kes(w.tiles.pendingKes)} hint={`Released ${releaseText}`} />
              <StatTile label="In withdrawal" value={kes(w.tiles.inWithdrawalKes)} hint={lastRequest ? `Requested ${dayLabel(lastRequest.createdAt)}` : undefined} />
              <StatTile label="Paid out" value={kes(w.tiles.paidOutKes)} hint="Since you joined" />
              <StatTile label="CribSpot fees" value={kes(w.tiles.feesKes)} />
            </section>
            {w.tiles.debtKes > 0 ? (
              <p className="rounded-xl bg-[#FDECEC] p-3 text-sm text-[#B3261E]">You owe CribSpot {kes(w.tiles.debtKes)} from a refund decided after a stay. It is taken from your next earnings before you can withdraw.</p>
            ) : null}

            <WithdrawForm wallet={w} coolingOffHours={rules.payments.payoutCoolingOffHours} onDone={load} />

            <section aria-labelledby="bk" className="space-y-3">
              <h2 id="bk" className="text-base font-bold text-[#00214F]">
                Earnings by booking
              </h2>
              <DataTable
                caption="Earnings by booking"
                rows={bookings}
                columns={bookingCols}
                rowKey={(b) => b.id}
                filters={[
                  { value: 'all', label: 'All' },
                  { value: 'pending', label: 'Pending' },
                  { value: 'released', label: 'Available' },
                ]}
                filter={filter}
                onFilter={setFilter}
                empty={
                  <EmptyState
                    title={w.bookings.length ? 'No bookings here' : 'No paid bookings yet'}
                    text={w.bookings.length ? undefined : 'When you accept a request with "Pay now", the guest pays CribSpot and your earnings appear here.'}
                  />
                }
                footer={w.bookings.some((b) => b.pendingKes > 0) ? <span>Bookings in dispute stay pending until CribSpot decides.</span> : undefined}
              />
            </section>

            <section aria-labelledby="wds" className="space-y-3">
              <h2 id="wds" className="text-base font-bold text-[#00214F]">
                Withdrawals
              </h2>
              <DataTable caption="Your withdrawals" rows={w.withdrawals} columns={wdCols} rowKey={(x) => x.id} pageSize={10} empty={<EmptyState title="No withdrawals yet" />} />
            </section>
          </>
        )}
      </div>
    </Guard>
  );
}

function WithdrawForm({ wallet, coolingOffHours, onDone }: { wallet: Wallet; coolingOffHours: number; onDone: () => void }) {
  const [amount, setAmount] = useState(String(wallet.tiles.availableKes));
  const [methodId, setMethodId] = useState(wallet.payoutMethods[0]?.id ?? '');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(newAttemptKey);
  useEffect(() => {
    setAmount(String(wallet.tiles.availableKes));
    setMethodId((m) => (wallet.payoutMethods.some((x) => x.id === m) ? m : wallet.payoutMethods[0]?.id ?? ''));
  }, [wallet]);
  const n = Number(amount);
  const min = Math.max(1, wallet.minWithdrawalKes);
  const valid = wallet.canWithdraw && Number.isInteger(n) && n >= min && n <= wallet.tiles.availableKes && !!methodId && password.length > 0;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    setBusy(true);
    setErr(null);
    const r = await apiPost('/wallet/withdrawals', { amountKes: n, payoutMethodId: methodId, password }, { headers: { 'Idempotency-Key': attempt } });
    setBusy(false);
    if (!r.ok) return setErr(r.error || 'The withdrawal was not requested.');
    notify('Withdrawal requested. CribSpot will pay it and tell you when it is done.');
    setPassword('');
    setAttempt(newAttemptKey());
    onDone();
  };
  return (
    <FormSection id="wd" title="Request a withdrawal" description="You confirm with your password. When CribSpot sends the money, the reference appears under Withdrawals.">
      {!wallet.canWithdraw ? (
        <ul className="list-disc space-y-1 pl-5 text-sm text-[#5F6673]" data-testid="withdraw-blockers">
          {wallet.blockers.map((b) => (
            <li key={b}>
              {b}
              {/payout method/i.test(b) ? (
                <>
                  {' '}
                  <Link href="/dashboard/lister/payout-methods" className="text-[#004AAD] underline">
                    Payout methods
                  </Link>
                </>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      <form onSubmit={submit} className="grid gap-4 md:grid-cols-2">
        <div>
          <Label htmlFor="wd-amount">Amount (KES)</Label>
          <Input
            id="wd-amount"
            inputMode="numeric"
            value={amount}
            disabled={!wallet.canWithdraw}
            onChange={(e) => setAmount(e.target.value.replace(/[^0-9]/g, ''))}
            aria-invalid={amount !== '' && !(n >= min && n <= wallet.tiles.availableKes)}
            aria-describedby="wd-amount-hint"
          />
          <p id="wd-amount-hint" className="mt-1 text-xs text-[#5F6673]">
            Between {kes(min)} and {kes(wallet.tiles.availableKes)}.
          </p>
        </div>
        <div>
          <Label htmlFor="wd-method">Send to</Label>
          <select id="wd-method" className="h-10 w-full rounded-lg border border-input bg-white px-3 text-sm" value={methodId} disabled={!wallet.payoutMethods.length} onChange={(e) => setMethodId(e.target.value)}>
            {wallet.payoutMethods.map((m) => (
              <option key={m.id} value={m.id}>
                {m.display} · {m.accountName}
              </option>
            ))}
          </select>
          <p className="mt-1 text-xs text-[#5F6673]">
            Change it in{' '}
            <Link href="/dashboard/lister/payout-methods" className="text-[#004AAD] underline">
              Payout methods
            </Link>
            {coolingOffHours ? `. A new or changed payout method can be used after ${formatHours(coolingOffHours)}.` : '.'}
          </p>
        </div>
        <div>
          <Label htmlFor="wd-password">Your password</Label>
          <Input id="wd-password" type="password" autoComplete="current-password" value={password} disabled={!wallet.canWithdraw} onChange={(e) => setPassword(e.target.value)} />
        </div>
        <div className="flex items-end">
          <Button type="submit" disabled={!valid || busy}>
            {busy ? 'Requesting…' : `Request withdrawal of ${kes(n || 0)}`}
          </Button>
        </div>
        {err ? (
          <p className="text-sm text-red-700 md:col-span-2" role="alert">
            {err}
          </p>
        ) : null}
      </form>
    </FormSection>
  );
}
