'use client';
// frontend/src/app/dashboard/lister/page.tsx — lister / host overview (W4-B5; rebuilt to the approved design in
// W7e, A-65, board DashHost): greeting with what needs the host today, tiles, "Needs your answer" (booking
// requests, refunds to record) and upcoming check-ins with the payment timing the host chose, the earnings card,
// allowance meters per type, and the listings table (rentals and stays). Data, unchanged: GET /properties/mine,
// /me/allowances, /properties/mine/contact-reveals, /host/stays and /host/reservations (BnB only), /wallet (card).
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { apiGet } from '@/lib/api';
import { getMyAllowances, getMyLeads, type ListerLeads, type MyAllowances } from '@/lib/api/client';
import { dateLabel, dayLabel, kes, plural } from '@/lib/format';
import { useBnbEnabled, type HostStay } from '@/lib/hostStays';
import type { Reservation } from '@/lib/reservations';
import { todayNairobi } from '@/lib/stays';
import { useSessionUser } from '@/lib/session';
import { EarningsCard } from '@/components/host/EarningsCard';
import { Deadline } from '@/components/reservations/ReservationBits';
import { Button } from '@/components/ui/button';
import { DataTable, EmptyState, PageHeader, SectionCard, SectionSkeleton, StatTile, StatusPill, TileSkeleton, type Tone } from '@/components/dashboard/blocks';
import { ReservationPill, paymentLine } from '@/components/dashboard/ReservationPill';

type Property = { id: string; title: string; status: 'DRAFT' | 'PUBLISHED' | 'UNPUBLISHED' | 'ARCHIVED'; featured: boolean; createdAt: string; units?: { rent: number }[] };
type ListingCounts = { total: number; PUBLISHED: number; DRAFT: number; UNPUBLISHED: number; featured: number };
type Row = { id: string; href: string; name: string; kind: 'Rental' | 'Stay'; status: string; tone: Tone; price: string; activity: string };

const LISTING_TONE: Record<string, Tone> = { PUBLISHED: 'green', DRAFT: 'grey', UNPUBLISHED: 'amber', SUSPENDED: 'red', ARCHIVED: 'grey' };
const LISTING_WORD: Record<string, string> = { PUBLISHED: 'Live', DRAFT: 'Draft', UNPUBLISHED: 'Unpublished', SUSPENDED: 'Suspended', ARCHIVED: 'Archived' };

