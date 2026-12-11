'use client';
// frontend/src/app/list-property/page.tsx — "List your space" (W4-B3f): what listers and hosts can do, the
// three steps, and the way in for each kind of visitor. Packages are bought in the lister/host billing page.
import { formatDays, usePlatformRules, within } from '@/lib/platformRules';
import Link from 'next/link';
import { BedDouble, Building2, CheckCircle2 } from 'lucide-react';
import { PackageGrid } from '@/components/billing/PackageGrid';
import { usePublicPlans } from '@/components/billing/usePublicPlans';
import { Button } from '@/components/ui/button';
import { useSessionUser } from '@/lib/session';
import { loginTo } from '@/lib/routes';

export default function ListYourSpacePage() {
  const rules = usePlatformRules();
  const user = useSessionUser();
  const { plans } = usePublicPlans();
  const role = String(user?.role || '').toUpperCase();

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 md:py-12">
      <section className="grid gap-6 lg:grid-cols-[1.3fr_1fr] lg:items-center">
        <div>
          <h1 className="text-3xl font-bold tracking-tight md:text-4xl">List your space on CribSpot</h1>
          <p className="mt-3 max-w-2xl text-muted-foreground">Let a home for months, or host guests for nights. One lister / host account covers both, with separate workspaces for your rentals and your BnB stays.</p>
          <div className="mt-5">
            {role === 'LISTER' ? (
              <div className="flex flex-wrap gap-2">
                <Button asChild>
                  <Link href="/dashboard/lister/list">Add a rental</Link>
                </Button>
                <Button variant="outline" asChild>
                  <Link href="/dashboard/lister/stays/new">Add a BnB stay</Link>
                </Button>
                <Button variant="ghost" asChild>
                  <Link href="/dashboard/lister/billing">Packages and billing</Link>
                </Button>
              </div>
            ) : user ? (
              <p className="rounded-xl border bg-secondary p-4 text-sm">
                You are signed in with a {role === 'RENTER' ? 'customer' : 'staff'} account. Listing needs a lister / host account: sign out and create one with another email address.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                <Button asChild>
                  <Link href="/signup">Create a lister account</Link>
                </Button>
                <Button variant="outline" asChild>
                  <Link href={loginTo('/dashboard/lister')}>Sign in</Link>
                </Button>
              </div>
            )}
          </div>
        </div>
        <ol className="space-y-3 rounded-2xl bg-brand-blue p-6 text-white">
          {['Create your lister / host account and confirm your email.', 'Choose a Rental, BnB or Mixed package in billing and pay with M-PESA.', 'Add your listing with photos, publish it and answer enquiries and booking requests.'].map((t, i) => (
            <li key={t} className="flex gap-3">
              <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white text-xs font-bold text-brand-blue">{i + 1}</span>
              <span>{t}</span>
            </li>
          ))}
        </ol>
      </section>

      <section className="mt-10 grid gap-4 md:grid-cols-2">
        <div className="rounded-xl border bg-white p-5">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <Building2 className="h-5 w-5 text-brand-blue" aria-hidden /> Monthly rentals
          </h2>
          <ul className="mt-3 space-y-2 text-sm">
            {['Units with monthly rent, bedrooms and bathrooms', 'Visitors reveal your phone or email, or message you', 'Feature a listing to show it first'].map((t) => (
              <li key={t} className="flex gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-brand-blue" aria-hidden /> {t}
              </li>
            ))}
          </ul>
        </div>
        <div className="rounded-xl border bg-white p-5">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <BedDouble className="h-5 w-5 text-brand-blue" aria-hidden /> BnB stays
          </h2>
          <ul className="mt-3 space-y-2 text-sm">
            {['Nightly price, one-off fees and discounts, and your calendar', `Guests request; you accept ${within(rules.bnb.timing.hostAnswerHours)} and choose when they pay`, `Pay now: guests pay CribSpot by M-PESA; you receive it less CribSpot's fee (${rules.currentFee?.description ?? '4%'}) ${rules.payments.releaseDelayDays ? `${formatDays(rules.payments.releaseDelayDays)} after check-in` : 'from the check-in date'}. On arrival or at check-out, guests pay you directly`].map((t) => (
              <li key={t} className="flex gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-brand-blue" aria-hidden /> {t}
              </li>
            ))}
          </ul>
        </div>
      </section>

      {plans && plans.length > 0 && (
        <section className="mt-10">
          <h2 className="mb-3 text-xl font-bold tracking-tight md:text-2xl">Packages</h2>
          <PackageGrid
            plans={plans}
            action={() => (
              <Button variant="outline" className="w-full" asChild>
                <Link href={role === 'LISTER' ? '/dashboard/lister/billing' : user ? '/pricing' : loginTo('/dashboard/lister/billing')}>{role === 'LISTER' ? 'Choose in billing' : user ? 'See details' : 'Sign in to buy'}</Link>
              </Button>
            )}
          />
        </section>
      )}
    </div>
  );
}
