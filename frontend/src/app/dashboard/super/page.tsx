'use client';
// frontend/src/app/dashboard/super/page.tsx — the console overview for super admins and admins (W4-B6; rebuilt to
// the approved design in W7e, A-65, boards DashAdmin and DashAdminLimited). Revenue is always shown apart from
// guest funds held for hosts (OD-6). Each tile and work queue appears only for an area the user may open, and
// reads only the existing endpoint behind that area: /analytics/summary (VIEW_ANALYTICS, the page's own guard),
// /admin/finance/summary (VIEW_LEDGER), /admin/stay-disputes (RESOLVE_RESERVATION_DISPUTES),
// /admin/finance/refunds (PROCESS_REFUNDS), /admin/finance/withdrawals and payout-name-checks (PROCESS_PAYOUTS),
// /support/tickets (staff), /audit (VIEW_SYSTEM_LOGS).
import Link from 'next/link';
import { useEffect, useState } from 'react';
import RequirePermission from '@/components/super/RequirePermission';
import { usePermissions } from '@/components/super/PermissionsProvider';
import { apiGet } from '@/lib/api';
import { adminFetch } from '@/lib/adminFetch';
import { dateTimeLabel, kes } from '@/lib/format';
import { useSessionUser } from '@/lib/session';
import { useBnbEnabled } from '@/lib/hostStays';
import { SupportAPI } from '@/components/messages/api';
import { PageHeader, QueueTile, SectionCard, SectionSkeleton, StatTile, Timeline, TileSkeleton, type Tone } from '@/components/dashboard/blocks';

type Summary = {
  users?: { total: number; managed?: number; listers?: number; renters?: number };
  listings?: { published?: number; drafts?: number; needsAttention?: number; total: number };
  revenue?: { packagesKes: number; feesKes: number; totalKes: number };
  guestFunds?: { heldKes: number };
  subscriptions?: { active: number; expiringSoon?: number };
  audit?: { last24h: number };
};
type Finance = { guestFunds: { heldKes: number; pendingHostKes: number; availableHostKes: number; inWithdrawalKes: number; refundsPayableKes: number }; balanced: boolean };
type Audit = { id: string; action: string; createdAt: string; actor?: { name?: string | null; email?: string } | null };

const AUDIT_TONE = (a: string): Tone => (/FAIL|BAN|SUSPEND|DISPUTE/.test(a) ? 'red' : /PAYMENT|PAID|RECEIVED|RELEASE/.test(a) ? 'green' : /RULES|SETTING|FEE/.test(a) ? 'amber' : 'blue');
const words = (a: string) => a.charAt(0) + a.slice(1).toLowerCase().replace(/_/g, ' ');

export default function SuperOverview() {
  return (
    <RequirePermission anyOf={['VIEW_ANALYTICS']}>
      <Overview />
    </RequirePermission>
  );
}

