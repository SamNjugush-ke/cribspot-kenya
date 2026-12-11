'use client';
// frontend/src/app/dashboard/super/bnb/page.tsx — BnB administration home (W4-B6, §17.8–§17.10): the two
// admin queues (confirmed bookings of suspended hosts or listings; hosts flagged for cancellations) and the
// BnB settings (runtime switch, review threshold). Each part shows only with the matching permission.
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { BedDouble, CalendarDays, Scale } from 'lucide-react';
import RequirePermission, { hasPermission } from '@/components/super/RequirePermission';
import { usePermissions } from '@/components/super/PermissionsProvider';
import { apiGet, apiPost, apiPut } from '@/lib/api';
import { confirmAction, notify } from '@/lib/feedback';
import { dateTimeLabel } from '@/lib/format';
import type { Reservation } from '@/lib/reservations';
import { DataTable, EmptyState, FormSection, PageHeader, QueueTile, StatusPill, type Column } from '@/components/dashboard/blocks';
import { adminReservationColumns } from '@/components/dashboard/reservationColumns';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

type Queues = { suspendedHostBookings: Reservation[]; hostReview: { id: string; name: string | null; email: string; hostReviewFlaggedAt: string }[] };
type Settings = { enabled: boolean; hostCancellationReview: { count: number; days: number } };
const card = 'rounded-[18px] border border-[#E8EBF0] bg-white p-4 md:p-5';

export default function BnbAdminHome() {
  const { permissions, role } = usePermissions();
  const can = (p: string) => role === 'SUPER_ADMIN' || hasPermission(permissions, p);
  return (
    <RequirePermission anyOf={['MODERATE_STAYS', 'VIEW_ALL_RESERVATIONS', 'RESOLVE_RESERVATION_DISPUTES', 'MANAGE_SETTINGS']}>
      <div className="space-y-5">
        <PageHeader title="BnB Stays administration" description="Moderate stays and hosts, look up bookings and decide disputes. Pay-now money CribSpot holds for hosts is under Finance." />
        <nav className="grid gap-3 sm:grid-cols-3" aria-label="BnB administration">
          {can('MODERATE_STAYS') && <Tile href="/dashboard/super/bnb/stays" icon={BedDouble} title="Stays and hosts" text="Suspend or restore stays and hosts." />}
          {can('VIEW_ALL_RESERVATIONS') && <Tile href="/dashboard/super/bnb/reservations" icon={CalendarDays} title="Reservations" text="Find a booking by code or status." />}
          {can('RESOLVE_RESERVATION_DISPUTES') && <Tile href="/dashboard/super/bnb/disputes" icon={Scale} title="Disputes" text="Review statements and decide outcomes." />}
        </nav>
        {can('VIEW_ALL_RESERVATIONS') && <QueuesSection canModerate={can('MODERATE_STAYS')} />}
        {can('MANAGE_SETTINGS') && <SettingsSection />}
      </div>
    </RequirePermission>
  );
}

function Tile({ href, icon: Icon, title, text }: { href: string; icon: typeof Scale; title: string; text: string }) {
  return (
    <Link href={href} className={`${card} dash-focus block hover:border-[#004AAD]`}>
      <Icon className="h-5 w-5 text-[#004AAD]" aria-hidden />
      <p className="mt-2 font-bold text-[#00214F]">{title}</p>
      <p className="text-sm text-[#5F6673]">{text}</p>
    </Link>
  );
}

