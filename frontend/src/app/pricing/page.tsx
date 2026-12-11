'use client';
// frontend/src/app/pricing/page.tsx — public packages page (W4-B3f). Packages are bought from the lister/host
// billing page, so every payment belongs to an account; this page shows what each package includes.
import Link from 'next/link';
import { PackageGrid } from '@/components/billing/PackageGrid';
import { usePublicPlans } from '@/components/billing/usePublicPlans';
import { Button } from '@/components/ui/button';
import { useSessionUser } from '@/lib/session';
import { loginTo } from '@/lib/routes';

const BILLING = '/dashboard/lister/billing';

export default function PricingPage() {
  const user = useSessionUser();
  const { plans, error } = usePublicPlans();
  const role = String(user?.role || '').toUpperCase();
  const lister = role === 'LISTER';

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 md:py-12">
      <header className="max-w-2xl">
        <h1 className="text-3xl font-bold tracking-tight md:text-4xl">Packages for listers and hosts</h1>
        <p className="mt-2 text-muted-foreground">A package lets you publish and feature listings for a set number of days. Rental packages cover monthly rentals, BnB packages cover stays, and Mixed packages cover both.</p>
      </header>

      {!user ? (
        <div className="mt-6 flex flex-col gap-3 rounded-xl border bg-accent p-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm">Packages are bought from your lister / host account, so you need one before paying.</p>
          <div className="flex gap-2">
            <Button asChild>
              <Link href="/signup">Create a lister account</Link>
            </Button>
            <Button variant="outline" asChild>
              <Link href={loginTo(BILLING)}>Sign in</Link>
            </Button>
          </div>
        </div>
      ) : !lister ? (
        <p className="mt-6 rounded-xl border bg-secondary p-4 text-sm">Packages are for lister / host accounts. Your account is a {role === 'RENTER' ? 'customer' : 'staff'} account, so it cannot buy packages.</p>
      ) : null}

      <section className="mt-8" aria-label="Packages">
        {plans === null ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-56 animate-pulse rounded-xl bg-secondary" />
            ))}
          </div>
        ) : error ? (
          <p className="rounded-xl border bg-white p-6 text-center">We could not load the packages. Please refresh the page.</p>
        ) : (
          <PackageGrid
            plans={plans}
            action={() =>
              lister ? (
                <Button className="w-full" asChild>
                  <Link href={BILLING}>Choose in billing</Link>
                </Button>
              ) : user ? null : (
                <Button className="w-full" variant="outline" asChild>
                  <Link href={loginTo(BILLING)}>Sign in to buy</Link>
                </Button>
              )
            }
          />
        )}
      </section>

      <section className="mt-10 grid gap-4 md:grid-cols-3">
        {[
          ['Publishing uses one listing allowance', 'Unpublishing does not return it, so edit a live listing instead of taking it down.'],
          ['Packages stack', 'Hold several at once; each keeps its own expiry date.'],
          ['When a package ends', 'Listings it covers move to spare allowance in your other packages, or are unpublished. Drafts are never touched.'],
        ].map(([t, d]) => (
          <div key={t} className="rounded-xl border bg-white p-4">
            <h2 className="font-semibold">{t}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{d}</p>
          </div>
        ))}
      </section>
    </div>
  );
}