function Overview() {
  const user = useSessionUser();
  const { permissions, role } = usePermissions();
  const bnb = useBnbEnabled() === true;
  const isSuper = role === 'SUPER_ADMIN';
  const can = (p: string) => isSuper || permissions.includes('*' as never) || permissions.includes(p as never);

  const [summary, setSummary] = useState<Summary | null>(null);
  const [finance, setFinance] = useState<Finance | null>(null);
  const [queues, setQueues] = useState<{ disputes?: number; refunds?: { n: number; kes: number }; withdrawals?: { n: number; kes: number }; nameChecks?: number; tickets?: number }>({});
  const [audit, setAudit] = useState<Audit[] | null>(null);

  useEffect(() => {
    adminFetch<Summary>('/api/analytics/summary').then(setSummary).catch(() => setSummary({}));
    if (can('VIEW_LEDGER')) apiGet<Finance>('/admin/finance/summary').then((r) => r.ok && r.data && setFinance(r.data));
    if (bnb && can('RESOLVE_RESERVATION_DISPUTES')) apiGet<unknown[]>('/admin/stay-disputes', { params: { status: 'OPEN' } }).then((r) => r.ok && Array.isArray(r.data) && setQueues((q) => ({ ...q, disputes: r.data!.length })));
    if (can('PROCESS_REFUNDS'))
      apiGet<{ amountKes?: number }[]>('/admin/finance/refunds?status=DUE').then((r) => r.ok && Array.isArray(r.data) && setQueues((q) => ({ ...q, refunds: { n: r.data!.length, kes: r.data!.reduce((s, x) => s + (x.amountKes ?? 0), 0) } })));
    if (can('PROCESS_PAYOUTS')) {
      apiGet<{ amountKes?: number }[]>('/admin/finance/withdrawals?status=REQUESTED').then((r) => r.ok && Array.isArray(r.data) && setQueues((q) => ({ ...q, withdrawals: { n: r.data!.length, kes: r.data!.reduce((s, x) => s + (x.amountKes ?? 0), 0) } })));
      apiGet<unknown[]>('/admin/finance/payout-name-checks').then((r) => r.ok && Array.isArray(r.data) && setQueues((q) => ({ ...q, nameChecks: r.data!.length })));
    }
    SupportAPI.listTickets({ status: 'OPEN' })
      .then((t) => setQueues((q) => ({ ...q, tickets: Array.isArray(t) ? t.length : 0 })))
      .catch(() => undefined);
    if (can('VIEW_SYSTEM_LOGS'))
      adminFetch<{ items?: Audit[] } | Audit[]>('/api/audit?limit=6')
        .then((d) => setAudit((Array.isArray(d) ? d : d?.items ?? []).slice(0, 6)))
        .catch(() => setAudit([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once the permissions are known
  }, [permissions.length, role, bnb]);

  const firstName = (user?.name || '').split(' ')[0];
  const today = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Nairobi' });
  const gf = finance?.guestFunds;
  const q = queues;

  return (
    <>
      <PageHeader
        title={firstName ? `Today at CribSpot, ${firstName}` : 'Today at CribSpot'}
        description={isSuper ? `${today}. You see everything as super admin.` : `${today}. Your access is set by the super admin.`}
      />
      <div className="flex flex-col gap-5">
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <SectionCard title="CribSpot revenue" href={can('VIEW_LEDGER') ? '/dashboard/super/finance' : undefined} linkLabel="Finance" id="con-rev">
            {!summary ? (
              <SectionSkeleton lines={1} />
            ) : (
              <>
                <strong className="dash-display text-[32px] leading-none">{kes(summary.revenue?.totalKes ?? 0)}</strong>
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="rounded-xl bg-[#F8FAFD] px-3 py-2.5">
                    <div className="text-xs font-semibold text-[#5F6673]">Package sales</div>
                    <div className="font-bold">{kes(summary.revenue?.packagesKes ?? 0)}</div>
                  </div>
                  <div className="rounded-xl bg-[#F8FAFD] px-3 py-2.5">
                    <div className="text-xs font-semibold text-[#5F6673]">Processing fees</div>
                    <div className="font-bold">{kes(summary.revenue?.feesKes ?? 0)}</div>
                  </div>
                </div>
              </>
            )}
          </SectionCard>
          <SectionCard title="Guest funds held for hosts" href={can('VIEW_LEDGER') ? '/dashboard/super/finance/ledger' : undefined} linkLabel="Ledger" id="con-funds">
            {!summary ? (
              <SectionSkeleton lines={1} />
            ) : (
              <>
                <strong className="dash-display text-[32px] leading-none">{kes(gf?.heldKes ?? summary.guestFunds?.heldKes ?? 0)}</strong>
                {gf ? (
                  <div className="grid grid-cols-3 gap-2.5">
                    {[
                      ['Pending', gf.pendingHostKes],
                      ['Available', gf.availableHostKes + gf.inWithdrawalKes],
                      ['Refunds owed', gf.refundsPayableKes],
                    ].map(([k, v]) => (
                      <div key={k as string} className="rounded-xl bg-[#F8FAFD] px-3 py-2.5">
                        <div className="text-xs font-semibold text-[#5F6673]">{k}</div>
                        <div className="font-bold">{kes(v as number)}</div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <span className="text-sm text-[#5F6673]">Not CribSpot revenue: money held until stays release or refunds are sent.</span>
                )}
              </>
            )}
          </SectionCard>
        </div>

        {q.disputes !== undefined || q.refunds || q.withdrawals || q.nameChecks !== undefined || q.tickets !== undefined ? (
          <SectionCard title="Work queues" id="con-queues">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
              {q.disputes !== undefined ? <QueueTile count={q.disputes} label={q.disputes === 1 ? 'Dispute to decide' : 'Disputes to decide'} href="/dashboard/super/bnb/disputes" tone={q.disputes ? 'red' : 'plain'} /> : null}
              {q.refunds ? <QueueTile count={q.refunds.n} label="Refunds to send" hint={q.refunds.n ? `${kes(q.refunds.kes)} in total` : undefined} href="/dashboard/super/finance/refunds" tone={q.refunds.n ? 'amber' : 'plain'} /> : null}
              {q.withdrawals ? <QueueTile count={q.withdrawals.n} label="Withdrawals to pay" hint={q.withdrawals.n ? `${kes(q.withdrawals.kes)} in total` : undefined} href="/dashboard/super/finance/withdrawals" tone={q.withdrawals.n ? 'amber' : 'plain'} /> : null}
              {q.nameChecks !== undefined ? <QueueTile count={q.nameChecks} label="Payout name checks" href="/dashboard/super/finance/withdrawals" /> : null}
              {q.tickets !== undefined ? <QueueTile count={q.tickets} label="Support tickets" href="/dashboard/messages/support" tone={q.tickets ? 'amber' : 'plain'} /> : null}
            </div>
          </SectionCard>
        ) : null}

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1.3fr_1fr]">
          {can('VIEW_SYSTEM_LOGS') ? (
            <SectionCard title="Recent activity" href="/dashboard/super/audit" linkLabel="Audit log" id="con-audit">
              {!audit ? (
                <SectionSkeleton lines={4} />
              ) : audit.length ? (
                <Timeline items={audit.map((a) => ({ text: `${words(a.action)}${a.actor?.name || a.actor?.email ? ` by ${a.actor?.name || a.actor?.email}` : ''}.`, when: dateTimeLabel(a.createdAt), tone: AUDIT_TONE(a.action) }))} />
              ) : (
                <p className="text-sm text-[#5F6673]">No activity recorded yet.</p>
              )}
            </SectionCard>
          ) : null}
          <SectionCard title="Marketplace" href="/dashboard/super/analytics" linkLabel="Analytics" id="con-market">
            {!summary ? (
              <div className="grid grid-cols-2 gap-3">
                <TileSkeleton />
                <TileSkeleton />
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <StatTile label="Users (not staff)" value={summary.users?.managed ?? summary.users?.total ?? 0} hint={`${summary.users?.listers ?? 0} listers, ${summary.users?.renters ?? 0} customers`} href={can('MANAGE_USERS') ? '/dashboard/super/users' : undefined} />
                <StatTile label="Published rentals" value={summary.listings?.published ?? 0} hint={`${summary.listings?.needsAttention ?? 0} not live`} href={can('APPROVE_LISTINGS') ? '/dashboard/super/listings' : undefined} />
                <StatTile label="Packages running" value={summary.subscriptions?.active ?? 0} hint={summary.subscriptions?.expiringSoon ? `${summary.subscriptions.expiringSoon} ending soon` : undefined} href={can('VIEW_QUOTA_DASHBOARDS') ? '/dashboard/super/subscriptions' : undefined} />
                <StatTile label="BnB Stays" value={bnb ? 'On' : 'Off'} hint="Bookings open to guests" href={bnb || isSuper ? '/dashboard/super/bnb' : undefined} />
              </div>
            )}
            {finance && !finance.balanced ? (
              <p role="alert" className="rounded-xl bg-[#FDECEC] px-3 py-2 text-sm font-semibold text-[#B3261E]">
                The ledger check does not balance. Open <Link href="/dashboard/super/finance/reconciliation" className="underline">Daily reconciliation</Link>.
              </p>
            ) : null}
          </SectionCard>
        </div>
      </div>
    </>
  );
}
