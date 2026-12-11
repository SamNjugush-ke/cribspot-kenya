'use client';
// frontend/src/app/dashboard/customer/alerts/page.tsx — rental alerts and the newsletter (W4-B4, spec §7).
// Both use double opt-in (D-34): nothing is sent until the email link is confirmed, and every email has an
// unsubscribe link. W7f (A-66): a table of my alerts (GET /alerts/mine) with Turn off (POST /alerts/mine/{id}/off).
import { useCallback, useEffect, useState } from 'react';
import { BellRing, Mail } from 'lucide-react';
import Guard from '@/components/auth/Guard';
import { apiGet, apiPost } from '@/lib/api';
import { dayLabel, kes } from '@/lib/format';
import { DataTable, EmptyState, PageHeader, StatusPill } from '@/components/dashboard/blocks';
import { KENYA_COUNTIES } from '@/lib/constants';
import { UNIT_TYPE_OPTIONS } from '@/lib/listingRules';
import { useSessionUser } from '@/lib/session';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

const card = 'rounded-xl border bg-white p-4 md:p-5';
const select = 'h-10 w-full rounded-lg border border-input bg-white px-3 text-sm';

type MyAlert = { id: string; location: string | null; propertyType: string | null; minPrice: number | null; maxPrice: number | null; status: 'PENDING' | 'ON' | 'OFF'; createdAt: string };
const ALERT_STATUS = { PENDING: { tone: 'amber', label: 'Waiting for your confirmation' }, ON: { tone: 'green', label: 'On' }, OFF: { tone: 'grey', label: 'Off' } } as const;

