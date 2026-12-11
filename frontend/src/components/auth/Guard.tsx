'use client';
import { useEffect, useState } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { requireMe, extractRole } from '@/lib/auth';

export default function Guard({
  allowed,
  children,
}: {
  allowed: string[];
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [loading, setLoading] = useState(true);
  // W4: depend on the roles' value, not the array (a new array on every parent render restarted the check).
  const allowedKey = allowed.join('|');

  useEffect(() => {
    let mounted = true;
    (async () => {
      const me = await requireMe(); // <-- returns the user object now
      if (!mounted) return;

      if (!me) {
        router.push(`/login?next=${encodeURIComponent(pathname)}`);
        return;
      }

      const role = extractRole(me); // ADMIN, SUPER_ADMIN, etc.
      if (!role || !allowedKey.split('|').includes(role)) {
        // fallback if not allowed
        router.push('/dashboard');
        return;
      }

      setLoading(false);
    })();
    return () => { mounted = false; };
  }, [pathname, router, allowedKey]);

  if (loading) return <div className="p-6">Loading…</div>;
  return <>{children}</>;
}