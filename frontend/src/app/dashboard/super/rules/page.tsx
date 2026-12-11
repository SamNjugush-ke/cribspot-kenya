'use client';
// frontend/src/app/dashboard/super/rules/page.tsx — W5b (SC-21, A-57): Rules and limits. Every business figure
// users meet in a rule — BnB windows, cancellation-policy thresholds, listing ranges, the coupon floor, contact
// reveal limits — with its default, validation and a required reason; each save is audited. Changes apply to new
// events only: running windows and existing bookings keep what they were given.
import { useEffect, useMemo, useState } from 'react';
import RequirePermission from '@/components/super/RequirePermission';
import { apiGet, apiPut } from '@/lib/api';
import { notify } from '@/lib/feedback';
import { forgetPlatformRules, formatDays, formatHours, type PlatformRules } from '@/lib/platformRules';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { FormSection, PageHeader, SettingsLayout } from '@/components/dashboard/blocks';

type Field = { path: string; label: string; min: number; max: number; unit: 'hours' | 'days' | 'count' | 'kes' | 'percent' | 'chars' | 'yesno' };
const GROUPS: { title: string; note?: string; fields: Field[] }[] = [
  {
    title: 'BnB timing',
    note: 'Deadlines are at least 1 hour; delays may be 0 (immediately).',
    fields: [
      { path: 'bnb.timing.hostAnswerHours', label: 'Host answer window', min: 1, max: 720, unit: 'hours' },
      { path: 'bnb.timing.paymentHours', label: 'Guest payment window (pay now)', min: 1, max: 720, unit: 'hours' },
      { path: 'bnb.timing.hostConfirmHours', label: 'Host payment-confirmation window', min: 1, max: 720, unit: 'hours' },
      { path: 'bnb.timing.refundAutoConfirmDays', label: 'Refund recorded as received after', min: 0, max: 365, unit: 'days' },
      { path: 'bnb.timing.paymentOutcomeDays', label: '"Did the guest pay?" answer window', min: 0, max: 365, unit: 'days' },
      { path: 'bnb.timing.maxPendingRequests', label: 'Waiting requests per guest', min: 1, max: 100, unit: 'count' },
    ],
  },
  {
    title: 'Cancellation policies',
    note: 'A full refund when the guest cancels at least this long before check-in; otherwise the share shown.',
    fields: (['FLEXIBLE', 'MODERATE', 'FIRM'] as const).flatMap((p) => [
      { path: `bnb.policies.${p}.fullRefundHours`, label: `${p[0]}${p.slice(1).toLowerCase()}: full refund up to`, min: 0, max: 8760, unit: 'hours' as const },
      { path: `bnb.policies.${p}.laterRefundPercent`, label: `${p[0]}${p.slice(1).toLowerCase()}: refund after that`, min: 0, max: 100, unit: 'percent' as const },
    ]),
  },
  {
    title: 'Listing rules',
    fields: [
      { path: 'listings.rentMinKes', label: 'Lowest monthly rent', min: 1, max: 100_000_000, unit: 'kes' },
      { path: 'listings.rentMaxKes', label: 'Highest monthly rent', min: 1, max: 100_000_000, unit: 'kes' },
      { path: 'listings.descriptionMinChars', label: 'Shortest description', min: 0, max: 2000, unit: 'chars' },
      { path: 'listings.bathroomsAboveBedrooms', label: 'Bathrooms above bedrooms (at most)', min: 0, max: 20, unit: 'count' },
      { path: 'listings.bedrooms.RESIDENTIAL.min', label: 'Apartment, bungalow, townhouse, mansion: fewest bedrooms', min: 0, max: 50, unit: 'count' },
      { path: 'listings.bedrooms.RESIDENTIAL.max', label: 'Apartment, bungalow, townhouse, mansion: most bedrooms', min: 0, max: 50, unit: 'count' },
      { path: 'listings.bedrooms.SINGLE_ROOM.min', label: 'Bedsitter, studio, hostel: fewest bedrooms', min: 0, max: 50, unit: 'count' },
      { path: 'listings.bedrooms.SINGLE_ROOM.max', label: 'Bedsitter, studio, hostel: most bedrooms', min: 0, max: 50, unit: 'count' },
      { path: 'listings.bedrooms.COMMERCIAL.min', label: 'Shop, office, warehouse: fewest bedrooms', min: 0, max: 50, unit: 'count' },
      { path: 'listings.bedrooms.COMMERCIAL.max', label: 'Shop, office, warehouse: most bedrooms', min: 0, max: 50, unit: 'count' },
      { path: 'listings.contactRevealsPerVisitorPerHour', label: 'Phone/email reveals per visitor per hour', min: 1, max: 10_000, unit: 'count' },
      { path: 'listings.contactRevealsPerListingPerHour', label: 'Reveals per listing per hour', min: 1, max: 100_000, unit: 'count' },
    ],
  },
  { title: 'Coupons', fields: [{ path: 'coupons.priceFloorKes', label: 'Lowest price after a coupon', min: 1, max: 1_000_000, unit: 'kes' }] },
  {
    title: 'Payments (pay now through CribSpot)',
    note: 'Pay-now money is held by CribSpot for the host. The guest payment window is "Guest payment window (pay now)" above; the refund delay is "Refund recorded as received after". The processing fee is set on the Fees page.',
    fields: [
      { path: 'payments.releaseDelayDays', label: 'Earnings available after check-in', min: 0, max: 365, unit: 'days' },
      { path: 'payments.minWithdrawalKes', label: 'Minimum withdrawal', min: 0, max: 10_000_000, unit: 'kes' },
      { path: 'payments.payoutCoolingOffHours', label: 'Wait after a payout method is added or changed', min: 0, max: 720, unit: 'hours' },
      { path: 'payments.maxOpenWithdrawals', label: 'Open withdrawals per host', min: 1, max: 20, unit: 'count' },
      { path: 'payments.cribspotBearsMpesaCharges', label: 'CribSpot pays the M-PESA charges on refunds and payouts', min: 0, max: 1, unit: 'yesno' },
    ],
  },
  {
    title: 'Analytics',
    note: 'CribSpot keeps its own visit counts (ids only, no names or contact details) for the visitor funnel, and only from visitors who accept analytics.',
    fields: [{ path: 'analytics.eventRetentionDays', label: 'Keep visit events for', min: 1, max: 3650, unit: 'days' }],
  },
];

