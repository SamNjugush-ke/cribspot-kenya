'use client';
// frontend/src/app/dashboard/super/finance/fees/page.tsx — W6 (A-55, spec §7, §13): CribSpot's processing fee on
// pay-now bookings. Percentage, flat amount or ranges (bands on the booking total), an optional minimum and maximum,
// a live calculator, a required reason; each save is a new, audited version. Bookings keep the fee fixed when the
// host accepted them.
import { useEffect, useMemo, useState } from 'react';
import RequirePermission from '@/components/super/RequirePermission';
import { apiGet, apiPut } from '@/lib/api';
import { notify } from '@/lib/feedback';
import { computeFee, forgetPlatformRules, type FeeBand, type FeeSchedule } from '@/lib/platformRules';
import { dateTimeLabel, dayLabel } from '@/lib/format';
import { DataTable, EmptyState, FormSection, PageHeader, SideSticky, StatTile, StatusPill, type Column } from '@/components/dashboard/blocks';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

type Saved = FeeSchedule & { id: string; reason: string; createdAt: string };
type Kind = 'PERCENT' | 'FLAT' | 'RANGES';
type DraftBand = { upToKes: string; type: 'PERCENT' | 'FLAT'; value: string };
const kes = (n: number) => `KES ${n.toLocaleString('en-KE')}`;
const toBp = (pct: string) => Math.round(Number(pct) * 100);
const isNum = (v: string) => v.trim() !== '' && Number.isFinite(Number(v)) && Number(v) >= 0;

const versionCols = (currentId: string): Column<Saved>[] => [
  { key: 'v', header: 'Version', cell: (h) => <strong>{h.version}</strong> },
  { key: 'fee', header: 'Fee', cell: (h) => h.description },
  { key: 'when', header: 'Saved', cell: (h) => <span className="whitespace-nowrap">{dateTimeLabel(h.createdAt)}</span> },
  { key: 'why', header: 'Reason', cell: (h) => <span className="block min-w-[200px] whitespace-normal">{h.reason}</span> },
  { key: 'st', header: 'Status', cell: (h) => (h.id === currentId ? <StatusPill tone="green">In force</StatusPill> : <StatusPill tone="grey">Earlier</StatusPill>) },
];