function MyAlerts({ refreshKey }: { refreshKey: number }) {
  const [rows, setRows] = useState<MyAlert[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(() => {
    apiGet<{ items: MyAlert[] }>('/alerts/mine', { params: { perPage: 50 } }).then((r) => setRows(r.ok ? r.data?.items ?? [] : []));
  }, []);
  useEffect(load, [load, refreshKey]);
  const off = async (id: string) => {
    setBusy(id);
    await apiPost(`/alerts/mine/${id}/off`, {});
    setBusy(null);
    load();
  };
  const range = (a: MyAlert) => (a.minPrice != null && a.maxPrice != null ? `${kes(a.minPrice)} to ${kes(a.maxPrice)}` : a.maxPrice != null ? `Up to ${kes(a.maxPrice)}` : a.minPrice != null ? `From ${kes(a.minPrice)}` : 'Any');
  return (
    <DataTable
      caption="My alerts"
      rows={rows ?? []}
      loading={!rows}
      rowKey={(a) => a.id}
      empty={<EmptyState title="No alerts yet" text="Create one below to get new rentals by email." />}
      columns={[
        { key: 'loc', header: 'Location', cell: (a) => a.location || 'Anywhere' },
        { key: 'type', header: 'Type', cell: (a) => a.propertyType || 'Any type' },
        { key: 'price', header: 'Monthly rent', cell: range },
        { key: 'status', header: 'Status', cell: (a) => <StatusPill tone={ALERT_STATUS[a.status].tone}>{ALERT_STATUS[a.status].label}</StatusPill> },
        { key: 'date', header: 'Created', cell: (a) => dayLabel(a.createdAt) },
        { key: 'act', header: 'Action', srOnlyHeader: true, cell: (a) => (a.status === 'OFF' ? null : <Button size="sm" variant="outline" disabled={busy === a.id} onClick={() => off(a.id)} aria-label={`Turn off the alert for ${a.location || 'anywhere'}`}>Turn off</Button>) },
      ]}
    />
  );
}

export default function AlertsPage() {
  const user = useSessionUser();
  const [email, setEmail] = useState('');
  const [location, setLocation] = useState('');
  const [type, setType] = useState('');
  const [min, setMin] = useState('');
  const [max, setMax] = useState('');
  const [alertMsg, setAlertMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [newsMsg, setNewsMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState<'' | 'alert' | 'news'>('');
  const [refreshKey, setRefreshKey] = useState(0);
  useEffect(() => {
    if (user?.email && !email) setEmail(user.email);
  }, [user, email]);

  const createAlert = async (e: React.FormEvent) => {
    e.preventDefault();
    // U-19: say what is wrong with the rent range instead of a misleading email message.
    const lo = min.replace(/[^0-9]/g, '');
    const hi = max.replace(/[^0-9]/g, '');
    if (lo && hi && Number(lo) > Number(hi)) return setAlertMsg({ ok: false, text: 'Minimum rent must be less than maximum rent.' });
    setBusy('alert');
    const body: Record<string, unknown> = { email: email.trim() };
    if (location) body.location = location;
    if (type) body.propertyType = type;
    if (min.replace(/\D/g, '')) body.minPrice = Number(min.replace(/\D/g, ''));
    if (max.replace(/\D/g, '')) body.maxPrice = Number(max.replace(/\D/g, ''));
    const r = await apiPost<{ message?: string }>('/alerts', body);
    setBusy('');
    setAlertMsg(r.ok ? { ok: true, text: r.data?.message || 'Check your inbox and confirm the alert.' } : { ok: false, text: r.error || 'The alert was not saved.' });
    if (r.ok) setRefreshKey((k) => k + 1);
  };
  const subscribe = async () => {
    setBusy('news');
    const r = await apiPost<{ message?: string }>('/newsletter/subscribe', { email: email.trim() });
    setBusy('');
    setNewsMsg(r.ok ? { ok: true, text: r.data?.message || 'Check your inbox to confirm.' } : { ok: false, text: r.error || 'Not sent.' });
  };

  return (
    <Guard allowed={['RENTER']}>
      <PageHeader title="Alerts and newsletter" description="Get new rental listings by email. We only email you after you confirm, and every email has an unsubscribe link." />
      <section aria-label="My alerts" className="mb-5">
        <MyAlerts refreshKey={refreshKey} />
      </section>
      <div className="max-w-2xl space-y-5">
        <div>
          <Label htmlFor="a-email">Email address</Label>
          <Input id="a-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </div>

        <form onSubmit={createAlert} className={card} aria-labelledby="ra">
          <h2 id="ra" className="flex items-center gap-2 text-lg font-semibold">
            <BellRing className="h-5 w-5 text-brand-blue" aria-hidden /> New rental alert
          </h2>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="a-loc">Location</Label>
              <select id="a-loc" className={select} value={location} onChange={(e) => setLocation(e.target.value)}>
                <option value="">Anywhere</option>
                {KENYA_COUNTIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label htmlFor="a-type">Unit type</Label>
              <select id="a-type" className={select} value={type} onChange={(e) => setType(e.target.value)}>
                <option value="">Any</option>
                {UNIT_TYPE_OPTIONS.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label htmlFor="a-min">Min rent per month (KES)</Label>
              <Input id="a-min" inputMode="numeric" value={min} onChange={(e) => setMin(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="a-max">Max rent per month (KES)</Label>
              <Input id="a-max" inputMode="numeric" value={max} onChange={(e) => setMax(e.target.value)} />
            </div>
          </div>
          <Button type="submit" className="mt-4" disabled={busy === 'alert' || !email.trim()}>
            {busy === 'alert' ? 'Saving…' : 'Create alert'}
          </Button>
          {alertMsg ? (
            <p role="status" className={`mt-2 text-sm ${alertMsg.ok ? 'text-green-800' : 'text-red-700'}`}>
              {alertMsg.text}
            </p>
          ) : null}
        </form>

        <section className={card} aria-labelledby="nl">
          <h2 id="nl" className="flex items-center gap-2 text-lg font-semibold">
            <Mail className="h-5 w-5 text-brand-blue" aria-hidden /> Weekly newsletter
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">New listings of the week and property advice.</p>
          <Button className="mt-3" variant="outline" onClick={subscribe} disabled={busy === 'news' || !email.trim()}>
            {busy === 'news' ? 'Sending…' : 'Subscribe'}
          </Button>
          {newsMsg ? (
            <p role="status" className={`mt-2 text-sm ${newsMsg.ok ? 'text-green-800' : 'text-red-700'}`}>
              {newsMsg.text}
            </p>
          ) : null}
        </section>
        <p className="text-xs text-muted-foreground">Turn an alert off above, or use the unsubscribe link at the bottom of any of our emails.</p>
      </div>
    </Guard>
  );
}
