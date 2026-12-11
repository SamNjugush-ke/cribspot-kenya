'use client';

import { useEffect, useMemo, useState } from 'react';
import RequirePermission from "@/components/super/RequirePermission";
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { PageHeader, SectionCard, StatTile, TileSkeleton } from '@/components/dashboard/blocks';
import { apiFetch } from '@/lib/apiClient';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import { notify } from "@/lib/feedback";

// Backend summary is nested (e.g. users.total, listings.total, payments.totalAmount)
type Summary = {
  users?: { total?: number; listers?: number; renters?: number };
  listings?: { total?: number; published?: number; drafts?: number };
  payments?: { totalAmount?: number; totalCount?: number; successCount?: number };
  subscriptions?: { active?: number; total?: number };
  /** W6 (OD-6): CribSpot revenue apart from guest funds held for hosts. */
  revenue?: { packagesKes: number; feesKes: number; totalKes: number };
  guestFunds?: { heldKes: number };
};

type Revenue = { month: string; total: number; packages?: number; fees?: number };
type SubStatus = { active: number; expired: number };

// Normalize whatever Prisma returns for groupBy _count
type DistributionRaw = { county: string | null; _count: any };
type Distribution = { county: string; count: number };

export default function AnalyticsPage() {
  return (
    <RequirePermission anyOf={["VIEW_ANALYTICS"]}>
      <AnalyticsInner />
    </RequirePermission>
  );
}

function AnalyticsInner() {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [revenue, setRevenue] = useState<Revenue[]>([]);
  const [distribution, setDistribution] = useState<Distribution[]>([]);
  const [subStatus, setSubStatus] = useState<SubStatus | null>(null);

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function loadData() {
    try {
      const [s, r, d, ss] = await Promise.all([
        apiFetch<Summary>('/api/analytics/summary'),
        apiFetch<Revenue[]>('/api/analytics/revenue'),
        apiFetch<DistributionRaw[]>('/api/analytics/distribution/county'),
        apiFetch<SubStatus>('/api/analytics/subscriptions/status'),
      ]);

      setSummary(s ?? null);
      setRevenue(Array.isArray(r) ? r : []);

      const normalized = (Array.isArray(d) ? d : []).map((x) => {
        const county = x.county ?? 'Unknown';

        let count = 0;
        const c = x._count;

        if (typeof c === 'number') count = c;
        else if (c && typeof c === 'object') {
          // common shapes: {_all: n} or {id: n}
          count = Number(c._all ?? c.id ?? 0);
        }

        return { county, count };
      });

      setDistribution(normalized);
      setSubStatus(ss ?? null);
    } catch (e: any) {
      console.error(e);
      notify(e?.message || 'Failed to load analytics');
    }
  }

  const distForChart = useMemo(() => {
    const sorted = [...distribution].sort((a, b) => b.count - a.count);
    return sorted.slice(0, 12);
  }, [distribution]);

  // KPI values derived from nested summary shape
  const kpiUsers = Number(summary?.users?.total ?? 0);
  const kpiListers = Number(summary?.users?.listers ?? 0);
  const kpiListings = Number(summary?.listings?.total ?? 0);
  const kpiRevenueKes = Number(summary?.revenue?.totalKes ?? summary?.payments?.totalAmount ?? 0);
  const kpiSubscriptions = Number(summary?.subscriptions?.active ?? summary?.subscriptions?.total ?? 0);

  const axis = { stroke: '#5F6673', fontSize: 12 };
  return (
    <section className="space-y-5">
      <PageHeader
        title="Analytics"
        description="Platform totals and trends. CribSpot revenue is always shown apart from guest funds held for hosts."
        actions={
          <>
            <Button variant="outline" asChild>
              <Link href="/dashboard/super/analytics/funnel">Visitor funnel</Link>
            </Button>
            <Button variant="outline" onClick={loadData}>
              Refresh
            </Button>
          </>
        }
      />

      {summary ? (
        <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6" aria-label="Totals">
          <StatTile label="Users" value={kpiUsers.toLocaleString('en-KE')} />
          <StatTile label="Listers" value={kpiListers.toLocaleString('en-KE')} />
          <StatTile label="Listings" value={kpiListings.toLocaleString('en-KE')} />
          <StatTile label="Active subscriptions" value={kpiSubscriptions.toLocaleString('en-KE')} />
          <StatTile
            label="CribSpot revenue"
            value={`KES ${kpiRevenueKes.toLocaleString('en-KE')}`}
            hint={`Packages KES ${(summary.revenue?.packagesKes ?? 0).toLocaleString('en-KE')} · fees KES ${(summary.revenue?.feesKes ?? 0).toLocaleString('en-KE')}`}
          />
          <StatTile label="Guest funds held" value={`KES ${(summary.guestFunds?.heldKes ?? 0).toLocaleString('en-KE')}`} hint="Not revenue" />
        </section>
      ) : (
        <div className="grid gap-3 sm:grid-cols-3">
          {Array.from({ length: 3 }, (_, i) => (
            <TileSkeleton key={i} />
          ))}
        </div>
      )}

      {revenue.length > 0 && (
        <SectionCard title="CribSpot revenue (last 12 months)" id="an-rev">
          <p className="text-sm text-[#5F6673]">Package payments and processing fees earned. Guest money held for hosts is never counted here.</p>
          <ResponsiveContainer width="100%" height={300}>
            <LineChart data={revenue}>
              <CartesianGrid stroke="#E8EBF0" strokeDasharray="3 3" />
              <XAxis dataKey="month" tick={axis} />
              <YAxis tick={axis} />
              <Tooltip />
              <Legend />
              <Line type="monotone" dataKey="total" name="Total" stroke="#004AAD" strokeWidth={2} />
              <Line type="monotone" dataKey="packages" name="Packages" stroke="#00214F" />
              <Line type="monotone" dataKey="fees" name="Processing fees" stroke="#3FA9F5" />
            </LineChart>
          </ResponsiveContainer>
        </SectionCard>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        {distForChart.length > 0 && (
          <SectionCard title="Listings by county (top 12)" id="an-county">
            <ResponsiveContainer width="100%" height={300}>
              <BarChart data={distForChart}>
                <CartesianGrid stroke="#E8EBF0" strokeDasharray="3 3" />
                <XAxis dataKey="county" tick={axis} />
                <YAxis tick={axis} allowDecimals={false} />
                <Tooltip />
                <Bar dataKey="count" name="Listings" fill="#004AAD" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </SectionCard>
        )}

        {subStatus && (
          <SectionCard title="Subscriptions" id="an-subs">
            <ResponsiveContainer width="100%" height={300}>
              <PieChart>
                <Pie
                  data={[
                    { name: 'Active', value: subStatus.active },
                    { name: 'Expired', value: subStatus.expired },
                  ]}
                  cx="50%"
                  cy="50%"
                  labelLine={false}
                  label={(props: any) => {
                    const { name, percent } = props;
                    return `${name} ${(percent * 100).toFixed(0)}%`;
                  }}
                  outerRadius={110}
                  dataKey="value"
                >
                  <Cell fill="#1D8A4E" />
                  <Cell fill="#8A93A3" />
                </Pie>
                <Tooltip />
              </PieChart>
            </ResponsiveContainer>
            <p className="text-sm text-[#5F6673]">
              Active {subStatus.active.toLocaleString('en-KE')} · expired {subStatus.expired.toLocaleString('en-KE')}
            </p>
          </SectionCard>
        )}
      </div>
    </section>
  );
}
