'use client';
// frontend/src/app/dashboard/lister/stays/page.tsx — the host's BnB stays (W4-B5, spec §8, §16.9): status,
// price, what still stops publishing, and the publish / unpublish / feature / archive actions. Publishing
// and featuring use BnB allowances; taking a stay offline or unfeaturing never returns them (A-31), so the
// host is warned first and offered to edit instead.
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Plus } from 'lucide-react';
import { DataTable, EmptyState, PageHeader, StatusPill, type Column } from '@/components/dashboard/blocks';
import { ListingCell, ListingTabs, RowMenu } from '@/components/host/ListingTabs';
import type { Reservation } from '@/lib/reservations';
import Guard from '@/components/auth/Guard';
import { apiDelete, apiGet, apiPost } from '@/lib/api';
import { confirmAction, notify } from '@/lib/feedback';
import { perNight, plural } from '@/lib/format';
import { STAY_STATUS_LABEL, useBnbEnabled, type HostStay } from '@/lib/hostStays';
import { STAY_TYPE_LABEL } from '@/lib/stays';
import { Button } from '@/components/ui/button';

/** Bookings the stay has actually had or will have (confirmed, stayed, no-show). */
const BOOKED = ['CONFIRMED', 'COMPLETED', 'NO_SHOW'];

type Allowances = { totals: { stayListings: { remaining: number; inUse: number }; stayFeatured: { remaining: number; inUse: number } } };

