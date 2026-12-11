'use client';
// frontend/src/components/billing/PackageGrid.tsx — packages grouped by type with a Rental | BnB Stays | Mixed
// switch (§16.6 UI). Types with no package for sale are not offered. The action button is supplied by the
// caller (sign in to buy on public pages; buy or extend on the billing page).

import { useMemo, useState, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import { allowanceLines, durationLabel, priceLabel, SCOPE_HINT, SCOPE_LABEL, scopeOf, type PackagePlan, type PlanScope } from '@/lib/packages';
import { cn } from '@/lib/utils';

const ORDER: PlanScope[] = ['RENTAL', 'BNB', 'MIXED'];

export function PackageGrid<P extends PackagePlan>({ plans, action, badge }: { plans: P[]; action: (p: P) => ReactNode; badge?: (p: P) => ReactNode }) {
  const scopes = useMemo(() => ORDER.filter((s) => plans.some((p) => scopeOf(p) === s)), [plans]);
  const [chosen, setChosen] = useState<PlanScope | null>(null);
  const scope = chosen && scopes.includes(chosen) ? chosen : scopes[0];
  const shown = plans.filter((p) => scopeOf(p) === scope).sort((a, b) => a.price - b.price);
  if (!plans.length) return <p className="rounded-xl border bg-white p-6 text-center text-muted-foreground">No packages are on sale right now. Please check again soon.</p>;

  return (
    <div>
      {scopes.length > 1 && (
        <div role="radiogroup" aria-label="Package type" className="mb-4 inline-flex rounded-xl bg-secondary p-1">
          {scopes.map((s) => (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={s === scope}
              onClick={() => setChosen(s)}
              className={cn('rounded-lg px-4 py-2 text-sm font-semibold', s === scope ? 'bg-white text-brand-blue shadow-sm' : 'text-foreground/70 hover:text-foreground')}
            >
              {SCOPE_LABEL[s]}
            </button>
          ))}
        </div>
      )}
      <p className="mb-4 text-sm text-muted-foreground">{SCOPE_HINT[scope]}</p>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map((p) => (
          <article key={p.id} className="flex flex-col rounded-xl border bg-white p-5 shadow-card">
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-lg font-semibold">{p.name}</h3>
              {badge?.(p)}
            </div>
            <p className="mt-2">
              <span className="text-3xl font-bold text-brand-blue">{priceLabel(p)}</span>{' '}
              <span className="text-sm text-muted-foreground">{durationLabel(p)}</span>
            </p>
            <ul className="mt-4 flex-1 space-y-1.5 text-sm">
              {allowanceLines(p).map((l) => (
                <li key={l} className="flex items-center gap-2">
                  <Check className="h-4 w-4 shrink-0 text-brand-blue" aria-hidden /> {l}
                </li>
              ))}
            </ul>
            <div className="mt-5">{action(p)}</div>
          </article>
        ))}
      </div>
    </div>
  );
}
