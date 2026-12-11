'use client';
// frontend/src/app/dashboard/super/bnb/reservations/page.tsx — find BnB reservations (W4-B6): by booking
// code or status, newest first.
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import RequirePermission from '@/components/super/RequirePermission';
import { apiGet } from '@/lib/api';
import { STATUS, type Reservation, type ReservationStatus } from '@/lib/reservations';
import { ArrowLeft } from 'lucide-react';
import { DataTable, EmptyState, PageHeader } from '@/components/dashboard/blocks';
import { adminReservationColumns } from '@/components/dashboard/reservationColumns';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

type Page = { page: number; total: number; items: Reservation[] };

export default function AdminReservationsPage() {
  const [code, setCode] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Page | null>(null);
  const load = useCallback(() => {
    const params: Record<string, string> = { page: String(page) };
    if (code.trim()) params.code = code.trim().toUpperCase();
    if (status) params.status = status;
    apiGet<Page>('/admin/reservations', { params }).then((r) => setData(r.ok && r.data ? r.data : { page: 1, total: 0, items: [] }));
  }, [code, status, page]);
  useEffect(load, [page, status]); // eslint-disable-line react-hooks/exhaustive-deps -- the code search runs on submit
  const pages = data ? Math.max(1, Math.ceil(data.total / 50)) : 1;
  return (
    <RequirePermission anyOf={['VIEW_ALL_RESERVATIONS']}>
      <div className="space-y-5">
        <Link href="/dashboard/super/bnb" className="dash-focus inline-flex items-center gap-1 rounded text-sm font-semibold text-[#004AAD] hover:text-[#003a8a]">
          <ArrowLeft className="h-4 w-4" aria-hidden /> BnB administration
        </Link>
        <PageHeader title="Reservations" description={data ? `${data.total.toLocaleString('en-KE')} bookings, newest first` : undefined} />
        <DataTable
          caption="Reservations"
          rows={data?.items ?? []}
          columns={adminReservationColumns((r) => `/dashboard/super/bnb/reservations/${r.id}`)}
          rowKey={(r) => r.id}
          loading={!data}
          pageSize={50}
          toolbarStart={
            <form
              className="flex flex-1 flex-wrap items-center gap-2"
              role="search"
              onSubmit={(e) => {
                e.preventDefault();
                setPage(1);
                load();
              }}
            >
              <label htmlFor="rc" className="sr-only">
                Booking code
              </label>
              <Input id="rc" className="w-40" value={code} maxLength={20} onChange={(e) => setCode(e.target.value)} placeholder="Booking code, CS-…" />
              <label htmlFor="rs" className="sr-only">
                Status
              </label>
              <select
                id="rs"
                className="h-10 rounded-lg border border-input bg-white px-3 text-sm"
                value={status}
                onChange={(e) => {
                  setStatus(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">All statuses</option>
                {(Object.keys(STATUS) as ReservationStatus[]).map((s) => (
                  <option key={s} value={s}>
                    {STATUS[s].label}
                  </option>
                ))}
              </select>
              <Button type="submit" variant="outline">
                Search
              </Button>
            </form>
          }
          empty={<EmptyState title="No reservations match" />}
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
    </RequirePermission>
  );
}
