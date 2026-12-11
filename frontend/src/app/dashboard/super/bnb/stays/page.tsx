'use client';
// frontend/src/app/dashboard/super/bnb/stays/page.tsx — moderate BnB stays and hosts (W4-B6, §17.8):
// search, suspend or restore a stay, suspend a host (until a date or with no end) or lift it. Suspending
// keeps confirmed bookings (they appear in the admin queue); reasons are audited and shown to the host.
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import RequirePermission from '@/components/super/RequirePermission';
import { AdminReasonDialog } from '@/components/super/AdminReasonDialog';
import { apiGet, apiPost } from '@/lib/api';
import { confirmAction, notify } from '@/lib/feedback';
import { perNight } from '@/lib/format';
import { STAY_STATUS_LABEL, type StayStatus } from '@/lib/hostStays';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ArrowLeft } from 'lucide-react';
import { DataTable, EmptyState, PageHeader, StatusPill, type Column } from '@/components/dashboard/blocks';

type Row = { id: string; slug: string; title: string; status: StayStatus; featured: boolean; county: string | null; area: string | null; nightlyPriceKes: number; suspendedReason: string | null; host: { id: string; name: string | null; email: string; suspended: boolean } };
type Page = { page: number; total: number; items: Row[] };

export default function AdminStaysPage() {
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Page | null>(null);
  const [dialog, setDialog] = useState<null | { kind: 'stay' | 'host'; row: Row }>(null);
  const load = useCallback(() => {
    const params: Record<string, string> = { page: String(page) };
    if (status) params.status = status;
    if (q.trim()) params.q = q.trim();
    apiGet<Page>('/admin/stays', { params }).then((r) => setData(r.ok && r.data ? r.data : { page: 1, total: 0, items: [] }));
  }, [page, status, q]);
  useEffect(load, [page, status]); // eslint-disable-line react-hooks/exhaustive-deps -- search runs on submit

  const post = async (path: string, body?: unknown, done = 'Saved.') => {
    const r = await apiPost(path, body);
    if (r.ok) {
      notify(done);
      setDialog(null);
      load();
      return null;
    }
    return r.error || 'That did not work.';
  };
  const pages = data ? Math.max(1, Math.ceil(data.total / 50)) : 1;
  const TONE: Record<StayStatus, 'green' | 'grey' | 'red' | 'amber'> = { PUBLISHED: 'green', DRAFT: 'grey', UNPUBLISHED: 'amber', SUSPENDED: 'red', ARCHIVED: 'grey' };
  const cols: Column<Row>[] = [
    {
      key: 'stay',
      header: 'Stay',
      cell: (s) => (
        <span className="block min-w-[200px]">
          {s.status === 'PUBLISHED' ? (
            <Link href={`/stays/${encodeURIComponent(s.slug)}`} className="dash-focus rounded font-semibold text-[#004AAD] hover:text-[#003a8a]">
              {s.title}
            </Link>
          ) : (
            <span className="font-semibold">{s.title}</span>
          )}
          <span className="block text-xs text-[#5F6673]">{[s.area, s.county].filter(Boolean).join(', ') || '—'}</span>
        </span>
      ),
    },
    {
      key: 'host',
      header: 'Host',
      cell: (s) => (
        <span className="block">
          {s.host.name || '—'}
          <span className="block text-xs text-[#5F6673]">{s.host.email}</span>
          {s.host.suspended ? <StatusPill tone="red">Host suspended</StatusPill> : null}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      cell: (s) => (
        <span className="block">
          <StatusPill tone={TONE[s.status] ?? 'grey'}>{STAY_STATUS_LABEL[s.status]}</StatusPill>
          {s.featured ? <StatusPill tone="blue">Featured</StatusPill> : null}
          {s.suspendedReason ? <span className="mt-1 block max-w-[220px] whitespace-normal text-xs text-[#5F6673]">{s.suspendedReason}</span> : null}
        </span>
      ),
    },
    { key: 'price', header: 'Price', cell: (s) => <span className="whitespace-nowrap">{perNight(s.nightlyPriceKes)}</span> },
    {
      key: 'actions',
      header: 'Actions',
      srOnlyHeader: true,
      className: 'text-right',
      cell: (s) => (
        <div className="flex flex-wrap justify-end gap-2">
          {s.status === 'SUSPENDED' ? (
            <Button
              size="sm"
              variant="outline"
              onClick={async () => {
                if (await confirmAction({ title: 'Restore this stay?', description: 'It returns as unpublished; the host publishes it again.', confirmLabel: 'Restore' })) {
                  const e = await post(`/admin/stays/${s.id}/unsuspend`, undefined, 'Stay restored.');
                  if (e) notify(e, 'error');
                }
              }}
            >
              Restore stay
            </Button>
          ) : s.status !== 'ARCHIVED' ? (
            <Button size="sm" variant="outline" onClick={() => setDialog({ kind: 'stay', row: s })}>
              Suspend stay
            </Button>
          ) : null}
          {s.host.suspended ? (
            <Button
              size="sm"
              variant="outline"
              onClick={async () => {
                if (await confirmAction({ title: 'Lift the host suspension?', confirmLabel: 'Lift suspension' })) {
                  const e = await post(`/admin/hosts/${s.host.id}/unsuspend`, undefined, 'Host suspension lifted.');
                  if (e) notify(e, 'error');
                }
              }}
            >
              Lift host suspension
            </Button>
          ) : (
            <Button size="sm" variant="outline" className="text-red-700" onClick={() => setDialog({ kind: 'host', row: s })}>
              Suspend host
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <RequirePermission anyOf={['MODERATE_STAYS']}>
      <div className="space-y-5">
        <Link href="/dashboard/super/bnb" className="dash-focus inline-flex items-center gap-1 rounded text-sm font-semibold text-[#004AAD] hover:text-[#003a8a]">
          <ArrowLeft className="h-4 w-4" aria-hidden /> BnB administration
        </Link>
        <PageHeader title="Stays and hosts" description={data ? `${data.total.toLocaleString('en-KE')} stays` : undefined} />
        <DataTable
          caption={`BnB stays (${data?.total ?? 0})`}
          rows={data?.items ?? []}
          columns={cols}
          rowKey={(s) => s.id}
          loading={!data}
          pageSize={50}
          toolbarStart={
            <form
              className="flex min-w-[240px] flex-1 items-center gap-2"
              role="search"
              onSubmit={(e) => {
                e.preventDefault();
                setPage(1);
                load();
              }}
            >
              <label htmlFor="sq" className="sr-only">
                Search title, link name or host email
              </label>
              <Input id="sq" value={q} maxLength={120} onChange={(e) => setQ(e.target.value)} placeholder="Search title, link name or host email" />
              <Button type="submit" variant="outline">
                Search
              </Button>
            </form>
          }
          filterLabel="Status"
          filters={[{ value: 'ALL', label: 'All' }, ...(Object.keys(STAY_STATUS_LABEL) as StayStatus[]).map((s) => ({ value: s, label: STAY_STATUS_LABEL[s] }))]}
          filter={status || 'ALL'}
          onFilter={(v) => {
            setStatus(v === 'ALL' ? '' : v);
            setPage(1);
          }}
          empty={<EmptyState title="No stays match" />}
          footer={
            pages > 1 ? (
              <nav className="flex items-center justify-end gap-3" aria-label="Pages">
                <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                  Previous
                </Button>
                <span>
                  Page {page} of {pages}
                </span>
                <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => setPage(page + 1)}>
                  Next
                </Button>
              </nav>
            ) : undefined
          }
        />
      </div>
      <AdminReasonDialog
        open={dialog?.kind === 'stay'}
        title="Suspend this stay?"
        description="It is hidden from search and cannot take requests. Confirmed bookings are kept and listed in the admin queue."
        submit="Suspend stay"
        destructive
        onClose={() => setDialog(null)}
        onSubmit={(reason) => post(`/admin/stays/${dialog!.row.id}/suspend`, { reason }, 'Stay suspended.')}
      />
      <AdminReasonDialog
        open={dialog?.kind === 'host'}
        title={`Suspend ${dialog?.row.host.name || 'this host'}?`}
        description="All their stays are hidden and new requests refused. Confirmed bookings are kept and listed in the admin queue."
        submit="Suspend host"
        withUntil
        destructive
        onClose={() => setDialog(null)}
        onSubmit={(reason, until) => post(`/admin/hosts/${dialog!.row.host.id}/suspend`, { reason, ...(until ? { until } : {}) }, 'Host suspended.')}
      />
    </RequirePermission>
  );
}
