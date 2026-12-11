'use client';
// W7-5 (T-124): the visitor funnel for Rentals and BnB Stays from CribSpot's own events (GET /api/admin/analytics/funnel).
import { useEffect, useState } from 'react';
import RequirePermission from '@/components/super/RequirePermission';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { apiGet } from '@/lib/api';
import { FilterTabs, PageHeader, SectionCard, StatTile, TileSkeleton } from '@/components/dashboard/blocks';

type Step = { name: string; label: string; count: number };
type Funnel = { service: string; from: string; to: string; steps: Step[]; extra: Step[] };
const ymd = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Nairobi' }).format(d);

function Page() {
  const [service, setService] = useState<'RENTALS' | 'BNB'>('BNB');
  const [to, setTo] = useState(() => ymd(new Date()));
  const [from, setFrom] = useState(() => ymd(new Date(Date.now() - 29 * 86_400_000)));
  const [f, setF] = useState<Funnel | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setF(null);
    apiGet<Funnel>(`/admin/analytics/funnel?service=${service}&from=${from}&to=${to}`).then((r) => {
      if (r.ok && r.data) {
        setF(r.data);
        setErr(null);
      } else setErr(r.error || 'The funnel could not be loaded.');
    });
  }, [service, from, to]);
  const top = f?.steps[0]?.count || 0;

  const last = f?.steps[f.steps.length - 1]?.count ?? 0;
  return (
    <div className="space-y-5">
      <PageHeader
        title="Visitor funnel"
        description="CribSpot's own counts, without names or contact details. Home-page, search and viewing steps count only visitors who accepted analytics; the later steps count every completed action."
      />
      <div className="flex flex-wrap items-end gap-3">
        <FilterTabs label="Service" options={[{ value: 'RENTALS', label: 'Rentals' }, { value: 'BNB', label: 'BnB Stays' }]} value={service} onChange={(v) => setService(v as 'RENTALS' | 'BNB')} />
        <div>
          <Label htmlFor="funnel-from">From</Label>
          <Input id="funnel-from" type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="funnel-to">To</Label>
          <Input id="funnel-to" type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} />
        </div>
      </div>
      <div aria-live="polite">{err ? <p className="rounded-xl bg-[#FDECEC] p-3 text-sm text-[#B3261E]">{err}</p> : null}</div>
      {f ? (
        <>
          <section className="grid gap-3 sm:grid-cols-3" aria-label="Summary">
            <StatTile label={f.steps[0]?.label ?? 'First step'} value={top.toLocaleString('en-KE')} />
            <StatTile label={f.steps[f.steps.length - 1]?.label ?? 'Last step'} value={last.toLocaleString('en-KE')} />
            <StatTile label="From first to last step" value={top ? `${Math.round((last / top) * 100)}%` : '—'} />
          </section>
          <SectionCard title="Steps" id="funnel-steps">
            <ol className="space-y-3">
              {f.steps.map((s, i) => {
                const pct = top ? Math.round((s.count / top) * 100) : 0;
                const prev = i > 0 ? f.steps[i - 1].count : null;
                return (
                  <li key={s.name}>
                    <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                      <span className="font-semibold">
                        {i + 1}. {s.label}
                      </span>
                      <span>
                        <strong>{s.count.toLocaleString('en-KE')}</strong>
                        {prev ? <span className="text-[#5F6673]"> · {Math.round((s.count / prev) * 100)}% of the step before</span> : null}
                      </span>
                    </div>
                    <div className="mt-1.5 h-2.5 rounded-full bg-[#EEF1F5]" aria-hidden>
                      <div className="h-2.5 rounded-full bg-[#004AAD]" style={{ width: `${Math.min(100, pct)}%` }} />
                    </div>
                  </li>
                );
              })}
            </ol>
          </SectionCard>
          {f.extra.length ? (
            <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Other counts">
              {f.extra.map((s) => (
                <StatTile key={s.name} label={s.label} value={s.count.toLocaleString('en-KE')} />
              ))}
            </section>
          ) : null}
        </>
      ) : !err ? (
        <div className="grid gap-3 sm:grid-cols-3">
          {Array.from({ length: 3 }, (_, i) => (
            <TileSkeleton key={i} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

export default function FunnelPage() {
  return (
    <RequirePermission anyOf={['VIEW_ANALYTICS']}>
      <Page />
    </RequirePermission>
  );
}