function QueuesSection({ canModerate }: { canModerate: boolean }) {
  const [q, setQ] = useState<Queues | null>(null);
  const load = useCallback(() => {
    apiGet<Queues>('/admin/bnb/queues').then((r) => setQ(r.ok && r.data ? r.data : { suspendedHostBookings: [], hostReview: [] }));
  }, []);
  useEffect(load, [load]);
  const clear = async (id: string) => {
    if (!(await confirmAction({ title: 'Clear this host from the review queue?', confirmLabel: 'Clear' }))) return;
    const r = await apiPost(`/admin/hosts/${id}/review-cleared`);
    if (r.ok) load();
    else notify(r.error || 'Not cleared.', 'error');
  };
  type Host = Queues['hostReview'][number];
  const hostCols: Column<Host>[] = [
    { key: 'host', header: 'Host', cell: (h) => <strong>{h.name || h.email}</strong> },
    { key: 'email', header: 'Email', cell: (h) => h.email },
    { key: 'flag', header: 'Flagged', cell: (h) => <StatusPill tone="amber">{dateTimeLabel(h.hostReviewFlaggedAt)}</StatusPill> },
    ...(canModerate
      ? [
          {
            key: 'act',
            header: 'Actions',
            srOnlyHeader: true,
            className: 'text-right',
            cell: (h: Host) => (
              <Button size="sm" variant="outline" onClick={() => clear(h.id)} aria-label={`Clear ${h.name || h.email} from the review queue`}>
                Clear
              </Button>
            ),
          },
        ]
      : []),
  ];
  return (
    <div className="space-y-5">
      <section className="grid gap-3 sm:grid-cols-2" aria-label="Queues">
        <QueueTile count={q?.suspendedHostBookings.length ?? 0} label="Bookings of suspended hosts or stays" hint="Contact the guest and host about each one" href="#q1" tone={q?.suspendedHostBookings.length ? 'amber' : 'plain'} />
        <QueueTile count={q?.hostReview.length ?? 0} label="Hosts to review for cancellations" hint="Cancelled more often than the threshold allows" href="#q2" tone={q?.hostReview.length ? 'amber' : 'plain'} />
      </section>
      <section className="space-y-3" aria-labelledby="q1">
        <h2 id="q1" className="text-base font-bold text-[#00214F]">
          Confirmed bookings of suspended hosts or stays
        </h2>
        <p className="text-sm text-[#5F6673]">These bookings stand; contact the guest and host about each one.</p>
        <DataTable caption="Confirmed bookings of suspended hosts or stays" rows={q?.suspendedHostBookings ?? []} columns={adminReservationColumns((r) => `/dashboard/super/bnb/reservations/${r.id}`)} rowKey={(r) => r.id} loading={!q} empty={<EmptyState title="Nothing in this queue" />} />
      </section>
      <section className="space-y-3" aria-labelledby="q2">
        <h2 id="q2" className="text-base font-bold text-[#00214F]">
          Hosts to review for cancellations
        </h2>
        <p className="text-sm text-[#5F6673]">Hosts who cancelled confirmed bookings more often than the threshold allows.</p>
        <DataTable caption="Hosts to review for cancellations" rows={q?.hostReview ?? []} columns={hostCols} rowKey={(h) => h.id} loading={!q} empty={<EmptyState title="Nothing in this queue" />} />
      </section>
    </div>
  );
}

function SettingsSection() {
  const [s, setS] = useState<Settings | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    apiGet<Settings>('/admin/bnb/settings').then((r) => r.ok && r.data && setS(r.data));
  }, []);
  if (!s) return null;
  // H-035: this endpoint stays reachable while BnB is switched off at runtime, so BnB can be turned on again here.
  const save = async (next: Settings) => {
    setBusy(true);
    const r = await apiPut<Settings>('/admin/bnb/settings', next);
    setBusy(false);
    if (r.ok && r.data) {
      setS(r.data);
      notify('BnB settings saved.');
    } else notify(r.error || 'Not saved.', 'error');
  };
  const toggle = async () => {
    const turningOff = s.enabled;
    const ok = await confirmAction(
      turningOff
        ? {
            title: 'Turn BnB Stays off?',
            description:
              'Stays disappear from the site and nobody can send new booking requests or add stays. Existing bookings keep running and their deadlines still apply. You can turn it on again here.',
            confirmLabel: 'Turn off',
            destructive: true,
          }
        : { title: 'Turn BnB Stays on?', description: 'Stays become visible again and guests can send booking requests.', confirmLabel: 'Turn on' }
    );
    if (ok) await save({ ...s, enabled: !s.enabled });
  };
  return (
    <FormSection id="bs" title="Settings" description="BnB Stays on or off, and when a host is added to the review queue.">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E8EBF0] p-3">
        <p className="text-sm" role="status">
          BnB Stays is <b>{s.enabled ? 'on' : 'off'}</b>.{' '}
          {s.enabled ? 'Stays are visible and bookable.' : 'Stays are hidden and new booking requests are refused; existing bookings keep running.'}
        </p>
        <Button type="button" variant={s.enabled ? 'destructive' : 'default'} disabled={busy} onClick={toggle}>
          {s.enabled ? 'Turn BnB off' : 'Turn BnB on'}
        </Button>
      </div>
      <p className="text-sm text-[#5F6673]">A host who cancels confirmed bookings this often is added to the review queue.</p>
      <form
        className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          save(s);
        }}
      >
        <div>
          <Label htmlFor="rc">Host cancellations before review</Label>
          <Input id="rc" inputMode="numeric" value={s.hostCancellationReview.count} onChange={(e) => setS({ ...s, hostCancellationReview: { ...s.hostCancellationReview, count: Math.max(1, Number(e.target.value.replace(/\D/g, '')) || 1) } })} />
        </div>
        <div>
          <Label htmlFor="rd">Within this many days</Label>
          <Input id="rd" inputMode="numeric" value={s.hostCancellationReview.days} onChange={(e) => setS({ ...s, hostCancellationReview: { ...s.hostCancellationReview, days: Math.max(1, Number(e.target.value.replace(/\D/g, '')) || 1) } })} />
        </div>
        <Button type="submit" disabled={busy}>
          Save
        </Button>
      </form>
    </FormSection>
  );
}