export default function HostStaysPage() {
  const router = useRouter();
  const bnb = useBnbEnabled();
  const [stays, setStays] = useState<HostStay[] | null>(null);
  const [allow, setAllow] = useState<Allowances['totals'] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [bookings, setBookings] = useState<Record<string, number> | null>(null);

  const load = useCallback(() => {
    apiGet<HostStay[]>('/host/stays').then((r) => setStays(r.ok && Array.isArray(r.data) ? r.data : []));
    apiGet<Allowances>('/me/allowances').then((r) => r.ok && r.data && setAllow(r.data.totals));
    apiGet<Reservation[]>('/host/reservations').then((r) => {
      const counts: Record<string, number> = {};
      for (const x of r.ok && Array.isArray(r.data) ? r.data : []) if (BOOKED.includes(x.status)) counts[x.listing.id] = (counts[x.listing.id] ?? 0) + 1;
      setBookings(counts);
    });
  }, []);
  useEffect(() => {
    if (bnb) load();
  }, [bnb, load]);

  const act = async (s: HostStay, action: 'publish' | 'unpublish' | 'feature' | 'unfeature' | 'archive') => {
    const warn: Record<string, Parameters<typeof confirmAction>[0]> = {
      publish: { title: `Publish "${s.title}"?`, description: 'Publishing uses one BnB listing allowance from the package that expires soonest.', confirmLabel: 'Publish' },
      unpublish: { title: 'Take this stay offline?', description: 'The BnB listing allowance it uses is not returned: publishing it again uses another one. You can edit a live stay instead. Confirmed bookings are kept.', confirmLabel: 'Take offline', destructive: true },
      feature: { title: 'Feature this stay?', description: 'Featuring uses one featured BnB allowance. It is not returned when you stop featuring.', confirmLabel: 'Feature' },
      unfeature: { title: 'Stop featuring this stay?', description: 'The featured allowance is not returned.', confirmLabel: 'Stop featuring', destructive: true },
      archive: { title: 'Delete this stay?', description: 'It is removed from your stays and from the site. Allowances are not returned. A stay with a booking in progress cannot be deleted.', confirmLabel: 'Delete', destructive: true },
    };
    if (!(await confirmAction(warn[action]))) return;
    setBusy(s.id + action);
    const r = action === 'archive' ? await apiDelete(`/host/stays/${s.id}`) : await apiPost(`/host/stays/${s.id}/${action}`);
    setBusy(null);
    if (r.ok) {
      notify({ publish: 'Stay published.', unpublish: 'Stay taken offline.', feature: 'Stay featured.', unfeature: 'Stay no longer featured.', archive: 'Stay deleted.' }[action]);
      load();
    } else if (action === 'publish' && /ALLOWANCE/.test(JSON.stringify(r.json))) {
      if (await confirmAction({ title: 'No BnB listing allowance left', description: 'Buy a BnB or Mixed package to publish more stays.', confirmLabel: 'See packages' })) router.push('/dashboard/lister/billing');
    } else notify(r.error || 'That did not work.', 'error');
  };

  const [filter, setFilter] = useState('All');
  const shown = (stays ?? []).filter((s) =>
    filter === 'All' ? true : filter === 'FEATURED' ? s.featured : s.status === filter
  );
  const bookingsFor = (id: string) => (bookings ? bookings[id] ?? 0 : null);
  const columns: Column<HostStay>[] = [
    {
      key: 'listing',
      header: 'Listing',
      cell: (s) => (
        <ListingCell
          cover={[...s.photos].sort((a, b) => a.position - b.position)[0]?.url}
          title={s.title}
          href={`/dashboard/lister/stays/${s.id}`}
          sub={`${STAY_TYPE_LABEL[s.stayType]} · ${[s.area, s.county].filter(Boolean).join(', ') || 'No location yet'} · up to ${plural(s.maxGuests, 'guest')}`}
        />
      ),
    },
    {
      key: 'status',
      header: 'Status',
      cell: (s) => (
        <span className="flex max-w-[280px] flex-col gap-1">
          <span className="flex flex-wrap gap-1">
            <StatusPill tone={s.status === 'PUBLISHED' ? 'green' : s.status === 'SUSPENDED' ? 'red' : s.status === 'UNPUBLISHED' ? 'amber' : 'grey'}>{STAY_STATUS_LABEL[s.status]}</StatusPill>
            {s.featured ? <StatusPill tone="blue">Featured</StatusPill> : null}
          </span>
          {s.status === 'SUSPENDED' && s.suspendedReason ? <span className="whitespace-normal text-xs text-[#B3261E]">Reason: {s.suspendedReason}</span> : null}
          {s.status !== 'PUBLISHED' && s.publishProblems.length ? (
            <span className="whitespace-normal text-xs text-[#8A5A00]">To publish: {s.publishProblems.map((p) => p.message).join(' ')}</span>
          ) : null}
        </span>
      ),
    },
    { key: 'price', header: 'Price', cell: (s) => <span className="whitespace-nowrap font-semibold">{perNight(s.nightlyPriceKes)}</span> },
    {
      key: 'bookings',
      header: 'Confirmed bookings',
      cell: (s) => {
        const n = bookingsFor(s.id);
        return n === null ? '…' : n ? plural(n, 'booking') : 'None yet';
      },
    },
    {
      key: 'actions',
      header: 'Actions',
      srOnlyHeader: true,
      className: 'text-right',
      cell: (s) => (
        <span className="flex justify-end gap-2">
          <Button size="sm" variant="outline" asChild>
            <Link href={`/dashboard/lister/stays/${s.id}`} aria-label={`Edit ${s.title}`}>
              Edit
            </Link>
          </Button>
          <RowMenu
            label={s.title}
            actions={[
              ...(s.status === 'PUBLISHED'
                ? [
                    { label: 'View on the site', href: `/stays/${encodeURIComponent(s.slug)}` },
                    { label: s.featured ? 'Stop featuring' : 'Feature', disabled: !!busy, onSelect: () => act(s, s.featured ? 'unfeature' : 'feature') },
                    { label: 'Take offline', disabled: !!busy, onSelect: () => act(s, 'unpublish') },
                  ]
                : s.status !== 'SUSPENDED'
                  ? [{ label: s.publishProblems.length ? 'Publish (finish the stay first)' : 'Publish', disabled: !!busy || s.publishProblems.length > 0, onSelect: () => act(s, 'publish') }]
                  : []),
              'separator' as const,
              { label: 'Delete', destructive: true, disabled: !!busy, onSelect: () => act(s, 'archive') },
            ]}
          />
        </span>
      ),
    },
  ];
  const anySuspended = (stays ?? []).some((s) => s.status === 'SUSPENDED');

  if (bnb === false)
    return <EmptyState title="BnB Stays is not available right now" />;

  return (
    <Guard allowed={['LISTER']}>
      <div className="space-y-5">
        <PageHeader
          title="My BnB stays"
          description="Places you host for nights. Rentals are managed in their own table."
          actions={
            <>
              <Button variant="outline" asChild>
                <Link href="/dashboard/lister/payment-methods">Payment details for guests</Link>
              </Button>
              <Button variant="outline" asChild>
                <Link href="/dashboard/lister/list">Add a rental</Link>
              </Button>
              <Button asChild>
                <Link href="/dashboard/lister/stays/new">
                  <Plus className="mr-1 h-4 w-4" aria-hidden /> Add a stay
                </Link>
              </Button>
            </>
          }
        />

        <DataTable
          caption="Your BnB stays"
          rows={shown}
          columns={columns}
          rowKey={(s) => s.id}
          loading={!stays}
          toolbarStart={<ListingTabs current="stays" showStays />}
          searchText={(s) => `${s.title} ${s.area ?? ''} ${s.county ?? ''}`}
          searchLabel="Search by title or place"
          filters={[
            { value: 'All', label: 'Any status' },
            { value: 'PUBLISHED', label: 'Published' },
            { value: 'DRAFT', label: 'Drafts' },
            { value: 'UNPUBLISHED', label: 'Unpublished' },
            { value: 'FEATURED', label: 'Featured' },
            ...(anySuspended ? [{ value: 'SUSPENDED', label: 'Suspended' }] : []),
          ]}
          filter={filter}
          onFilter={setFilter}
          empty={
            stays?.length ? (
              <EmptyState title="No stays match" text="Try another status or search." />
            ) : (
              <EmptyState
                title="No stays yet"
                text="Add your first stay: a draft is saved as you go, and you publish when it is ready."
                action={
                  <Button asChild>
                    <Link href="/dashboard/lister/stays/new">Add a stay</Link>
                  </Button>
                }
              />
            )
          }
          footer={
            <span>
              {stays ? plural(stays.length, 'stay') : '…'}
              {allow ? (
                <>
                  {' '}· BnB listings left: <b className="text-[#1E1E1E]">{allow.stayListings.remaining}</b> ({allow.stayListings.inUse} in use) · Featured left:{' '}
                  <b className="text-[#1E1E1E]">{allow.stayFeatured.remaining}</b> ({allow.stayFeatured.inUse} in use)
                </>
              ) : null}
            </span>
          }
        />
      </div>
    </Guard>
  );
}
