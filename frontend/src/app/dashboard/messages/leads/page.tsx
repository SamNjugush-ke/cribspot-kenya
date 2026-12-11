'use client';
// frontend/src/app/dashboard/messages/leads/page.tsx — a lister's leads (W4-B5, W7i Inbox archetype): the rental
// enquiries as an inbox, how often visitors revealed the phone number or email on each rental (T-033,
// GET /properties/mine/contact-reveals), and the leads per rental.
import Link from 'next/link';
import { useEffect, useState } from 'react';
import Guard from '@/components/auth/Guard';
import { apiGet } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { DataTable, EmptyState, PageHeader, StatTile, TileSkeleton, type Column } from '@/components/dashboard/blocks';
import Inbox from '@/components/messages/Inbox';

type Leads = { total: number; last30Days: number; phone: number; email: number; byListing: { propertyId: string; title: string; total: number }[] };
type Row = Leads['byListing'][number];

const cols: Column<Row>[] = [
  {
    key: 'title',
    header: 'Rental',
    cell: (l) => (
      <Link href={`/rentals/${l.propertyId}`} className="font-semibold hover:text-[#004AAD] hover:underline">
        {l.title}
      </Link>
    ),
  },
  { key: 'total', header: 'Leads', className: 'text-right', cell: (l) => <strong>{l.total}</strong> },
];

export default function LeadsPage() {
  const [d, setD] = useState<Leads | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    apiGet<Leads>('/properties/mine/contact-reveals').then((r) => (r.ok && r.data ? setD(r.data) : setErr(true)));
  }, []);
  return (
    <Guard allowed={['LISTER']}>
      <div className="space-y-5">
        <PageHeader
          title="Leads"
          description="Each time a visitor reveals your phone number or email on a rental, it counts as a lead. Messages from visitors about your rentals are below."
          actions={
            <Button variant="outline" asChild>
              <Link href="/dashboard/messages">All messages</Link>
            </Button>
          }
        />
        {err ? (
          <p className="rounded-[18px] border border-[#E8EBF0] bg-white p-6 text-center">We could not load your leads. Please refresh the page.</p>
        ) : !d ? (
          <div className="grid gap-3 sm:grid-cols-4">
            {Array.from({ length: 4 }, (_, i) => (
              <TileSkeleton key={i} />
            ))}
          </div>
        ) : (
          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Leads">
            <StatTile label="All leads" value={String(d.total)} />
            <StatTile label="Last 30 days" value={String(d.last30Days)} />
            <StatTile label="Phone reveals" value={String(d.phone)} />
            <StatTile label="Email reveals" value={String(d.email)} />
          </section>
        )}

        <Inbox title="Rental enquiries" fixedFilter="RENTALS" allowNew={false} />

        {d ? (
          <DataTable
            caption="Leads per rental"
            rows={d.byListing}
            columns={cols}
            rowKey={(l) => l.propertyId}
            toolbarStart={<h2 className="text-base font-bold text-[#00214F]">Leads per rental</h2>}
            empty={
              <EmptyState
                title="No leads yet"
                text="Published rentals with good photos get more visitors."
                action={
                  <Button variant="outline" asChild>
                    <Link href="/dashboard/lister/listings">Manage rentals</Link>
                  </Button>
                }
              />
            }
          />
        ) : null}
      </div>
    </Guard>
  );
}
