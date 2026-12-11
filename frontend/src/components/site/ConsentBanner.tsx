'use client';
// W7-5 (T-124): the cookie and analytics choice. Until the visitor chooses: no Google Analytics, no CribSpot visit
// counts, and only non-personalised ads (A-61). "Cookie choices" in the footer opens it again.
import Link from 'next/link';
import { setConsent, useConsent } from '@/lib/consent';
import { Button } from '@/components/ui/button';

export function ConsentBanner() {
  const consent = useConsent();
  if (consent !== null) return null; // undefined: not read yet; a choice: nothing to ask
  return (
    <section
      role="region"
      aria-label="Cookie choices"
      className="fixed inset-x-2 bottom-2 z-[60] mx-auto max-w-3xl rounded-xl border bg-white p-4 shadow-lg md:inset-x-4 md:bottom-4"
    >
      <p className="text-sm text-gray-700">
        We use cookies to keep CribSpot running smoothly, improve your browsing experience, understand how our website is used and show you relevant ads. <Link href="/terms" className="font-medium text-brand-blue underline">Learn more</Link>.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="button" onClick={() => setConsent('analytics')}>
          Accept all
        </Button>
        <Button type="button" variant="outline" onClick={() => setConsent('essential')}>
          Essential only
        </Button>
      </div>
    </section>
  );
}

/** Footer link: clears the choice so the banner asks again. */
export function CookieChoicesLink({ className }: { className?: string }) {
  return (
    <button type="button" className={className ?? 'hover:underline'} onClick={() => setConsent(null)}>
      Cookie choices
    </button>
  );
}
