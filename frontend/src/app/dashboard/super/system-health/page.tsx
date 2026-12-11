'use client';
// W7-4 (T-123): System health — the readiness checks in plain words (GET /api/admin/system-health, VIEW_SYSTEM_LOGS).
import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, AlertTriangle, XCircle, RefreshCw } from 'lucide-react';
import RequirePermission from '@/components/super/RequirePermission';
import { Button } from '@/components/ui/button';
import { apiGet } from '@/lib/api';
import { dateTimeLabel } from '@/lib/format';
import { PageHeader, StatTile, StatusPill, TileSkeleton } from '@/components/dashboard/blocks';

type Check = { key: string; label: string; status: 'ok' | 'warn' | 'fail'; message: string; value?: number | string | null };
type Health = { ready: boolean; status: 'ok' | 'warn' | 'fail'; checks: Check[] };

const ICON = {
  ok: { Icon: CheckCircle2, cls: 'text-[#1D8A4E]', word: 'Working' },
  warn: { Icon: AlertTriangle, cls: 'text-[#8A5A00]', word: 'Needs a look' },
  fail: { Icon: XCircle, cls: 'text-[#B3261E]', word: 'Not working' },
} as const;

function Page() {
  const [h, setH] = useState<Health | null>(null);
  const [at, setAt] = useState<Date | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await apiGet<Health>('/admin/system-health');
    if (r.ok && r.data) {
      setH(r.data);
      setErr(null);
    } else setErr('System health could not be loaded. Try again.');
    setAt(new Date());
  }, []);
  useEffect(() => {
    void load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [load]);

  const counts = h ? { ok: h.checks.filter((c) => c.status === 'ok').length, warn: h.checks.filter((c) => c.status === 'warn').length, fail: h.checks.filter((c) => c.status === 'fail').length } : null;
  return (
    <div className="space-y-5">
      <PageHeader
        title="System health"
        description={`Checked every minute${at ? ` · last check ${dateTimeLabel(at)}` : ''}.`}
        actions={
          <Button type="button" variant="outline" onClick={() => void load()}>
            <RefreshCw className="mr-2 h-4 w-4" aria-hidden /> Check now
          </Button>
        }
      />
      <div aria-live="polite">
        {err ? <p className="rounded-xl bg-[#FDECEC] p-3 text-sm text-[#B3261E]">{err}</p> : null}
        {h ? (
          <p className={`rounded-xl p-3 text-sm font-medium ${h.status === 'ok' ? 'bg-[#E8F6EE] text-[#1D6B3E]' : h.status === 'warn' ? 'bg-[#FFF3D6] text-[#8A5A00]' : 'bg-[#FDECEC] text-[#B3261E]'}`}>
            {h.status === 'ok' ? 'Everything is working.' : h.status === 'warn' ? 'CribSpot is working; something needs a look.' : 'Something important is not working.'}
          </p>
        ) : null}
      </div>
      {counts ? (
        <section className="grid gap-3 sm:grid-cols-3" aria-label="Summary">
          <StatTile label="Working" value={String(counts.ok)} />
          <StatTile label="Needs a look" value={String(counts.warn)} className={counts.warn ? 'border-[#E8B04B]' : undefined} />
          <StatTile label="Not working" value={String(counts.fail)} className={counts.fail ? 'border-[#E5484D]' : undefined} />
        </section>
      ) : null}
      {h ? (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {h.checks.map((c) => {
            const { Icon, cls, word } = ICON[c.status];
            return (
              <li key={c.key} className="flex flex-col gap-2 rounded-[18px] border border-[#E8EBF0] bg-white p-4">
                <div className="flex items-start justify-between gap-2">
                  <p className="flex items-center gap-2 font-bold text-[#00214F]">
                    <Icon className={`h-5 w-5 shrink-0 ${cls}`} aria-hidden />
                    {c.label}
                  </p>
                  <StatusPill tone={c.status === 'ok' ? 'green' : c.status === 'warn' ? 'amber' : 'red'}>{word}</StatusPill>
                </div>
                <p className="text-sm text-[#5F6673]">{c.message}</p>
              </li>
            );
          })}
        </ul>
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

export default function SystemHealthPage() {
  return (
    <RequirePermission anyOf={['VIEW_SYSTEM_LOGS']}>
      <Page />
    </RequirePermission>
  );
}