export default function FeesPage() {
  const [data, setData] = useState<{ current: Saved; history: Saved[] } | null>(null);
  const [kind, setKind] = useState<Kind>('PERCENT');
  const [percent, setPercent] = useState('4');
  const [flat, setFlat] = useState('');
  const [bands, setBands] = useState<DraftBand[]>([{ upToKes: '5000', type: 'FLAT', value: '150' }, { upToKes: '', type: 'PERCENT', value: '4' }]);
  const [minFee, setMinFee] = useState('');
  const [maxFee, setMaxFee] = useState('');
  const [sample, setSample] = useState('21000');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = () =>
    apiGet<{ current: Saved; history: Saved[] }>('/admin/fee-schedule').then((r) => {
      if (!r.ok || !r.data) return setErr(r.error || 'The fee schedule could not be loaded.');
      setData(r.data);
      const c = r.data.current;
      setKind(c.type);
      setPercent(c.percentBp != null ? String(c.percentBp / 100) : '4');
      setFlat(c.flatKes != null ? String(c.flatKes) : '');
      if (c.bands?.length) setBands(c.bands.map((b) => ({ upToKes: b.upToKes == null ? '' : String(b.upToKes), type: b.type, value: String(b.type === 'PERCENT' ? (b.percentBp ?? 0) / 100 : b.flatKes ?? 0) })));
      setMinFee(c.minFeeKes != null ? String(c.minFeeKes) : '');
      setMaxFee(c.maxFeeKes != null ? String(c.maxFeeKes) : '');
    });
  useEffect(() => {
    void load();
  }, []);

  // The schedule being edited, in the server's shape (null while a field is invalid).
  const { schedule, problem } = useMemo(() => {
    const lim = { minFeeKes: minFee === '' ? null : Number(minFee), maxFeeKes: maxFee === '' ? null : Number(maxFee) };
    if ((minFee !== '' && !isNum(minFee)) || (maxFee !== '' && !isNum(maxFee))) return { schedule: null, problem: 'The minimum and maximum fee are whole KES amounts.' };
    if (lim.minFeeKes != null && lim.maxFeeKes != null && lim.maxFeeKes < lim.minFeeKes) return { schedule: null, problem: 'The maximum fee cannot be below the minimum.' };
    if (kind === 'PERCENT') {
      if (!isNum(percent) || Number(percent) > 100) return { schedule: null, problem: 'Enter a percentage from 0 to 100.' };
      return { schedule: { type: kind, percentBp: toBp(percent), flatKes: null, bands: null, ...lim }, problem: null };
    }
    if (kind === 'FLAT') {
      if (!isNum(flat) || !Number.isInteger(Number(flat))) return { schedule: null, problem: 'Enter the flat fee in whole KES.' };
      return { schedule: { type: kind, percentBp: null, flatKes: Number(flat), bands: null, ...lim }, problem: null };
    }
    const out: FeeBand[] = [];
    for (let i = 0; i < bands.length; i++) {
      const b = bands[i];
      const last = i === bands.length - 1;
      if (!last && (!isNum(b.upToKes) || (i > 0 && Number(b.upToKes) <= Number(bands[i - 1].upToKes)))) return { schedule: null, problem: `Band ${i + 1}: enter an upper limit above the band before.` };
      if (!isNum(b.value) || (b.type === 'PERCENT' && Number(b.value) > 100)) return { schedule: null, problem: `Band ${i + 1}: enter ${b.type === 'PERCENT' ? 'a percentage from 0 to 100' : 'a whole KES amount'}.` };
      out.push({ upToKes: last ? null : Number(b.upToKes), type: b.type, ...(b.type === 'PERCENT' ? { percentBp: toBp(b.value) } : { flatKes: Number(b.value) }) });
    }
    return { schedule: { type: kind, percentBp: null, flatKes: null, bands: out, ...lim }, problem: null };
  }, [kind, percent, flat, bands, minFee, maxFee]);

  const amounts = [1000, 5000, 21000, 60000, 150000];
  const sampleAmount = Number(sample) || 0;

  const save = async () => {
    if (!schedule) return;
    setErr(null);
    setBusy(true);
    const body = { type: schedule.type, ...(schedule.type === 'PERCENT' ? { percentBp: schedule.percentBp } : schedule.type === 'FLAT' ? { flatKes: schedule.flatKes } : { bands: schedule.bands }), minFeeKes: schedule.minFeeKes, maxFeeKes: schedule.maxFeeKes };
    const r = await apiPut<{ current: Saved }>('/admin/fee-schedule', { schedule: body, reason: reason.trim() });
    setBusy(false);
    if (!r.ok) return setErr(r.error || 'Not saved.');
    forgetPlatformRules();
    notify(`Fee schedule version ${r.data?.current.version} saved. Bookings accepted from now on use it.`);
    setReason('');
    void load();
  };

  return (
    <RequirePermission anyOf={['MANAGE_PLATFORM_FEES']}>
      <div className="space-y-5">
        <PageHeader title="Fees" description="CribSpot's processing fee on bookings paid through CribSpot (pay now). It is fixed for each booking when the host accepts it and taken from the host's earnings. Withdrawals carry no fee. Every change is a new version and is recorded in the audit log." />
        {!data ? (
          err ? <p className="text-sm text-red-700" role="alert">{err}</p> : <div className="h-40 animate-pulse rounded-xl bg-[#EEF1F5]" aria-busy="true" />
        ) : (
          <>
            <section className="grid gap-3 sm:grid-cols-3" aria-label="Fee in force">
              <StatTile label="In force now" value={<span data-testid="fee-current">{data.current.description}</span>} hint={`Version ${data.current.version}`} />
              <StatTile label="Since" value={dayLabel(data.current.createdAt)} hint={dateTimeLabel(data.current.createdAt)} />
              <StatTile label="Versions" value={String(data.history.length)} hint="Each change is a new version" />
            </section>
            <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">

            <FormSection id="fee-edit" title="Change the fee" description="Applies to bookings accepted after saving.">
              <fieldset>
                <legend className="mb-2 text-sm font-medium">Fee type</legend>
                <div className="flex flex-wrap gap-2">
                  {(['PERCENT', 'FLAT', 'RANGES'] as Kind[]).map((k) => (
                    <label key={k} className={`cursor-pointer rounded-lg border px-3 py-2 text-sm ${kind === k ? 'border-primary bg-primary/5 font-medium' : ''}`}>
                      <input type="radio" name="fee-kind" value={k} checked={kind === k} onChange={() => setKind(k)} className="mr-2" />
                      {k === 'PERCENT' ? 'Percentage' : k === 'FLAT' ? 'Flat amount' : 'Ranges'}
                    </label>
                  ))}
                </div>
              </fieldset>
              {kind === 'PERCENT' ? (
                <div>
                  <Label htmlFor="fee-percent">Percentage of the booking total</Label>
                  <div className="flex items-center gap-2">
                    <Input id="fee-percent" inputMode="decimal" value={percent} onChange={(e) => setPercent(e.target.value.replace(/[^0-9.]/g, ''))} className="max-w-[8rem]" />
                    <span className="text-sm text-[#5F6673]">%</span>
                  </div>
                </div>
              ) : kind === 'FLAT' ? (
                <div>
                  <Label htmlFor="fee-flat">Flat fee per booking</Label>
                  <div className="flex items-center gap-2">
                    <span className="text-sm text-[#5F6673]">KES</span>
                    <Input id="fee-flat" inputMode="numeric" value={flat} onChange={(e) => setFlat(e.target.value.replace(/[^0-9]/g, ''))} className="max-w-[10rem]" />
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <p className="text-sm text-[#5F6673]">Bands on the booking total, lowest first. The last band has no upper limit.</p>
                  {bands.map((b, i) => {
                    const last = i === bands.length - 1;
                    return (
                      <div key={i} className="flex flex-wrap items-end gap-2 rounded-lg border p-2">
                        <div>
                          <Label htmlFor={`band-${i}-up`}>{last ? 'Above the band before' : 'Up to (KES)'}</Label>
                          <Input id={`band-${i}-up`} inputMode="numeric" disabled={last} value={last ? '' : b.upToKes} placeholder={last ? 'no limit' : ''} onChange={(e) => setBands((bs) => bs.map((x, j) => (j === i ? { ...x, upToKes: e.target.value.replace(/[^0-9]/g, '') } : x)))} className="w-32" />
                        </div>
                        <div>
                          <Label htmlFor={`band-${i}-type`}>Charge</Label>
                          <select id={`band-${i}-type`} value={b.type} onChange={(e) => setBands((bs) => bs.map((x, j) => (j === i ? { ...x, type: e.target.value as 'PERCENT' | 'FLAT' } : x)))} className="h-10 rounded-md border bg-white px-2 text-sm">
                            <option value="PERCENT">Percentage</option>
                            <option value="FLAT">Flat KES</option>
                          </select>
                        </div>
                        <div>
                          <Label htmlFor={`band-${i}-v`}>{b.type === 'PERCENT' ? '%' : 'KES'}</Label>
                          <Input id={`band-${i}-v`} inputMode="decimal" value={b.value} onChange={(e) => setBands((bs) => bs.map((x, j) => (j === i ? { ...x, value: e.target.value.replace(/[^0-9.]/g, '') } : x)))} className="w-24" />
                        </div>
                        {bands.length > 1 ? (
                          <Button type="button" variant="outline" size="sm" onClick={() => setBands((bs) => bs.filter((_, j) => j !== i))}>
                            Remove band {i + 1}
                          </Button>
                        ) : null}
                      </div>
                    );
                  })}
                  {bands.length < 20 ? (
                    <Button type="button" variant="outline" size="sm" onClick={() => setBands((bs) => [...bs.slice(0, -1), { upToKes: '', type: 'PERCENT', value: '4' }, bs[bs.length - 1]])}>
                      Add a band
                    </Button>
                  ) : null}
                </div>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="fee-min">Minimum fee (optional, KES)</Label>
                  <Input id="fee-min" inputMode="numeric" value={minFee} onChange={(e) => setMinFee(e.target.value.replace(/[^0-9]/g, ''))} />
                </div>
                <div>
                  <Label htmlFor="fee-max">Maximum fee (optional, KES)</Label>
                  <Input id="fee-max" inputMode="numeric" value={maxFee} onChange={(e) => setMaxFee(e.target.value.replace(/[^0-9]/g, ''))} />
                </div>
              </div>
              {problem ? (
                <p className="text-sm text-red-700" role="alert">
                  {problem}
                </p>
              ) : null}

              <div>
                <Label htmlFor="fee-reason">Reason for the change (kept in the audit log)</Label>
                <Textarea id="fee-reason" rows={2} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
              </div>
              {err ? (
                <p className="text-sm text-red-700" role="alert">
                  {err}
                </p>
              ) : null}
              <div className="flex items-center gap-3">
                <Button onClick={save} disabled={busy || !schedule || reason.trim().length < 3}>
                  {busy ? 'Saving…' : 'Save as a new version'}
                </Button>
                <span className="text-sm text-[#5F6673]">{!schedule ? 'Fix the fields above.' : reason.trim().length < 3 ? 'Give a reason to save.' : 'Applies to bookings accepted after saving.'}</span>
              </div>
            </FormSection>
            <SideSticky>
                <section className="rounded-[18px] border border-[#E8EBF0] bg-white p-5" aria-live="polite" aria-labelledby="fee-calc-h">
                  <h2 id="fee-calc-h" className="text-base font-bold text-[#00214F]">Calculator</h2>
                  <div className="mt-2 flex items-center gap-2">
                    <Label htmlFor="fee-sample">Booking total</Label>
                    <Input id="fee-sample" inputMode="numeric" value={sample} onChange={(e) => setSample(e.target.value.replace(/[^0-9]/g, ''))} className="w-32" />
                  </div>
                  {schedule ? (
                    <>
                      <p className="mt-2 text-sm" data-testid="fee-calc">
                        Guest pays {kes(sampleAmount)} · CribSpot fee {kes(computeFee(schedule, sampleAmount))} · host receives {kes(sampleAmount - computeFee(schedule, sampleAmount))}
                      </p>
                      <table className="mt-2 w-full text-left text-sm">
                        <thead>
                          <tr className="text-[#5F6673]">
                            <th className="font-medium">Booking total</th>
                            <th className="font-medium">Fee</th>
                            <th className="font-medium">Host receives</th>
                          </tr>
                        </thead>
                        <tbody>
                          {amounts.map((a) => (
                            <tr key={a}>
                              <td>{kes(a)}</td>
                              <td>{kes(computeFee(schedule, a))}</td>
                              <td>{kes(a - computeFee(schedule, a))}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </>
                  ) : null}
                </section>
            </SideSticky>
            </div>

            <section aria-labelledby="fee-versions" className="space-y-3">
              <h2 id="fee-versions" className="text-base font-bold text-[#00214F]">
                Versions
              </h2>
              <DataTable
                caption="Fee schedule versions"
                rows={data.history}
                columns={versionCols(data.current.id)}
                rowKey={(h) => h.id}
                pageSize={10}
                empty={<EmptyState title="No earlier versions" />}
              />
            </section>
          </>
        )}
      </div>
    </RequirePermission>
  );
}
