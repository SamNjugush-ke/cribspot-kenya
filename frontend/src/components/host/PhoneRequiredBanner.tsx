'use client';
// CF-3 (A-54): listers publish only with a phone on their profile (visitors reveal it behind the eye on
// rentals and stays). Listers without one keep their live listings, but see this until they add a phone.
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { PhoneOff } from 'lucide-react';
import { apiGet } from '@/lib/api';

export function PhoneRequiredBanner() {
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    let live = true;
    apiGet<{ user?: { phone?: string | null } }>('/auth/me').then((r) => {
      if (live && r.ok && r.data?.user) setMissing(!r.data.user.phone?.trim());
    });
    return () => {
      live = false;
    };
  }, []);
  if (!missing) return null;
  return (
    <div role="alert" className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950">
      <p className="flex items-center gap-2 font-semibold">
        <PhoneOff className="h-5 w-5 shrink-0" aria-hidden /> Add a phone number to your profile
      </p>
      <p className="mt-1 text-sm">
        Visitors can reveal your phone on your rentals and stays. You cannot publish anything new until you add one; your live listings stay as they are.
      </p>
      <Link href="/dashboard/lister/settings" className="mt-2 inline-block text-sm font-semibold underline">
        Add a phone number
      </Link>
    </div>
  );
}
