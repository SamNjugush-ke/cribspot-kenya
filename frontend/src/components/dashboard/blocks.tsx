'use client';
// frontend/src/components/dashboard/blocks.tsx — W7e (A-65): the dashboard building blocks of the approved design
// (docs/design/dashboards/README.md tokens): PageHeader, StatTile, QueueTile, SectionCard, DataTable, StatusPill,
// KeyValue, EmptyState, FormSection, SideSticky, Timeline, SidePanel and their loading skeletons.
// Presentation only: every value comes from the page (API data or settings, SC-21).
import Link from 'next/link';
import { useMemo, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Search, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

const card = 'rounded-[18px] border border-[#E8EBF0] bg-white';

/** Title (the page's only h1), a one-line description, actions on the right and optional tabs below. */
export function PageHeader({ title, description, actions, tabs }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; tabs?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="dash-h1">{title}</h1>
          {description ? <p className="mt-1 text-[15px] text-[#5F6673]">{description}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
      </div>
      {tabs}
    </div>
  );
}

export function StatTile({ label, value, hint, href, className }: { label: string; value: ReactNode; hint?: ReactNode; href?: string; className?: string }) {
  const body = (
    <>
      <span className="text-[13px] font-semibold text-[#5F6673]">{label}</span>
      {' '}
      <strong className="dash-display text-[26px] leading-tight text-[#00214F]">{value}</strong>
      {' '}
      {hint ? <span className="text-xs text-[#5F6673]">{hint}</span> : null}
    </>
  );
  const cls = cn(card, 'flex flex-col gap-1 p-4', className);
  return href ? (
    <Link href={href} className={cn(cls, 'dash-focus hover:border-[#CFE0F7]')}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

/** A work queue: a count, what it is, a link; red where action is overdue or disputed, amber where waiting. */
export function QueueTile({ count, label, hint, href, tone = 'plain' }: { count: number; label: string; hint?: string; href: string; tone?: 'plain' | 'amber' | 'red' }) {
  const t = tone === 'red' ? 'border-[#FFD0D0] bg-[#FFF6F6] text-[#B3261E]' : tone === 'amber' ? 'border-[#FFE1A8] bg-[#FFFBF2] text-[#8A5A00]' : 'border-[#E8EBF0] bg-white text-[#00214F]';
  return (
    <Link href={href} className={cn('dash-focus flex flex-col gap-1 rounded-2xl border p-3.5 text-[#1E1E1E]', t.split(' ').slice(0, 2).join(' '))}>
      <strong className={cn('dash-display text-[28px] leading-none', t.split(' ')[2])}>{count.toLocaleString('en-KE')}</strong>
      {' '}
      <span className="text-sm font-bold">{label}</span>
      {' '}
      {hint ? <span className="text-xs text-[#5F6673]">{hint}</span> : null}
    </Link>
  );
}

export function SectionCard({ title, href, linkLabel = 'See all', actions, children, className, id }: { title?: ReactNode; href?: string; linkLabel?: string; actions?: ReactNode; children: ReactNode; className?: string; id?: string }) {
  return (
    <section className={cn(card, 'flex min-w-0 flex-col gap-3 p-5', className)} aria-labelledby={title && id ? id : undefined}>
      {title || href || actions ? (
        <div className="flex items-center justify-between gap-3">
          {title ? (
            <h2 id={id} className="text-base font-bold text-[#00214F]">
              {title}
            </h2>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            {actions}
            {href ? (
              <Link href={href} className="dash-focus rounded text-sm font-bold text-[#004AAD] hover:text-[#003a8a]">
                {linkLabel}
              </Link>
            ) : null}
          </div>
        </div>
      ) : null}
      {children}
    </section>
  );
}

export type Tone = 'green' | 'amber' | 'blue' | 'grey' | 'red';
const TONES: Record<Tone, string> = {
  green: 'bg-[#E4F5EC] text-[#1D6B43]',
  amber: 'bg-[#FFF3D6] text-[#8A5A00]',
  blue: 'bg-[#EAF3FE] text-[#004AAD]',
  grey: 'bg-[#EEF1F5] text-[#3D4450]',
  red: 'bg-[#FDECEC] text-[#B3261E]',
};
/** Words always (never colour alone); red only for problems. */
export function StatusPill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={cn('inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-bold', TONES[tone])}>{children}</span>;
}

export function KeyValue({ rows, className }: { rows: [ReactNode, ReactNode][]; className?: string }) {
  return (
    <dl className={cn('grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm', className)}>
      {rows.map(([k, v], i) => (
        <div key={i} className="contents">
          <dt className="text-[#5F6673]">{k}</dt>
          <dd className="min-w-0 text-right font-semibold text-[#1E1E1E]">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Tells the user what to do next. */
export function EmptyState({ title, text, action }: { title: string; text?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-[#D7DCE3] px-6 py-10 text-center">
      <strong className="text-base text-[#00214F]">{title}</strong>
      {text ? <p className="max-w-md text-sm text-[#5F6673]">{text}</p> : null}
      {action ? <div className="mt-1">{action}</div> : null}
    </div>
  );
}

export function FormSection({ title, description, children, id }: { title: string; description?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section className={cn(card, 'flex flex-col gap-4 p-5')} aria-labelledby={id}>
      <div>
        <h2 id={id} className="text-base font-bold text-[#00214F]">
          {title}
        </h2>
        {description ? <p className="mt-1 text-sm text-[#5F6673]">{description}</p> : null}
      </div>
      {children}
    </section>
  );
}

/** The sticky side column of forms and detail pages (checklists, summaries, money). */
export function SideSticky({ children }: { children: ReactNode }) {
  return <aside className="flex flex-col gap-4 lg:sticky lg:top-20 lg:self-start">{children}</aside>;
}

export type TimelineItem = { when: ReactNode; text: ReactNode; tone?: Tone };
export function Timeline({ items }: { items: TimelineItem[] }) {
  const dot: Record<Tone, string> = { green: 'bg-[#1D8A4E]', amber: 'bg-[#8A5A00]', blue: 'bg-[#004AAD]', grey: 'bg-[#8A93A3]', red: 'bg-[#D62828]' };
  return (
    <ol className="flex flex-col">
      {items.map((it, i) => (
        <li key={i} className="flex gap-3 border-t border-[#F0F2F5] py-2 first:border-t-0">
          <span className={cn('mt-[7px] h-2 w-2 flex-none rounded-full', dot[it.tone ?? 'blue'])} aria-hidden />
          <span className="min-w-0 flex-1 text-sm leading-snug">{it.text}</span>
          <span className="flex-none text-xs text-[#5F6673]">{it.when}</span>
        </li>
      ))}
    </ol>
  );
}

/** The review panel beside a table (Withdrawals, Disputes): a labelled region with a close button. */
export function SidePanel({ title, onClose, children }: { title: ReactNode; onClose?: () => void; children: ReactNode }) {
  return (
    <aside className={cn(card, 'flex flex-col gap-4 p-5 lg:sticky lg:top-20 lg:self-start')} aria-label={typeof title === 'string' ? title : 'Review'}>
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-base font-bold text-[#00214F]">{title}</h2>
        {onClose ? (
          <Button type="button" variant="ghost" size="icon" className="h-8 w-8" onClick={onClose} aria-label="Close the review panel">
            <X className="h-4 w-4" aria-hidden />
          </Button>
        ) : null}
      </div>
      {children}
    </aside>
  );
}

/** One row of filter tabs (single choice). DataTable uses it; pages add a second group through `toolbarStart`. */
export function FilterTabs({ label, options, value, onChange }: { label: string; options: { value: string; label: string }[]; value?: string; onChange: (v: string) => void }) {
  return (
    <ToggleGroup type="single" value={value} onValueChange={(v) => v && onChange(v)} aria-label={label} className="flex flex-wrap justify-start gap-1 rounded-xl bg-[#EEF1F5] p-1">
      {options.map((f) => (
        <ToggleGroupItem key={f.value} value={f.value} className="dash-focus h-8 rounded-[9px] px-3 text-[13px] font-semibold data-[state=on]:bg-white data-[state=on]:shadow-sm">
          {f.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

export type Column<T> = { key: string; header: ReactNode; cell: (row: T) => ReactNode; className?: string; srOnlyHeader?: boolean };

/**
 * A table in a card: optional search (client-side over `searchText`), filter tabs (ToggleGroup), an empty state,
 * client-side pages and a row action column. Scrolls sideways inside its card on phones.
 */
export function DataTable<T>({
  caption,
  rows,
  columns,
  rowKey,
  searchText,
  searchLabel = 'Search',
  filters,
  filter,
  onFilter,
  empty,
  pageSize = 25,
  loading = false,
  toolbarStart,
  footer,
  filterLabel = 'Filter',
  rowAttrs,
}: {
  caption: string;
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string;
  searchText?: (row: T) => string;
  searchLabel?: string;
  filters?: { value: string; label: string }[];
  filter?: string;
  onFilter?: (v: string) => void;
  empty?: ReactNode;
  pageSize?: number;
  loading?: boolean;
  /** Shown first in the toolbar (e.g. Rentals | Stays tabs). */
  toolbarStart?: ReactNode;
  /** A line under the table, inside the card (counts, allowances, server paging). */
  footer?: ReactNode;
  /** Accessible name of the filter tabs. */
  filterLabel?: string;
  /** Extra attributes on each row (e.g. a test id). */
  rowAttrs?: (row: T) => Record<string, string>;
}) {
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const shown = useMemo(() => {
    const n = q.trim().toLowerCase();
    return n && searchText ? rows.filter((r) => searchText(r).toLowerCase().includes(n)) : rows;
  }, [rows, q, searchText]);
  const pages = Math.max(1, Math.ceil(shown.length / pageSize));
  const p = Math.min(page, pages);
  const slice = shown.slice((p - 1) * pageSize, p * pageSize);

  return (
    <div className={cn(card, 'flex min-w-0 flex-col')}>
      {searchText || filters || toolbarStart ? (
        <div className="flex flex-wrap items-center gap-3 border-b border-[#E8EBF0] p-3">
          {toolbarStart}
          {searchText ? (
            <label className="flex min-w-[200px] flex-1 items-center gap-2 rounded-[10px] bg-[#F4F6F9] px-3">
              <Search className="h-4 w-4 text-[#5F6673]" aria-hidden />
              <span className="sr-only">{searchLabel}</span>
              <Input
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  setPage(1);
                }}
                placeholder={searchLabel}
                className="h-9 border-0 bg-transparent px-0 shadow-none focus-visible:ring-0"
              />
            </label>
          ) : null}
          {filters ? (
            <FilterTabs label={filterLabel} options={filters} value={filter} onChange={(v) => onFilter?.(v)} />
          ) : null}
        </div>
      ) : null}
      <div className="overflow-x-auto">
        <Table>
          <TableCaption className="sr-only">{caption}</TableCaption>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              {columns.map((c) => (
                <TableHead key={c.key} className={cn('whitespace-nowrap text-xs font-bold text-[#5F6673]', c.className)}>
                  {c.srOnlyHeader ? <span className="sr-only">{c.header}</span> : c.header}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              Array.from({ length: 4 }, (_, i) => (
                <TableRow key={i}>
                  {columns.map((c) => (
                    <TableCell key={c.key}>
                      <div className="h-4 w-full max-w-[160px] animate-pulse rounded bg-[#EEF1F5]" />
                    </TableCell>
                  ))}
                </TableRow>
              ))
            ) : slice.length ? (
              slice.map((r) => (
                <TableRow key={rowKey(r)} {...rowAttrs?.(r)}>
                  {columns.map((c) => (
                    <TableCell key={c.key} className={cn('text-sm', c.className)}>
                      {c.cell(r)}
                    </TableCell>
                  ))}
                </TableRow>
              ))
            ) : (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={columns.length} className="p-4">
                  {empty ?? <EmptyState title="Nothing here yet" />}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
      {pages > 1 ? (
        <div className="flex items-center justify-between gap-3 border-t border-[#E8EBF0] px-4 py-2 text-sm text-[#5F6673]">
          <span>
            Page {p} of {pages}
          </span>
          <span className="flex gap-1">
            <Button type="button" variant="outline" size="icon" className="h-8 w-8" disabled={p <= 1} onClick={() => setPage(p - 1)} aria-label="Previous page">
              <ChevronLeft className="h-4 w-4" aria-hidden />
            </Button>
            <Button type="button" variant="outline" size="icon" className="h-8 w-8" disabled={p >= pages} onClick={() => setPage(p + 1)} aria-label="Next page">
              <ChevronRight className="h-4 w-4" aria-hidden />
            </Button>
          </span>
        </div>
      ) : null}
      {footer ? <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E8EBF0] px-4 py-2.5 text-sm text-[#5F6673]">{footer}</div> : null}
    </div>
  );
}

// Loading skeletons.
const bone = 'animate-pulse rounded bg-[#EEF1F5]';
export function TileSkeleton() {
  return (
    <div className={cn(card, 'flex flex-col gap-2 p-4')} aria-hidden>
      <div className={cn(bone, 'h-3 w-20')} />
      <div className={cn(bone, 'h-7 w-24')} />
    </div>
  );
}
export function SectionSkeleton({ lines = 3 }: { lines?: number }) {
  return (
    <div className={cn(card, 'flex flex-col gap-3 p-5')} aria-hidden>
      <div className={cn(bone, 'h-4 w-32')} />
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} className={cn(bone, 'h-4 w-full')} />
      ))}
    </div>
  );
}

/** The Settings archetype: section navigation on the left (anchors), cards on the right; one column on phones. */
export function SettingsLayout({ sections, children }: { sections: [id: string, label: string][]; children: ReactNode }) {
  return (
    <div className="grid gap-6 lg:grid-cols-[200px_minmax(0,1fr)]">
      <nav aria-label="Page sections" className="lg:sticky lg:top-20 lg:self-start">
        <ul className="flex flex-wrap gap-1 lg:flex-col">
          {sections.map(([id, label]) => (
            <li key={id}>
              <a href={`#${id}`} className="dash-focus block rounded-[10px] px-3 py-2 text-sm font-semibold text-[#1E1E1E] hover:bg-white">
                {label}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <div className="flex min-w-0 max-w-3xl flex-col gap-5">{children}</div>
    </div>
  );
}
