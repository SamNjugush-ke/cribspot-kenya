'use client';
import Link from 'next/link';
import { dateTimeLabel, kes, plural } from '@/lib/format';

import { useEffect, useMemo, useState } from 'react';
import { apiGet } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { DataTable, EmptyState, PageHeader, StatTile, StatusPill, TileSkeleton, type Column } from '@/components/dashboard/blocks';
import CheckoutDialog from '@/components/billing/CheckoutDialog';
import { PackageGrid } from '@/components/billing/PackageGrid';
import type { PackagePlan } from '@/lib/packages';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from '@/components/ui/dialog';

type Plan = {
  id: string;
  name: string;
  price: number;
  durationInDays: number;
  totalListings: number;
  featuredListings: number;
  scope?: 'RENTAL' | 'BNB' | 'MIXED' | null;
  stayListings?: number | null;
  stayFeatured?: number | null;
  isActive: boolean;
};

type Subscription = {
  id: string;
  userId: string;
  planId: string;
  startedAt: string;
  expiresAt: string;
  remainingListings: number;
  remainingFeatured: number;
  isActive: boolean;
  plan?: Plan;
};

type Payment = {
  id: string;
  amount: number;
  status: 'PENDING' | 'SUCCESS' | 'FAILED' | 'EXPIRED';
  provider: 'MPESA';
  externalRef?: string | null;
  createdAt: string;
  transactionCode?: string | null;
  plan: Plan;
};

type ActiveSnapshot = {
  subscriptions?: Subscription[];
  aggregate?: {
    activeCount: number;
    remainingListings: number;
    remainingFeatured: number;
    totalListings: number;
    totalFeatured: number;
    expiresAtSoonest?: string | null;
  };
  [k: string]: any;
};

function unwrapActiveSnapshot(json: any): ActiveSnapshot | null {
  if (!json) return null;
  if (json.active) return json.active as ActiveSnapshot;
  if (json.aggregate || json.subscriptions) return json as ActiveSnapshot;
  return null;
}

function safeDateStr(d?: string | null) {
  if (!d) return '—';
  return dateTimeLabel(d); // U-25/U-32: "22 Nov 2026, 11:42", Nairobi time
}

const PAY_STATUS: Record<string, string> = { SUCCESS: 'Paid', PENDING: 'Waiting for M-PESA', FAILED: 'Failed', EXPIRED: 'Expired' };
const PAY_TONE: Record<string, 'green' | 'amber' | 'red' | 'grey'> = { SUCCESS: 'green', PENDING: 'amber', FAILED: 'red', EXPIRED: 'grey' };

function daysLeft(expiresAt?: string | null) {
  if (!expiresAt) return null;
  const ms = new Date(expiresAt).getTime() - Date.now();
  if (!Number.isFinite(ms)) return null;
  return Math.ceil(ms / (1000 * 60 * 60 * 24));
}

function clampPct(n: number) {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, n));
}

function ProgressBar({ value }: { value: number }) {
  const pct = clampPct(value);
  return (
    <div className="h-2 w-full rounded-full bg-gray-100 overflow-hidden">
      <div className="h-2 rounded-full bg-[#004AAD]" style={{ width: `${pct}%` }} />
    </div>
  );
}

