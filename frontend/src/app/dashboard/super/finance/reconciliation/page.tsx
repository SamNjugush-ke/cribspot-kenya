'use client';
// frontend/src/app/dashboard/super/finance/reconciliation/page.tsx — W6 (spec §4): daily reconciliation. For a day:
// collected − refunded − paid out − fee revenue (± other transfers) = change in guest funds held. The admin types the
// M-PESA statement balance and sees the difference from what the ledger says is in the account (1100 + 1200).
import { useEffect, useState } from 'react';
import RequirePermission from '@/components/super/RequirePermission';
import { apiGet } from '@/lib/api';
import Link from 'next/link';
import { dayLabel, kes } from '@/lib/format';
import { Button } from '@/components/ui/button';
import { PageHeader, SectionSkeleton } from '@/components/dashboard/blocks';
import { todayNairobi } from '@/lib/stays';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

type Rec = { date: string; openingHeldKes: number; collectedKes: number; refundedKes: number; paidOutKes: number; feeRevenueKes: number; otherTransfersKes: number; closingHeldKes: number; operatingCashKes: number; tillKes: number; invariant: { ok: boolean; issues: string[] } };

function Row({ k, v, sign, strong }: { k: string; v: number; sign?: '+' | '−'; strong?: boolean }) {
  return (
    <div className={`flex justify-between gap-3 py-1.5 text-sm ${strong ? 'border-t border-[#E8EBF0] font-bold' : ''}`}>
      <dt>{k}</dt>
      <dd>
        {sign ?? ''} {kes(v)}
      </dd>
    </div>
  );
}

export default function ReconciliationPage() {
  const [date, setDate] = useState(todayNairobi());
  const [r, setR] = useState<Rec | null>(null);
  const [statement, setStatement] = useState('');
  useEffect(() => {
    setR(null);
    apiGet<Rec>(`/admin/finance/reconciliation?date=${date}`).then((x) => setR(x.ok && x.data ? x.data : null));
  }, [date]);
  const diff = statement === '' || !r ? null : Number(statement) - r.tillKes;
  return (
    <RequirePermission anyOf={['VIEW_LEDGER']}>
      <div className="space-y-5">
        <PageHeader
          title="Daily reconciliation"
          description="Check each day that the guest money CribSpot holds adds up, and that the ledger matches the M-PESA statement."
          actions={
            <Button variant="outline" asChild>
              <Link href="/dashboard/super/finance/ledger">Ledger</Link>
            </Button>
          }
        />
        <div className="max-w-xs">
          <Label htmlFor="rc-date">Day</Label>
          <Input id="rc-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        {!r ? (
          <div className="grid gap-5 lg:grid-cols-2"><SectionSkeleton /><SectionSkeleton /></div>
        ) : (
          <div className="grid gap-5 lg:grid-cols-2">
            <section className="flex flex-col gap-3 rounded-[18px] border border-[#E8EBF0] bg-white p-5" data-testid="reconciliation" aria-labelledby="rc-held">
              <h2 id="rc-held" className="text-base font-bold text-[#00214F]">Guest funds held, {dayLabel(date)}</h2>
              <dl className="mt-2">
                <Row k="Held at the start of the day" v={r.openingHeldKes} />
                <Row k="Collected from guests" v={r.collectedKes} sign="+" />
                <Row k="Refunded to guests" v={r.refundedKes} sign="−" />
                <Row k="Paid out to hosts" v={r.paidOutKes} sign="−" />
                <Row k="Fees moved to CribSpot revenue" v={r.feeRevenueKes} sign="−" />
                {r.otherTransfersKes ? <Row k="Other transfers (host debt, fee returns)" v={r.otherTransfersKes} sign={r.otherTransfersKes > 0 ? '+' : '−'} /> : null}
                <Row k="Held at the end of the day" v={r.closingHeldKes} strong />
              </dl>
              <p className={`rounded-xl p-3 text-sm ${r.invariant.ok ? 'bg-[#E8F6EE] text-[#1D6B3E]' : 'bg-[#FDECEC] text-[#B3261E]'}`}>{r.invariant.ok ? 'The ledger balances: guest funds held equal what is owed to hosts and guests.' : `The ledger check found problems: ${r.invariant.issues.join(' ')}`}</p>
            </section>
            <section className="flex flex-col gap-3 rounded-[18px] border border-[#E8EBF0] bg-white p-5" aria-labelledby="rc-stmt">
              <h2 id="rc-stmt" className="text-base font-bold text-[#00214F]">M-PESA statement</h2>
              <dl className="mt-2">
                <Row k="Guest funds held" v={r.closingHeldKes} />
                <Row k="CribSpot operating cash" v={r.operatingCashKes} />
                <Row k="The ledger says the account holds" v={r.tillKes} strong />
              </dl>
              <Label htmlFor="rc-statement" className="mt-3 block">
                Balance on the M-PESA statement at the end of the day (KES)
              </Label>
              <Input id="rc-statement" inputMode="numeric" value={statement} onChange={(e) => setStatement(e.target.value.replace(/[^0-9]/g, ''))} />
              {diff !== null ? (
                <p className={`rounded-xl p-3 text-sm font-medium ${diff === 0 ? 'bg-[#E8F6EE] text-[#1D6B3E]' : 'bg-[#FDECEC] text-[#B3261E]'}`} data-testid="statement-difference" aria-live="polite">
                  {diff === 0 ? 'Matches. The statement equals the ledger; no difference.' : `Difference: ${diff > 0 ? '+' : '−'} ${kes(Math.abs(diff))} (statement ${diff > 0 ? 'above' : 'below'} the ledger). Check for payments not yet recorded.`}
                </p>
              ) : null}
              <p className="mt-2 text-xs text-[#5F6673]">Package payments made before pay now started are not in the ledger&apos;s operating cash.</p>
            </section>
          </div>
        )}
      </div>
    </RequirePermission>
  );
}
