'use client';
// frontend/src/components/Header.tsx — the public site header (W4-B2, §18; rebuilt in W7d, A-64, to the approved
// landing design, docs/design/landing/): white, sticky, blurred; the logo; the service pill switch Rentals ·
// BnB Stays · For Sale ("Soon" while FOR_SALE_ENABLED is off) with the current service filled blue and
// aria-current="page"; Log in (or the account menu); the primary button "List your property", or "Host your
// place" on BnB Stays pages. Below 1024 px: the logo and a menu button opening a Sheet (as on the hub).
// Every public page except the hub ("/" has its own header over the photos).
import Link from 'next/link';
import Image from 'next/image';
import { usePathname, useRouter } from 'next/navigation';
import { ChevronDown, HelpCircle, LayoutDashboard, LogOut, Menu, MessageSquare } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ROUTES, roleName, workspaceFor } from '@/lib/routes';
import { useSessionUser, signOut } from '@/lib/session';
import { FOR_SALE_ENABLED } from '@/lib/services';
import { listHrefFor } from '@/components/landing/ListYourPlaceLink';
import { hubDisplay, hubText } from '@/components/hub/fonts';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Sheet, SheetClose, SheetContent, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

function initials(name?: string, email?: string) {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length) return ((parts[0][0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase();
  return (email?.[0] || 'A').toUpperCase();
}

function Soon() {
  return (
    <Badge className="rounded-full border-transparent bg-brand-red px-[7px] py-px text-[11px] font-bold text-white shadow-none hover:bg-brand-red">
      Soon<span className="sr-only"> (coming soon)</span>
    </Badge>
  );
}

const SERVICES = [
  { href: ROUTES.rentals, label: 'Rentals', match: ['/browse', '/rentals', '/properties', '/counties', '/areas', '/featured'], soon: false },
  { href: ROUTES.stays ?? '/stays', label: 'BnB Stays', match: ['/stays'], soon: false },
  { href: ROUTES.sale, label: 'For Sale', match: ['/sale'], soon: !FOR_SALE_ENABLED },
];

export function Header() {
  const router = useRouter();
  const pathname = usePathname() || '/';
  const user = useSessionUser();
  const onStays = pathname === '/stays' || pathname.startsWith('/stays/');
  const primary = { href: listHrefFor(user?.role, onStays ? 'stays' : 'rentals'), label: onStays ? 'Host your place' : 'List your property' };
  const active = (match: string[]) => match.some((m) => pathname === m || pathname.startsWith(m + '/'));
  const name = user?.name?.trim() || user?.email?.split('@')[0] || 'Account';
  const doSignOut = () => {
    signOut();
    router.replace(ROUTES.login);
  };

  return (
    <header className={cn('site-header sticky top-0 z-40 border-b border-[#ECEEF1] bg-white/[.92] backdrop-blur-[10px]', hubDisplay.variable, hubText.className)}>
      <div className="mx-auto flex max-w-[1280px] items-center justify-between gap-3 px-4 py-2.5 md:px-6 lg:py-3.5">
        <Link href="/" className="lp-focus flex shrink-0 items-center rounded-md" aria-label="CribSpot Kenya home">
          <Image src="/logo.svg" alt="" width={120} height={40} priority className="h-9 w-auto lg:h-10" />
        </Link>

        <nav aria-label="Services" className="hidden gap-1 rounded-full bg-[#F4F4F4] p-1 lg:flex">
          {SERVICES.map((s) => {
            const on = active(s.match);
            return (
              <Link
                key={s.label}
                href={s.href}
                aria-current={on ? 'page' : undefined}
                className={cn('lp-focus flex items-center gap-1.5 rounded-full px-4 py-2 text-sm', on ? 'bg-brand-blue font-bold text-white' : 'font-semibold text-[#1E1E1E] hover:bg-white')}
              >
                {s.label}
                {s.soon ? <Soon /> : null}
              </Link>
            );
          })}
        </nav>

        <div className="hidden items-center gap-2 lg:flex">
          {user ? (
            <DropdownMenu>
              <DropdownMenuTrigger className="lp-focus inline-flex items-center gap-2 rounded-full border py-1 pl-1 pr-2 text-sm hover:bg-secondary" aria-label="Account menu">
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-brand-blue text-xs font-semibold text-white">{initials(user.name, user.email)}</span>
                <span className="max-w-[9rem] truncate">{name}</span>
                <ChevronDown className="h-4 w-4 text-muted-foreground" aria-hidden />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuLabel className="font-normal">
                  <div className="truncate text-sm font-medium">{name}</div>
                  <div className="text-xs text-muted-foreground">{roleName(user.role)}</div>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => router.push(workspaceFor(user.role))}>
                  <LayoutDashboard className="mr-2 h-4 w-4" aria-hidden /> My workspace
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => router.push(ROUTES.messages)}>
                  <MessageSquare className="mr-2 h-4 w-4" aria-hidden /> Messages
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={doSignOut}>
                  <LogOut className="mr-2 h-4 w-4" aria-hidden /> Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <Link href={ROUTES.login} className="lp-focus rounded-[10px] px-3.5 py-2.5 text-sm font-semibold text-[#1E1E1E] hover:bg-[#F4F4F4]">
              Log in
            </Link>
          )}
          <Link href={primary.href} className="lp-focus rounded-[10px] bg-brand-blue px-4 py-2.5 text-sm font-bold text-white hover:bg-[#003a8a]">
            {primary.label}
          </Link>
        </div>

        <Sheet>
          <SheetTrigger asChild>
            <button type="button" aria-label="Open menu" className="lp-focus grid h-11 w-11 place-items-center rounded-xl border border-[#E2E5EA] text-[#1E1E1E] lg:hidden">
              <Menu className="h-5 w-5" aria-hidden />
            </button>
          </SheetTrigger>
          <SheetContent side="right" className={cn(hubText.className, 'w-[82%] max-w-xs')}>
            <SheetTitle className={cn(hubDisplay.className, 'text-xl font-extrabold')}>Menu</SheetTitle>
            <nav aria-label="Services" className="mt-4 flex flex-col gap-1">
              {SERVICES.map((s) => (
                <SheetClose asChild key={s.label}>
                  <Link
                    href={s.href}
                    aria-current={active(s.match) ? 'page' : undefined}
                    className={cn('flex items-center gap-2 rounded-lg px-3 py-3 text-base font-semibold', active(s.match) ? 'bg-[#EAF3FE] text-brand-blue' : 'text-[#1E1E1E] hover:bg-secondary')}
                  >
                    {s.label}
                    {s.soon ? <Soon /> : null}
                  </Link>
                </SheetClose>
              ))}
              <SheetClose asChild>
                <Link href={ROUTES.help} className="flex items-center gap-2 rounded-lg px-3 py-3 text-base text-[#1E1E1E] hover:bg-secondary">
                  <HelpCircle className="h-5 w-5 text-brand-blue" aria-hidden /> Help
                </Link>
              </SheetClose>
            </nav>
            <div className="mt-6 flex flex-col gap-2 border-t pt-6">
              {user ? (
                <>
                  <p className="px-1 text-sm text-[#4A5160]">
                    Signed in as <span className="font-medium text-[#1E1E1E]">{name}</span> · {roleName(user.role)}
                  </p>
                  <SheetClose asChild>
                    <Button asChild variant="outline" className="w-full">
                      <Link href={workspaceFor(user.role)}>My workspace</Link>
                    </Button>
                  </SheetClose>
                  <Button type="button" variant="ghost" className="w-full" onClick={doSignOut}>
                    Sign out
                  </Button>
                </>
              ) : (
                <SheetClose asChild>
                  <Button asChild variant="outline" className="w-full">
                    <Link href={ROUTES.login}>Log in</Link>
                  </Button>
                </SheetClose>
              )}
              <SheetClose asChild>
                <Button asChild className="w-full">
                  <Link href={primary.href}>{primary.label}</Link>
                </Button>
              </SheetClose>
            </div>
          </SheetContent>
        </Sheet>
      </div>
    </header>
  );
}
