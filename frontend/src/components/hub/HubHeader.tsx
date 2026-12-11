'use client';
// frontend/src/components/hub/HubHeader.tsx — W7c (A-63): the hub's own header, over the photos.
// ≥ 1024 px: the white CribSpot logo, the service switch (Rentals · BnB Stays · For Sale "Soon"), Log in and
// "List your property" (white button, blue text). < 1024 px: the logo and a menu button opening a Sheet with the
// same destinations. A signed-in visitor gets "My dashboard" instead of "Log in".
import Link from 'next/link';
import Image from 'next/image';
import { Menu } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Sheet, SheetContent, SheetTitle, SheetTrigger, SheetClose } from '@/components/ui/sheet';
import { ROUTES, workspaceFor } from '@/lib/routes';
import { useSessionUser } from '@/lib/session';
import { FOR_SALE_ENABLED } from '@/lib/services';
import { cn } from '@/lib/utils';
import { hubDisplay, hubText } from './fonts';

const SERVICES = [
  { href: ROUTES.rentals, label: 'Rentals', soon: false },
  { href: ROUTES.stays ?? '/stays', label: 'BnB Stays', soon: false },
  { href: ROUTES.sale, label: 'For Sale', soon: !FOR_SALE_ENABLED },
];

const ring = 'focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#3FA9F5] focus-visible:ring-0';

function Soon({ inverse = false }: { inverse?: boolean }) {
  return (
    <Badge className={cn('rounded-full border-transparent bg-brand-red px-2 py-0.5 text-[11px] font-bold text-white shadow-none hover:bg-brand-red', inverse && 'ml-auto')}>
      Soon<span className="sr-only"> (coming soon)</span>
    </Badge>
  );
}

function Logo({ className }: { className?: string }) {
  return (
    <Link href="/" aria-label="CribSpot Kenya home" className={cn('flex items-center rounded-md', ring)}>
      {/* The real logo, drawn white over the dark photos. */}
      <Image src="/logo.svg" alt="" width={120} height={40} priority className={cn('w-auto brightness-0 invert', className)} />
    </Link>
  );
}

export function HubHeader() {
  const user = useSessionUser();
  const account = user ? { href: workspaceFor(user.role), label: 'My dashboard' } : { href: ROUTES.login, label: 'Log in' };
  return (
    <header className="hub-header absolute inset-x-0 top-0 z-10 flex items-center justify-between px-4 md:px-8 lg:px-12">
      <Logo className="h-8 lg:h-10" />

      <nav aria-label="Services" className="hidden gap-1.5 rounded-full border border-white/20 bg-white/[.12] p-[5px] lg:flex">
        {SERVICES.map((s) => (
          <Link key={s.label} href={s.href} className={cn('flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold text-white hover:bg-white/10', ring)}>
            {s.label}
            {s.soon ? <Soon /> : null}
          </Link>
        ))}
      </nav>

      <div className="hidden items-center gap-2.5 lg:flex">
        <Button asChild variant="ghost" className={cn('h-auto rounded-[10px] px-4 py-2.5 text-sm font-semibold text-white hover:bg-white/10 hover:text-white', ring)}>
          <Link href={account.href}>{account.label}</Link>
        </Button>
        <Button asChild className={cn('h-auto rounded-[10px] bg-white px-[18px] py-2.5 text-sm font-bold text-brand-blue hover:bg-white/90', ring)}>
          <Link href={ROUTES.listYourSpace}>List your property</Link>
        </Button>
      </div>

      <Sheet>
        <SheetTrigger asChild>
          <button
            type="button"
            aria-label="Open menu"
            className={cn('grid h-11 w-11 place-items-center rounded-xl border border-white/20 bg-white/[.08] text-white lg:hidden', ring)}
          >
            <Menu className="h-5 w-5" aria-hidden />
          </button>
        </SheetTrigger>
        <SheetContent side="right" className={cn(hubText.className, 'w-[82%] max-w-xs')}>
          <SheetTitle className={cn(hubDisplay.className, 'text-xl font-extrabold')}>Menu</SheetTitle>
          <nav aria-label="Services" className="mt-4 flex flex-col gap-1">
            {SERVICES.map((s) => (
              <SheetClose asChild key={s.label}>
                <Link href={s.href} className="flex items-center gap-2 rounded-lg px-3 py-3 text-base font-semibold text-brand-black hover:bg-secondary">
                  {s.label}
                  {s.soon ? <Soon inverse /> : null}
                </Link>
              </SheetClose>
            ))}
          </nav>
          <div className="mt-6 flex flex-col gap-2 border-t pt-6">
            <SheetClose asChild>
              <Button asChild variant="outline" className="w-full">
                <Link href={account.href}>{account.label}</Link>
              </Button>
            </SheetClose>
            <SheetClose asChild>
              <Button asChild className="w-full">
                <Link href={ROUTES.listYourSpace}>List your property</Link>
              </Button>
            </SheetClose>
          </div>
        </SheetContent>
      </Sheet>
    </header>
  );
}