const get = (o: unknown, path: string): number => {
  const v = path.split('.').reduce((x: any, k) => x?.[k], o);
  return typeof v === 'boolean' ? (v ? 1 : 0) : (v as number);
};
function set<T>(o: T, path: string, v: number | boolean): T {
  const copy = JSON.parse(JSON.stringify(o));
  const keys = path.split('.');
  let x = copy;
  for (const k of keys.slice(0, -1)) x = x[k];
  x[keys[keys.length - 1]] = v;
  return copy;
}
const UNIT: Record<Field['unit'], string> = { hours: 'hours', days: 'days', count: '', kes: 'KES', percent: '%', chars: 'characters', yesno: '' };
const readable = (f: Field, v: number) => (f.unit === 'yesno' ? (v ? 'yes' : 'no') : f.unit === 'hours' ? formatHours(v) : f.unit === 'days' ? formatDays(v) : f.unit === 'kes' ? `KES ${v.toLocaleString('en-KE')}` : f.unit === 'percent' ? `${v}%` : String(v));

const slug = (t: string) => 'g-' + t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-$/, '');

export default function RulesPage() {
  const [data, setData] = useState<{ rules: PlatformRules; defaults: PlatformRules } | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = () =>
    apiGet<{ rules: PlatformRules; defaults: PlatformRules }>('/admin/platform-rules').then((r) => {
      if (r.ok && r.data) {
        setData(r.data);
        setDraft(Object.fromEntries(GROUPS.flatMap((g) => g.fields).map((f) => [f.path, String(get(r.data!.rules, f.path))])));
      } else setErr(r.error || 'The rules could not be loaded.');
    });
  useEffect(() => {
    void load();
  }, []);

  const problems = useMemo(() => {
    const out: Record<string, string> = {};
    for (const f of GROUPS.flatMap((g) => g.fields)) {
      const v = Number(draft[f.path]);
      if (draft[f.path] === '' || !Number.isInteger(v) || v < f.min || v > f.max) out[f.path] = `Enter a whole number from ${f.min} to ${f.max.toLocaleString('en-KE')}.`;
    }
    return out;
  }, [draft]);
  const changed = data ? GROUPS.flatMap((g) => g.fields).filter((f) => Number(draft[f.path]) !== get(data.rules, f.path)) : [];

  const save = async () => {
    if (!data) return;
    setErr(null);
    let rules = data.rules;
    for (const f of GROUPS.flatMap((g) => g.fields)) rules = set(rules, f.path, f.unit === 'yesno' ? draft[f.path] === '1' : Number(draft[f.path]));
    setBusy(true);
    const r = await apiPut<{ rules: PlatformRules; changed: string[] }>('/admin/platform-rules', { rules, reason: reason.trim() });
    setBusy(false);
    if (!r.ok) return setErr(r.error || 'Not saved.');
    forgetPlatformRules();
    notify(`Saved ${r.data?.changed.length ?? 0} change${r.data?.changed.length === 1 ? '' : 's'}. New bookings and listings use them from now on.`);
    setReason('');
    void load();
  };

  return (
    <RequirePermission anyOf={['MANAGE_PLATFORM_RULES']}>
      <div className="space-y-5">
        <PageHeader title="Rules and limits" description="The figures customers, guests, hosts and listers meet in the rules. Changes apply to new events only: running deadlines and existing bookings keep what they were given. Every change is recorded in the audit log." />
        {!data ? (
          err ? <p className="text-sm text-red-700">{err}</p> : <div className="h-40 animate-pulse rounded-xl bg-secondary" aria-busy="true" />
        ) : (
          <SettingsLayout sections={[...GROUPS.map((g) => [slug(g.title), g.title] as [string, string]), ['save', changed.length ? `Save (${changed.length})` : 'Save']]}>
            {GROUPS.map((g) => (
              <FormSection key={g.title} id={slug(g.title)} title={g.title} description={g.note}>
                <div className="grid gap-3 md:grid-cols-2">
                  {g.fields.map((f) => {
                    const id = `r-${f.path.replace(/\./g, '-')}`;
                    const v = Number(draft[f.path]);
                    return (
                      <div key={f.path}>
                        <Label htmlFor={id}>{f.label}</Label>
                        <div className="flex items-center gap-2">
                          {f.unit === 'yesno' ? (
                            <select id={id} value={draft[f.path] ?? '1'} onChange={(e) => setDraft((d) => ({ ...d, [f.path]: e.target.value }))} aria-describedby={`${id}-h`} className="h-10 rounded-md border bg-white px-3 text-sm">
                              <option value="1">Yes</option>
                              <option value="0">No</option>
                            </select>
                          ) : (
                            <Input id={id} inputMode="numeric" value={draft[f.path] ?? ''} onChange={(e) => setDraft((d) => ({ ...d, [f.path]: e.target.value.replace(/[^0-9]/g, '') }))} aria-invalid={!!problems[f.path]} aria-describedby={`${id}-h`} className="max-w-[10rem]" />
                          )}
                          <span className="text-sm text-[#5F6673]">{UNIT[f.unit]}</span>
                        </div>
                        <p id={`${id}-h`} className={`mt-1 text-xs ${problems[f.path] ? 'text-red-700' : 'text-[#5F6673]'}`}>
                          {problems[f.path] || `${Number.isFinite(v) ? readable(f, v) : ''} · default ${readable(f, get(data.defaults, f.path))}`}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </FormSection>
            ))}
            <FormSection id="save" title="Save the changes" description={changed.length ? `Changed: ${changed.map((f) => f.label).join(", ")}.` : undefined}>
              <Label htmlFor="r-reason">Reason for the change (kept in the audit log)</Label>
              <Textarea id="r-reason" rows={2} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
              {err ? (
                <p className="mt-2 text-sm text-red-700" role="alert">
                  {err}
                </p>
              ) : null}
              <div className="mt-3 flex items-center gap-3">
                <Button onClick={save} disabled={busy || !changed.length || Object.keys(problems).length > 0 || reason.trim().length < 3}>
                  {busy ? 'Saving…' : `Save ${changed.length || ''} change${changed.length === 1 ? '' : 's'}`.replace('  ', ' ')}
                </Button>
                <span className="text-sm text-[#5F6673]">{!changed.length ? 'No changes yet.' : reason.trim().length < 3 ? 'Give a reason to save.' : ''}</span>
              </div>
            </FormSection>
          </SettingsLayout>
        )}
      </div>
    </RequirePermission>
  );
}
