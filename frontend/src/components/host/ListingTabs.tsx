'use client';
// frontend/src/components/host/ListingTabs.tsx — W7g (A-65, HostListings board): the Rentals | Stays switch at the top
// of the listings table. The two services keep separate tables (§16.9), so each tab is a link to its own route; the
// Stays tab shows only while BnB Stays is on.
import Link from 'next/link';
import { MoreHorizontal } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

export function ListingTabs({ current, showStays }: { current: 'rentals' | 'stays'; showStays: boolean }) {
  const tabs = [
    { key: 'rentals', label: 'Rentals', href: '/dashboard/lister/listings' },
    ...(showStays ? [{ key: 'stays', label: 'Stays', href: '/dashboard/lister/stays' }] : []),
  ];
  return (
    <nav aria-label="Listing type" className="flex gap-1 rounded-xl bg-[#EEF1F5] p-1">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          aria-current={t.key === current ? 'page' : undefined}
          className={cn(
            'dash-focus inline-flex h-8 items-center rounded-[9px] px-3 text-[13px] font-semibold text-[#3D4450]',
            t.key === current && 'bg-white text-[#00214F] shadow-sm'
          )}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

export type RowAction = { label: string; onSelect?: () => void; href?: string; destructive?: boolean; disabled?: boolean; external?: boolean };

/** The row's "More" menu: every action the old row buttons offered, each with its own confirmation (unchanged). */
export function RowMenu({ label, actions }: { label: string; actions: (RowAction | 'separator')[] }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" size="sm" variant="outline" aria-label={`More actions for ${label}`}>
          <MoreHorizontal className="h-4 w-4" aria-hidden />
          <span className="ml-1 hidden sm:inline">More</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[200px]">
        {actions.map((a, i) =>
          a === 'separator' ? (
            <DropdownMenuSeparator key={`s${i}`} />
          ) : a.href ? (
            <DropdownMenuItem key={a.label} asChild disabled={a.disabled}>
              <Link href={a.href} target={a.external ? '_blank' : undefined}>
                {a.label}
              </Link>
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem key={a.label} disabled={a.disabled} onSelect={() => a.onSelect?.()} className={a.destructive ? 'text-[#B3261E] focus:text-[#B3261E]' : undefined}>
              {a.label}
            </DropdownMenuItem>
          )
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The listing cell: a small cover and the title with one line under it. */
export function ListingCell({ cover, title, href, sub }: { cover?: string | null; title: string; href?: string; sub?: ReactNode }) {
  return (
    <div className="flex min-w-[220px] items-center gap-3">
      <div className="h-11 w-14 flex-none overflow-hidden rounded-lg bg-[#EEF1F5]">
        {cover ? (
          // eslint-disable-next-line @next/next/no-img-element -- photo from the API origin
          <img src={cover} alt="" className="h-full w-full object-cover" />
        ) : null}
      </div>
      <div className="min-w-0">
        {href ? (
          <Link href={href} className="dash-focus block truncate rounded font-semibold text-[#00214F] hover:text-[#004AAD]">
            {title}
          </Link>
        ) : (
          <strong className="block truncate text-[#00214F]">{title}</strong>
        )}
        {sub ? <div className="truncate text-xs text-[#5F6673]">{sub}</div> : null}
      </div>
    </div>
  );
}
