'use client';
// frontend/src/components/site/MobileBottomNav.tsx — mobile bottom navigation on public pages (W4-B2, §18):
// Explore · Saved · Trips (once B4 adds the page) · Messages · Account. Signed-out taps go to sign-in and come back.

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Bookmark, Compass, Inbox, MessageSquare, UserRound } from 'lucide-react';
import { cn } from '@/lib/utils';
import { loginTo, ROUTES, savedFor, workspaceFor } from '@/lib/routes';
import { useSessionUser } from '@/lib/session';

export function MobileBottomNav() {
  const pathname = usePathname() || '/';
  const user = useSessionUser();
  const gated = (href: string) => (user ? href : loginTo(href));
  const saved = savedFor(user?.role) ?? workspaceFor(user?.role);
  const items = [
    { label: 'Explore', href: ROUTES.rentals, icon: Compass, on: pathname === '/' || pathname.startsWith('/browse') || pathname.startsWith('/stays') },
    { label: 'Saved', href: gated(saved), icon: Bookmark, on: pathname.includes('/saved') },
    ROUTES.trips ? { label: 'Trips', href: gated(ROUTES.trips), icon: Inbox, on: pathname.startsWith(ROUTES.trips) } : null,
    { label: 'Messages', href: gated(ROUTES.messages), icon: MessageSquare, on: pathname.startsWith(ROUTES.messages) },
    { label: 'Account', href: user ? workspaceFor(user.role) : ROUTES.login, icon: UserRound, on: pathname === '/login' },
  ].filter(Boolean) as { label: string; href: string; icon: typeof Compass; on: boolean }[];
  return (
    <nav aria-label="Quick navigation" className="fixed inset-x-0 bottom-0 z-40 border-t bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden">
      <ul className={cn("mx-auto grid max-w-md", items.length === 5 ? "grid-cols-5" : "grid-cols-4")}>
        {items.map((i) => (
          <li key={i.label}>
            <Link
              href={i.href}
              aria-current={i.on ? 'page' : undefined}
              className={cn('flex min-h-[56px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium', i.on ? 'text-brand-blue' : 'text-muted-foreground')}
            >
              <i.icon className="h-5 w-5" aria-hidden />
              {i.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
