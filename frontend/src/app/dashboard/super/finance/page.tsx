'use client';
// frontend/src/app/dashboard/super/finance/page.tsx — W6 (A-55, OD-6): the Finance overview. CribSpot revenue
// (packages, processing fees) is always shown apart from guest funds held for hosts and guests, with CSV exports.
import { useEffect, useState } from 'react';
import Link from 'next/link';
import RequirePermission from '@/components/super/RequirePermission';
import { apiGet } from '@/lib/api';
import { downloadAuthed } from '@/lib/download';
import { notify } from '@/lib/feedback';
import { kes } from '@/lib/format';
import { Button } from '@/components/ui/button';
import { Download } from 'lucide-react';
import { PageHeader, SectionCard, StatTile, TileSkeleton } from '@/components/dashboard/blocks';

type Summary = {
  revenue: { packagesKes: number; packagesSinceLedgerKes: number; feesKes: number; totalKes: number };
  expenses: { mpesaChargesKes: number };
  guestFunds: { heldKes: number; pendingHostKes: number; availableHostKes: number; inWithdrawalKes: number; refundsPayableKes: number; suspenseKes: number; feePendingKes: number; liabilitiesKes: number };
  cash: { guestFundsKes: number; operatingKes: number; tillKes: number };
  hostDebtKes: number;
  balanced: boolean;
};
const card = 'rounded-[18px] border border-[#E8EBF0] bg-white p-4 md:p-5';
const EXPORTS = [
  ['summary', 'Revenue and guest funds'],
  ['ledger', 'Ledger entries'],
  ['collections', 'Collections'],
  ['refunds', 'Refunds'],
  ['withdrawals', 'Withdrawals'],
] as const;

function Line({ k, v, strong }: { k: string; v: number; strong?: boolean }) {
  return (
    <div className="flex justify-between gap-3 py-1 text-sm">
      <dt className="text-[#5F6673]">{k}</dt>
      <dd className={strong ? 'font-bold' : 'font-medium'}>{kes(v)}</dd>
    </div>
  );
}

export default function FinancePage() {
  const [s, setS] = useState<Summary | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    apiGet<Summary>('/admin/finance/summary').then((r) => (r.ok && r.data ? setS(r.data) : setErr(r.error || 'The finance summary could not be loaded.')));
  }, []);
  return (
    <RequirePermission anyOf={['VIEW_LEDGER']}>
      <div className="space-y-5">
        <PageHeader
          title="Finance"
          description="CribSpot's own money is kept apart from guest money it holds for hosts. Guest funds are never revenue."
          actions={
            <>
              <Button variant="outline" asChild>
                <Link href="/dashboard/super/finance/ledger">Ledger</Link>
              </Button>
              <Button variant="outline" asChild>
                <Link href="/dashboard/super/finance/reconciliation">Daily reconciliation</Link>
              </Button>
            </>
          }
        />
        {!s ? (
          err ? (
            <p className="text-sm text-red-700" role="alert">
              {err}
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {Array.from({ length: 4 }, (_, i) => (
                <TileSkeleton key={i} />
              ))}
            </div>
          )
        ) : (
          <>
            {!s.balanced ? (
              <p className="rounded-xl bg-[#FDECEC] p-3 text-sm text-[#B3261E]" role="alert">
                The ledger does not balance: guest funds held differ from what is owed to hosts and guests. Open the Ledger and the daily reconciliation.
              </p>
            ) : (
              <p className="rounded-xl bg-[#E8F6EE] p-3 text-sm text-[#1D6B3E]">The ledger balances: guest funds held equal everything owed to hosts and guests.</p>
            )}
            <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Totals">
              <StatTile label="CribSpot revenue" value={kes(s.revenue.totalKes)} hint="Packages and processing fees" />
              <StatTile label="Guest funds held" value={kes(s.guestFunds.heldKes)} hint="Not revenue" />
              <StatTile label="In the M-PESA account" value={kes(s.cash.tillKes)} hint="Guest funds and operating cash" />
              <StatTile label="Hosts owe CribSpot" value={kes(s.hostDebtKes)} hint="From refunds decided after a stay" />
            </section>
            <div className="grid gap-5 lg:grid-cols-2">
              <section className={card} aria-labelledby="rev" data-testid="finance-revenue">
                <h2 id="rev" className="text-base font-bold text-[#00214F]">
                  CribSpot revenue
                </h2>
                <dl className="mt-2 divide-y divide-[#E8EBF0]">
                  <Line k="Package payments (all time)" v={s.revenue.packagesKes} />
                  <Line k="Processing fees earned" v={s.revenue.feesKes} />
                  <Line k="Total revenue" v={s.revenue.totalKes} strong />
                  <Line k="M-PESA charges paid by CribSpot" v={s.expenses.mpesaChargesKes} />
                </dl>
              </section>
              <section className={card} aria-labelledby="gf" data-testid="finance-guest-funds">
                <h2 id="gf" className="text-base font-bold text-[#00214F]">
                  Guest funds held (not revenue)
                </h2>
                <dl className="mt-2 divide-y divide-[#E8EBF0]">
                  <Line k="Held in total" v={s.guestFunds.heldKes} strong />
                  <Line k="Host earnings pending release" v={s.guestFunds.pendingHostKes} />
                  <Line k="Host earnings available" v={s.guestFunds.availableHostKes} />
                  <Line k="Withdrawals in progress" v={s.guestFunds.inWithdrawalKes} />
                  <Line k="Refunds owed to guests" v={s.guestFunds.refundsPayableKes} />
                  <Line k="Suspense (to refund)" v={s.guestFunds.suspenseKes} />
                  <Line k="Fees not yet earned" v={s.guestFunds.feePendingKes} />
                </dl>
              </section>
            </div>
            <SectionCard title="M-PESA account" id="mpesa-acc">
              <dl className="grid gap-x-6 sm:grid-cols-3">
                <Line k="Guest funds" v={s.cash.guestFundsKes} />
                <Line k="CribSpot operating cash" v={s.cash.operatingKes} />
                <Line k="Total in the account" v={s.cash.tillKes} strong />
              </dl>
              <p className="text-xs text-[#5F6673]">
                Operating cash counts package payments since pay now started (KES {s.revenue.packagesSinceLedgerKes.toLocaleString('en-KE')}) and fees; earlier package payments are in revenue above but not in this ledger. Hosts owe CribSpot {kes(s.hostDebtKes)}.
              </p>
            </SectionCard>
          </>
        )}
        <section aria-labelledby="exports" className="space-y-3">
          <h2 id="exports" className="text-base font-bold text-[#00214F]">
            Exports (CSV)
          </h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {EXPORTS.map(([kind, label]) => (
              <div key={kind} className={`${card} flex flex-col gap-3`}>
                <p className="font-semibold">{label}</p>
                <Button variant="outline" className="mt-auto" aria-label={`Download ${label} (CSV)`} onClick={async () => !(await downloadAuthed(`/admin/finance/export/${kind}.csv`, `cribspot-${kind}.csv`)) && notify('The export could not be downloaded.', 'error')}>
                  <Download className="mr-1 h-4 w-4" aria-hidden /> Download
                </Button>
              </div>
            ))}
          </div>
        </section>
      </div>
    </RequirePermission>
  );
}