function Meter({ label, used, granted }: { label: string; used: number; granted: number }) {
  const pct = granted ? Math.min(100, Math.round((used / granted) * 100)) : 0;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex justify-between gap-2 text-sm">
        <span className="font-semibold">{label}</span>
        <span className="text-[#5F6673]">
          {used} of {granted} used
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-[#EEF1F5]" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={granted} aria-valuenow={used}>
        <div className={`h-full rounded-full ${pct >= 90 ? 'bg-[#D62828]' : 'bg-[#004AAD]'}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export default function ListerDashboardHome() {
  const user = useSessionUser();
  const bnb = useBnbEnabled() === true;
  const [props, setProps] = useState<Property[] | null>(null);
  const [counts, setCounts] = useState<ListingCounts | null>(null);
  const [leads, setLeads] = useState<ListerLeads | null>(null);
  const [allowances, setAllowances] = useState<MyAllowances | null>(null);
  const [stays, setStays] = useState<HostStay[] | null>(null);
  const [res, setRes] = useState<Reservation[] | null>(null);
  const [filter, setFilter] = useState('all');

  useEffect(() => {
    apiGet<{ items: Property[]; counts?: ListingCounts }>('/properties/mine', { params: { limit: 50 } }).then((r) => {
      setProps(r.ok ? r.data?.items ?? [] : []);
      if (r.ok && r.data?.counts) setCounts(r.data.counts);
    });
    getMyLeads().then(setLeads);
    getMyAllowances().then(setAllowances);
  }, []);
  useEffect(() => {
    if (!bnb) return;
    apiGet<HostStay[]>('/host/stays').then((r) => setStays(r.ok && Array.isArray(r.data) ? r.data : []));
    apiGet<Reservation[]>('/host/reservations').then((r) => setRes(r.ok && Array.isArray(r.data) ? r.data : []));
  }, [bnb]);

  const today = todayNairobi();
  const toAnswer = (res ?? []).filter((r) => r.status === 'REQUESTED' || (r.status === 'PAYMENT_SUBMITTED' && !r.payNow?.collectedViaCribSpot));
  const refundsToRecord = (res ?? []).filter((r) => r.status === 'CANCELLATION_REFUND_PENDING' && !r.cancellation?.reversalReference && !r.payNow?.collectedViaCribSpot);
  const arrivals = (res ?? []).filter((r) => r.status === 'CONFIRMED' && r.checkIn >= today).sort((a, b) => a.checkIn.localeCompare(b.checkIn)).slice(0, 4);
  const needs = toAnswer.length + refundsToRecord.length;
  const firstName = (user?.name || '').split(' ')[0];

  const meters = useMemo(() => {
    const sum = (k: 'listings' | 'featured' | 'stayListings' | 'stayFeatured') =>
      (allowances?.packages ?? []).reduce((a, p) => ({ used: a.used + (p.allowances[k]?.inUse ?? 0), granted: a.granted + (p.allowances[k]?.inUse ?? 0) + (p.allowances[k]?.remaining ?? 0) }), { used: 0, granted: 0 });
    return [
      { label: 'Rental listings', ...sum('listings') },
      { label: 'Featured rentals', ...sum('featured') },
      ...(bnb ? [{ label: 'BnB stays', ...sum('stayListings') }, { label: 'Featured stays', ...sum('stayFeatured') }] : []),
    ].filter((m) => m.granted > 0);
  }, [allowances, bnb]);
  const soonest = allowances?.packages?.[0];

  const rows: Row[] = useMemo(() => {
    const since = Date.now() - 30 * 86_400_000;
    const leadsBy = new Map((leads?.byListing ?? []).map((l) => [l.propertyId, l.total]));
    const rentals: Row[] = (props ?? []).map((p) => {
      const min = (p.units ?? []).map((u) => Number(u.rent)).filter((n) => n > 0);
      return {
        id: `r-${p.id}`,
        href: '/dashboard/lister/listings',
        name: p.title,
        kind: 'Rental',
        status: LISTING_WORD[p.status] ?? p.status,
        tone: LISTING_TONE[p.status] ?? 'grey',
        price: min.length ? `${kes(Math.min(...min))} a month` : '—',
        activity: `${leadsBy.get(p.id) ?? 0} contact reveals`,
      };
    });
    const stayRows: Row[] = (stays ?? []).map((s) => ({
      id: `s-${s.id}`,
      href: `/dashboard/lister/stays/${s.id}`,
      name: s.title,
      kind: 'Stay',
      status: LISTING_WORD[s.status] ?? s.status,
      tone: LISTING_TONE[s.status] ?? 'grey',
      price: `${kes(s.nightlyPriceKes)} a night`,
      activity: plural((res ?? []).filter((r) => r.listing.id === s.id && new Date(r.createdAt).getTime() >= since).length, 'booking'),
    }));
    return filter === 'rentals' ? rentals : filter === 'stays' ? stayRows : [...rentals, ...stayRows];
  }, [props, stays, res, leads, filter]);

  const loading = props === null;
  return (
    <section>
      <PageHeader
        title={firstName ? `Hello, ${firstName}` : 'Your overview'}
        description={bnb && res ? (needs ? `${plural(needs, 'thing')} need${needs === 1 ? 's' : ''} you today.` : 'Nothing needs you right now.') : 'Your rentals, packages and what to do next.'}
        actions={
          <>
            <Button variant="outline" asChild>
              <Link href="/dashboard/lister/list">Add a rental</Link>
            </Button>
            {bnb ? (
              <Button asChild>
                <Link href="/dashboard/lister/stays/new">Add a stay</Link>
              </Button>
            ) : null}
          </>
        }
      />
      <div className="flex flex-col gap-5">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {loading ? (
            Array.from({ length: 4 }, (_, i) => <TileSkeleton key={i} />)
          ) : (
            <>
              <StatTile label="Live rentals" value={counts?.PUBLISHED ?? (props ?? []).filter((p) => p.status === 'PUBLISHED').length} hint={`${counts?.DRAFT ?? 0} drafts, ${counts?.UNPUBLISHED ?? 0} unpublished`} href="/dashboard/lister/listings" />
              <StatTile label="Contact reveals" value={leads?.total ?? '—'} hint={leads ? `${leads.last30Days} in the last 30 days` : 'People who viewed your phone or email'} href="/dashboard/messages/leads" />
              {bnb ? <StatTile label="Live stays" value={stays ? stays.filter((s) => s.status === 'PUBLISHED').length : '…'} hint={stays ? `${stays.length} in total` : undefined} href="/dashboard/lister/stays" /> : <StatTile label="Featured rentals" value={counts?.featured ?? 0} href="/dashboard/lister/listings" />}
              {bnb ? <StatTile label="To answer" value={res ? toAnswer.length : '…'} hint="Booking requests and payments to confirm" href="/dashboard/lister/reservations" /> : <StatTile label="Packages" value={allowances?.packages?.length ?? 0} hint="Running now" href="/dashboard/lister/billing" />}
            </>
          )}
        </div>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1.4fr_1fr]">
          {bnb ? (
            <SectionCard title="Needs your answer" href="/dashboard/lister/reservations" linkLabel="All reservations" id="host-needs">
              {!res ? (
                <SectionSkeleton lines={2} />
              ) : toAnswer.length || refundsToRecord.length ? (
                <ul className="flex flex-col">
                  {toAnswer.map((r) => (
                    <li key={r.id} className="flex flex-wrap items-center gap-3 border-t border-[#F0F2F5] py-3 first:border-t-0">
                      <div className="min-w-0 flex-1">
                        <strong className="block">{r.status === 'REQUESTED' ? 'Booking request' : 'Payment to confirm'}</strong>
                        <span className="block text-sm text-[#5F6673]">
                          {r.listing.title}, {dateLabel(r.checkIn)} to {dateLabel(r.checkOut)}, {plural(r.guests, 'guest')}, {kes(r.price.totalKes)}
                        </span>
                        <Deadline label="Answer by" at={r.deadlines.hostResponseBy} />
                        <Deadline label="Confirm the payment by" at={r.deadlines.hostConfirmationBy} />
                      </div>
                      <Button size="sm" asChild>
                        <Link href={`/dashboard/lister/reservations/${r.id}`}>Answer</Link>
                      </Button>
                    </li>
                  ))}
                  {refundsToRecord.map((r) => (
                    <li key={r.id} className="flex flex-wrap items-center gap-3 border-t border-[#F0F2F5] py-3 first:border-t-0">
                      <div className="min-w-0 flex-1">
                        <strong className="block">Record a refund</strong>
                        <span className="block text-sm text-[#5F6673]">
                          {r.listing.title}, {r.code}
                          {r.cancellation?.refundEntitledKes != null ? `, ${kes(r.cancellation.refundEntitledKes)} owed to the guest` : ''}
                        </span>
                      </div>
                      <Button size="sm" variant="outline" asChild>
                        <Link href={`/dashboard/lister/reservations/${r.id}`}>Record refund</Link>
                      </Button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-[#5F6673]">Nothing waiting for you.</p>
              )}
              {arrivals.length ? (
                <>
                  <h3 className="mt-2 text-sm font-bold text-[#00214F]">Upcoming check-ins</h3>
                  <ul className="flex flex-col">
                    {arrivals.map((r) => (
                      <li key={r.id} className="flex items-center gap-3 border-t border-[#F0F2F5] py-2.5 first:border-t-0">
                        <span className="grid w-12 flex-none place-items-center rounded-xl bg-[#EAF3FE] py-1 text-center text-[#004AAD]">
                          <span className="text-xs font-semibold">{dayLabel(`${r.checkIn}T12:00:00Z`).split(' ')[1]}</span>
                          <strong className="dash-display text-lg leading-none">{Number(r.checkIn.slice(8, 10))}</strong>
                        </span>
                        <Link href={`/dashboard/lister/reservations/${r.id}`} className="dash-focus min-w-0 flex-1 rounded">
                          <strong className="block truncate">{r.listing.title}</strong>
                          <span className="block text-sm text-[#5F6673]">
                            {plural(r.guests, 'guest')}, {plural(r.nights, 'night')}
                          </span>
                        </Link>
                        <span className="text-right text-sm font-semibold text-[#004AAD]">{paymentLine(r)}</span>
                        <ReservationPill r={r} />
                      </li>
                    ))}
                  </ul>
                </>
              ) : null}
            </SectionCard>
          ) : (
            <SectionCard title="Next steps" id="host-next">
              <p className="text-sm text-[#5F6673]">Add photos, an accurate rent and complete details: complete listings get more contact reveals.</p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" asChild>
                  <Link href="/dashboard/lister/list">Add a rental</Link>
                </Button>
                <Button size="sm" variant="outline" asChild>
                  <Link href="/dashboard/lister/billing">Packages and billing</Link>
                </Button>
              </div>
            </SectionCard>
          )}

          <div className="flex flex-col gap-5">
            <EarningsCard />
            <SectionCard title="Your packages" href="/dashboard/lister/billing" linkLabel="Billing" id="host-packages">
              {!allowances ? (
                <SectionSkeleton lines={2} />
              ) : meters.length ? (
                <>
                  {meters.map((m) => (
                    <Meter key={m.label} label={m.label} used={m.used} granted={m.granted} />
                  ))}
                  {soonest ? (
                    <span className="text-sm text-[#5F6673]">
                      {soonest.plan.name} ends on {dayLabel(soonest.expiresAt)}.
                    </span>
                  ) : null}
                </>
              ) : (
                <EmptyState title="No package running" text="A package lets you publish and feature listings." action={<Button size="sm" asChild><Link href="/dashboard/lister/billing">See packages</Link></Button>} />
              )}
            </SectionCard>
          </div>
        </div>

        <section aria-labelledby="host-listings" className="flex flex-col gap-3">
          <h2 id="host-listings" className="text-base font-bold text-[#00214F]">
            Your listings
          </h2>
          <DataTable
            caption="Your listings"
            rows={rows}
            rowKey={(r) => r.id}
            loading={loading}
            filters={bnb ? [{ value: 'all', label: 'All' }, { value: 'rentals', label: 'Rentals' }, { value: 'stays', label: 'Stays' }] : undefined}
            filter={filter}
            onFilter={setFilter}
            searchText={(r) => r.name}
            searchLabel="Search your listings"
            pageSize={10}
            empty={<EmptyState title="No listings yet" text="Add a rental or a stay to start getting enquiries." action={<Button size="sm" asChild><Link href="/dashboard/lister/list">Add a rental</Link></Button>} />}
            columns={[
              { key: 'name', header: 'Listing', cell: (r) => <Link href={r.href} className="dash-focus rounded font-semibold hover:text-[#004AAD]">{r.name}</Link> },
              { key: 'kind', header: 'Type', cell: (r) => r.kind },
              { key: 'status', header: 'Status', cell: (r) => <StatusPill tone={r.tone}>{r.status}</StatusPill> },
              { key: 'price', header: 'Price', cell: (r) => <span className="whitespace-nowrap font-semibold">{r.price}</span> },
              { key: 'activity', header: 'Leads or bookings, 30 days', cell: (r) => r.activity },
            ]}
          />
        </section>
      </div>
    </section>
  );
}