export default function BillingPage() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [activeSnap, setActiveSnap] = useState<ActiveSnapshot | null>(null);
  const [activeSubs, setActiveSubs] = useState<Subscription[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [loading, setLoading] = useState(true);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [selectedPlan, setSelectedPlan] = useState<Plan | null>(null);
  const [targetSubscriptionId, setTargetSubscriptionId] = useState<string | null>(null);

  const [extendPickerOpen, setExtendPickerOpen] = useState(false);
  const [extendSubId, setExtendSubId] = useState<string | null>(null);

  const hasPending = useMemo(() => payments.some((p) => p.status === 'PENDING'), [payments]);

  async function load() {
    setLoading(true);

    const [p0, p1, p2] = await Promise.all([
      apiGet<Plan[]>('/api/plans'),
      apiGet<any>('/api/subscriptions/me'),
      apiGet<Payment[]>('/api/payments/mine'),
    ]);

    setPlans(p0.json || []);
    setPayments(p2.json || []);

    const snap = unwrapActiveSnapshot(p1.json);
    setActiveSnap(snap);

    const subsRaw = Array.isArray(snap?.subscriptions) ? snap!.subscriptions : [];

    // keep only active-ish (either isActive or not expired)
    const now = Date.now();
    const subs = subsRaw.filter((s: any) => {
      const exp = s?.expiresAt ? new Date(s.expiresAt).getTime() : NaN;
      const notExpired = Number.isFinite(exp) ? exp > now : true;
      return (s?.isActive === true && notExpired) || (s?.isActive == null && notExpired);
    });

    // sort soonest expiry first (FIFO feel)
    subs.sort((a, b) => new Date(a.expiresAt).getTime() - new Date(b.expiresAt).getTime());

    setActiveSubs(subs);
    setLoading(false);
  }

  useEffect(() => {
    load();
  }, []);

  // Poll while there is a pending payment (lets the UI update after callback)
  useEffect(() => {
    if (!hasPending) return;
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [hasPending]);

  const activeCount = activeSubs.length;
  const perType = useMemo(
    () =>
      activeSubs.reduce(
        (t, s: any) => ({
          rental: t.rental + (s.plan?.scope === 'BNB' ? 0 : Number(s.remainingListings ?? 0)),
          rentalFeatured: t.rentalFeatured + (s.plan?.scope === 'BNB' ? 0 : Number(s.remainingFeatured ?? 0)),
          stay: t.stay + Number(s.remainingStayListings ?? 0),
          stayFeatured: t.stayFeatured + Number(s.remainingStayFeatured ?? 0),
        }),
        { rental: 0, rentalFeatured: 0, stay: 0, stayFeatured: 0 }
      ),
    [activeSubs]
  );
  /** U-25: a package can be extended only while it is on sale. */
  const planOnSale = (planId?: string | null) => plans.find((p) => p.id === planId) ?? null;
  const hasActive = activeCount > 0;

  const soonestExpiry = activeSnap?.aggregate?.expiresAtSoonest ?? activeSubs[0]?.expiresAt ?? null;
  const dLeft = daysLeft(soonestExpiry);
  const expiringSoon = typeof dLeft === 'number' && dLeft <= 7;

  function openPayForPlan(pl: Plan, subId?: string | null) {
    setSelectedPlan(pl);
    setTargetSubscriptionId(subId ?? null); // null => buy new; non-null => extend that subscription
    setDialogOpen(true);
  }

  function openExtendPicker() {
    const first = activeSubs.find((s) => planOnSale(s.planId));
    setExtendSubId(first?.id ?? null);
    setExtendPickerOpen(true);
  }

  function confirmExtend() {
    if (!extendSubId) return;

    const sub = activeSubs.find((s) => s.id === extendSubId);
    if (!sub) return;

    const pl = planOnSale(sub.planId);

    setExtendPickerOpen(false);
    if (pl) openPayForPlan(pl, sub.id);
  }

  const payCols: Column<Payment>[] = [
    { key: 'pkg', header: 'Package', cell: (p) => <span className="font-semibold">{p.plan?.name ?? '—'}</span> },
    { key: 'when', header: 'Date', cell: (p) => <span className="whitespace-nowrap">{dateTimeLabel(p.createdAt)}</span> },
    { key: 'amount', header: 'Amount', cell: (p) => kes(p.amount) },
    { key: 'receipt', header: 'M-PESA receipt', cell: (p) => p.transactionCode ?? (p.externalRef ? `Ref ${p.externalRef}` : '—') },
    { key: 'status', header: 'Status', cell: (p) => <StatusPill tone={PAY_TONE[p.status] ?? 'grey'}>{PAY_STATUS[p.status] ?? p.status}</StatusPill> },
  ];
  const scrollToPlans = () => document.getElementById('plans-grid')?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  return (
    <section className="space-y-5">
      <PageHeader
        title="Packages and billing"
        description="Your packages for publishing and featuring rentals and BnB stays, and your payments to CribSpot. Your earnings from bookings are under Earnings and withdrawals."
        actions={
          !hasActive ? (
            <Button onClick={scrollToPlans}>Get a package</Button>
          ) : (
            <Button onClick={openExtendPicker}>Extend a package</Button>
          )
        }
      />

      {loading ? (
        <div className="grid gap-3 sm:grid-cols-3">
          {Array.from({ length: 3 }, (_, i) => (
            <TileSkeleton key={i} />
          ))}
        </div>
      ) : !hasActive ? (
        <EmptyState title="No active package" text="Buy a package below to publish and feature your rentals or BnB stays." action={<Button onClick={scrollToPlans}>View packages</Button>} />
      ) : (
        <section className="grid gap-3 sm:grid-cols-3" aria-label="Summary">
          <StatTile label="Active packages" value={String(activeCount)} hint={`Soonest expiry ${safeDateStr(soonestExpiry)}${typeof dLeft === 'number' ? ` (${dLeft} days)` : ''}`} className={expiringSoon ? 'border-[#E8B04B]' : undefined} />
          {/* U-25: per type, summed from the running packages below — never a mixed total. */}
          <StatTile label="Rentals left to publish" value={String(perType.rental)} hint={`Featured rentals left: ${perType.rentalFeatured}`} />
          <StatTile label="BnB stays left to publish" value={String(perType.stay)} hint={`Featured stays left: ${perType.stayFeatured}`} />
        </section>
      )}

      {hasActive ? (
        <section aria-labelledby="running" className="space-y-3">
          <h2 id="running" className="text-base font-bold text-[#00214F]">
            Running packages
          </h2>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {activeSubs.map((s) => {
              const plan = s.plan;
              const dl = daysLeft(s.expiresAt);
              const soon = typeof dl === 'number' && dl <= 7;
              const st = s as Subscription & { remainingStayListings?: number; remainingStayFeatured?: number };
              const meters: [string, number, number][] = [
                ...(plan?.scope !== 'BNB'
                  ? ([
                      ['Rental listings', s.remainingListings ?? 0, plan?.totalListings ?? 0],
                      ['Featured rentals', s.remainingFeatured ?? 0, plan?.featuredListings ?? 0],
                    ] as [string, number, number][])
                  : []),
                ...(plan?.stayListings || st.remainingStayListings
                  ? ([
                      ['BnB stays', st.remainingStayListings ?? 0, plan?.stayListings ?? 0],
                      ['Featured stays', st.remainingStayFeatured ?? 0, plan?.stayFeatured ?? 0],
                    ] as [string, number, number][])
                  : []),
              ];
              return (
                <article key={s.id} className={`flex flex-col gap-3 rounded-[18px] border bg-white p-4 md:p-5 ${soon ? 'border-[#E8B04B]' : 'border-[#E8EBF0]'}`} aria-labelledby={`pkg-${s.id}`}>
                  <div className="flex items-start justify-between gap-3">
                    <h3 id={`pkg-${s.id}`} className="truncate font-bold text-[#00214F]">
                      {plan?.name ?? 'Package'}
                    </h3>
                    <StatusPill tone={soon ? 'amber' : 'green'}>{soon ? `Expires in ${plural(dl ?? 0, 'day')}` : 'Active'}</StatusPill>
                  </div>
                  <p className="text-sm text-[#5F6673]">
                    {plan?.scope === 'BNB' ? 'BnB Stays' : plan?.scope === 'MIXED' ? 'Rentals and BnB Stays' : 'Rentals'} · expires {safeDateStr(s.expiresAt)}
                  </p>
                  <div className="space-y-2">
                    {meters.map(([label, left, total]) => (
                      <div key={label} className="space-y-1">
                        <div className="flex items-center justify-between text-sm">
                          <span>{label}</span>
                          <span>
                            <b>{left}</b> left{total ? <span className="text-xs text-[#5F6673]"> of {total}</span> : null}
                          </span>
                        </div>
                        <ProgressBar value={total > 0 ? ((total - left) / total) * 100 : 0} />
                      </div>
                    ))}
                  </div>
                  <div className="mt-auto flex flex-wrap gap-2 pt-1">
                    {planOnSale(s.planId) ? (
                      <Button onClick={() => openPayForPlan(planOnSale(s.planId)!, s.id)}>Extend this package</Button>
                    ) : (
                      <p className="text-xs text-[#5F6673]">This package is no longer on sale, so it cannot be extended. Buy a current package below.</p>
                    )}
                    <Button variant="outline" asChild>
                      <Link href={plan?.scope === 'BNB' ? '/dashboard/lister/stays/new' : '/dashboard/lister/list'}>{plan?.scope === 'BNB' ? 'Add a stay' : 'Add a rental'}</Link>
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      ) : null}

      {/* Packages by type (§16.6 UI): Rental | BnB Stays | Mixed. Buying and extending are unchanged. */}
      <section id="plans-grid" aria-labelledby="plans-h" className="space-y-3">
        <h2 id="plans-h" className="text-base font-bold text-[#00214F]">
          Packages
        </h2>
        <PackageGrid
          plans={plans.filter((pl) => pl.isActive) as (Plan & PackagePlan)[]}
          badge={(pl) => (activeSubs.some((s) => s.planId === pl.id) ? <StatusPill tone="green">Active</StatusPill> : null)}
          action={(pl) =>
            activeSubs.some((s) => s.planId === pl.id) ? (
              <p className="text-sm text-[#5F6673]">
                You already have this package. Use <b>Extend this package</b> under Running packages.
              </p>
            ) : (
              <Button className="w-full" onClick={() => openPayForPlan(pl, null)}>
                Buy this package
              </Button>
            )
          }
        />
      </section>

      <section aria-labelledby="pay-h" className="space-y-3">
        <h2 id="pay-h" className="text-base font-bold text-[#00214F]">
          Payments
        </h2>
        <DataTable caption="Your payments to CribSpot" rows={payments} columns={payCols} rowKey={(p) => p.id} pageSize={10} loading={loading} empty={<EmptyState title="No payments yet" />} />
      </section>

      {/* Extend picker */}
      <Dialog open={extendPickerOpen} onOpenChange={setExtendPickerOpen}>
        <DialogContent className="sm:max-w-[520px]">
          <DialogHeader>
            <DialogTitle>Extend a package</DialogTitle>
            <DialogDescription>
              Choose which running package you want to extend (adds quotas and extends time on that package).
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2">
            {activeSubs.filter((s) => planOnSale(s.planId)).map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setExtendSubId(s.id)}
                className={`w-full text-left rounded-xl border p-3 hover:bg-gray-50 ${
                  extendSubId === s.id ? 'border-[#004AAD] bg-[#004AAD]/5' : ''
                }`}
              >
                <div className="font-medium">{s.plan?.name ?? 'Package'}</div>
                <div className="text-xs text-[#5F6673]">Expires: {safeDateStr(s.expiresAt)}</div>
              </button>
            ))}
          </div>

          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={() => setExtendPickerOpen(false)}>
              Cancel
            </Button>
            <Button onClick={confirmExtend} disabled={!extendSubId}>
              Continue to payment
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Checkout */}
      <CheckoutDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        plan={selectedPlan}
        targetSubscriptionId={targetSubscriptionId}
        onSuccess={() => load()}
      />
    </section>
  );
}