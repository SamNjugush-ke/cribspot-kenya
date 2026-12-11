'use client';
// Active packages from GET /plans (public). Inactive packages are never offered.
import { useEffect, useState } from 'react';
import { apiGet } from '@/lib/api';
import type { PackagePlan } from '@/lib/packages';

export function usePublicPlans() {
  const [plans, setPlans] = useState<PackagePlan[] | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    apiGet<PackagePlan[]>('/plans').then((r) => {
      if (r.ok && Array.isArray(r.data)) setPlans(r.data.filter((p) => p.isActive !== false));
      else {
        setError(true);
        setPlans([]);
      }
    });
  }, []);
  return { plans, error };
}
