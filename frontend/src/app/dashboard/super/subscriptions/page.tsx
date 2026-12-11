// frontend/src/app/dashboard/super/subscriptions/page.tsx
"use client";
import { dayLabel } from '@/lib/format';

import { useEffect, useMemo, useState } from "react";
import RequirePermission from "@/components/super/RequirePermission";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DataTable, EmptyState, PageHeader, StatTile, StatusPill, type Column } from "@/components/dashboard/blocks";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import ReasonConfirmModal from "@/components/super/ReasonConfirmModal";
import { adminFetch } from "@/lib/adminFetch";
import { API_BASE } from "@/lib/api";
import { notify } from "@/lib/feedback";

type Plan = {
  id: string;
  name: string;
  price: number;
  durationInDays: number;
  totalListings: number;
  featuredListings: number;
  isActive?: boolean;
};

type SubscriptionRow = {
  id: string;
  userId: string;
  planId: string;
  startedAt: string;
  expiresAt: string;
  isActive: boolean;
  remainingListings: number;
  remainingFeatured: number;
  remainingStayListings?: number | null;
  remainingStayFeatured?: number | null;
  plan?: Partial<Plan> | null;
  user?: { id: string; email: string; name?: string | null } | null;
};

export default function SuperAdminSubscriptionsPage() {
  return (
    <RequirePermission anyOf={["VIEW_QUOTA_DASHBOARDS"]}>
      <SubscriptionsInner />
    </RequirePermission>
  );
}

function SubscriptionsInner() {
  const [items, setItems] = useState<SubscriptionRow[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [loading, setLoading] = useState(true);

  // filters
  const [q, setQ] = useState("");
  const [activeOnly, setActiveOnly] = useState<"ALL" | "ACTIVE" | "INACTIVE">("ALL");
  const [expiringInDays, setExpiringInDays] = useState<string>("");

  // grant dialog
  const [grantOpen, setGrantOpen] = useState(false);
  const [grantUserId, setGrantUserId] = useState("");
  const [grantPlanId, setGrantPlanId] = useState("");

  // extend dialog
  const [extendOpen, setExtendOpen] = useState(false);
  const [target, setTarget] = useState<SubscriptionRow | null>(null);
  const [extendDays, setExtendDays] = useState<number>(30);

  // reason confirm modal (single source of truth)
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmTitle, setConfirmTitle] = useState("");
  const [confirmAction, setConfirmAction] = useState<null | ((reason: string) => Promise<void>)>(null);

  // reset usage (reason not global anymore; per action)
  // export
  const [exportBusy, setExportBusy] = useState(false);

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function loadAll() {
    try {
      setLoading(true);
      const [subs, ps] = await Promise.all([
        adminFetch<any>("/api/admin/subscriptions"),
        // public GET /api/plans is fine; still ok to call via adminFetch
        adminFetch<any>("/api/plans"),
      ]);

      const subsArr: SubscriptionRow[] = Array.isArray(subs) ? subs : subs?.items ?? [];
      const plansArr: Plan[] = Array.isArray(ps) ? ps : ps?.items ?? [];

      setItems(subsArr);
      setPlans(plansArr);

      if (!grantPlanId && plansArr?.length) setGrantPlanId(plansArr[0].id);
    } finally {
      setLoading(false);
    }
  }

  const displayed = useMemo(() => {
    let out = [...items];

    const needle = q.trim().toLowerCase();
    if (needle) {
      out = out.filter((s) => {
        const hay = `${s.id} ${s.userId} ${s.planId} ${s.user?.email ?? ""} ${s.user?.name ?? ""} ${s.plan?.name ?? ""}`.toLowerCase();
        return hay.includes(needle);
      });
    }

    if (activeOnly !== "ALL") {
      const wantActive = activeOnly === "ACTIVE";
      out = out.filter((s) => !!s.isActive === wantActive);
    }

    const days = expiringInDays ? Number(expiringInDays) : NaN;
    if (!Number.isNaN(days) && days >= 0) {
      const now = Date.now();
      const horizon = now + days * 24 * 60 * 60 * 1000;
      out = out.filter((s) => new Date(s.expiresAt).getTime() <= horizon);
    }

    // urgency: earliest expiry first
    out.sort((a, b) => new Date(a.expiresAt).getTime() - new Date(b.expiresAt).getTime());
    return out;
  }, [items, q, activeOnly, expiringInDays]);

  function askWithReason(title: string, fn: (reason: string) => Promise<void>) {
    setConfirmTitle(title);
    setConfirmAction(() => fn);
    setConfirmOpen(true);
  }

  function openExtend(row: SubscriptionRow) {
    setTarget(row);
    setExtendDays(30);
    setExtendOpen(true);
  }

  async function doGrant(reason: string) {
    if (!grantUserId.trim()) throw new Error("User ID is required");
    if (!grantPlanId) throw new Error("Plan is required");

    await adminFetch("/api/admin/subscriptions/grant", {
      method: "POST",
      json: {
        userId: grantUserId.trim(),
        planId: grantPlanId,
        reason,
      },
    });

    setGrantOpen(false);
    setGrantUserId("");
    await loadAll();
  }

  async function doExtend(reason: string) {
    if (!target) return;
    if (!extendDays || extendDays < 1) throw new Error("Extend days must be >= 1");

    await adminFetch(`/api/admin/subscriptions/${target.id}/extend`, {
      method: "PATCH",
      json: { days: extendDays, reason },
    });

    setExtendOpen(false);
    setTarget(null);
    await loadAll();
  }

  async function doResetUsage(row: SubscriptionRow, reason: string) {
    await adminFetch(`/api/admin/subscriptions/${row.id}/reset-usage`, {
      method: "PATCH",
      json: { reason },
    });
    await loadAll();
  }

  async function exportSubs() {
    try {
      setExportBusy(true);
      const token = localStorage.getItem("rk_token");
      const url = `${API_BASE}/api/admin/exports/subscriptions`;

      const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) return notify("Export failed");
      const blob = await res.blob();

      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `subscriptions_${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(a.href);
    } finally {
      setExportBusy(false);
    }
  }

  const soon = (s: SubscriptionRow) => new Date(s.expiresAt).getTime() - Date.now() < 7 * 24 * 60 * 60 * 1000;
  const subCols: Column<SubscriptionRow>[] = [
    {
      key: "user",
      header: "Lister",
      cell: (s) => (
        <span className="block min-w-[200px]">
          <strong>{s.user?.email ?? s.userId}</strong>
          <span className="block truncate text-xs text-[#5F6673]">{s.user?.name ?? "—"}</span>
        </span>
      ),
    },
    {
      key: "plan",
      header: "Package",
      cell: (s) => (
        <span className="block min-w-[180px]">
          {s.plan?.name ?? s.planId}
          <span className="block text-xs text-[#5F6673]">
            Rentals {Number(s.plan?.totalListings ?? 0)} · featured {Number(s.plan?.featuredListings ?? 0)}
          </span>
        </span>
      ),
    },
    {
      key: "status",
      header: "Status",
      cell: (s) => (!s.isActive ? <StatusPill tone="grey">Ended</StatusPill> : soon(s) ? <StatusPill tone="amber">Ends soon</StatusPill> : <StatusPill tone="green">Active</StatusPill>),
    },
    { key: "start", header: "Started", cell: (s) => <span className="whitespace-nowrap">{s.startedAt ? dayLabel(s.startedAt) : "—"}</span> },
    { key: "exp", header: "Expires", cell: (s) => <span className={`whitespace-nowrap ${soon(s) && s.isActive ? "font-semibold text-[#B3261E]" : ""}`}>{s.expiresAt ? dayLabel(new Date(s.expiresAt)) : "—"}</span> },
    {
      key: "left",
      header: "Left",
      cell: (s) => (
        <span className="block min-w-[150px] text-sm">
          Rentals <b>{s.remainingListings ?? 0}</b> · featured <b>{s.remainingFeatured ?? 0}</b>
          {s.remainingStayListings || s.remainingStayFeatured ? (
            <span className="block">
              BnB stays <b>{s.remainingStayListings ?? 0}</b> · featured <b>{s.remainingStayFeatured ?? 0}</b>
            </span>
          ) : null}
        </span>
      ),
    },
    {
      key: "act",
      header: "Actions",
      srOnlyHeader: true,
      className: "text-right",
      cell: (s) => (
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="outline" onClick={() => openExtend(s)}>
            Extend
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              askWithReason("Reset subscription usage (remaining quotas)", async (reason) => {
                await doResetUsage(s, reason);
              })
            }
          >
            Reset usage
          </Button>
        </div>
      ),
    },
  ];

  return (
    <section className="space-y-5">
      <PageHeader
        title="Subscriptions"
        description="Every package listers hold. Give a package, extend it or reset its allowances."
        actions={
          <>
            <Button variant="outline" onClick={loadAll}>
              Refresh
            </Button>
            <Button variant="outline" disabled={exportBusy} onClick={exportSubs}>
              {exportBusy ? "Exporting…" : "Export"}
            </Button>
            <Button onClick={() => setGrantOpen(true)}>Give a package</Button>
          </>
        }
      />
      <section className="grid gap-3 sm:grid-cols-3" aria-label="Subscriptions">
        <StatTile label="Active" value={String(items.filter((s) => s.isActive).length)} />
        <StatTile label="Ending within 7 days" value={String(items.filter((s) => s.isActive && soon(s)).length)} />
        <StatTile label="Ended" value={String(items.filter((s) => !s.isActive).length)} />
      </section>
      <DataTable
        caption="Subscriptions"
        rows={displayed}
        columns={subCols}
        rowKey={(s) => s.id}
        loading={loading}
        toolbarStart={
          <div className="flex w-full flex-wrap items-center gap-2">
            <label className="flex min-w-[200px] flex-1 items-center gap-2 rounded-[10px] bg-[#F4F6F9] px-3">
              <span className="sr-only">Search subscriptions</span>
              <Input placeholder="Lister email, package or id" value={q} onChange={(e) => setQ(e.target.value)} className="h-9 border-0 bg-transparent px-0 shadow-none focus-visible:ring-0" />
            </label>
            <label htmlFor="exp-days" className="text-sm">
              Expiring within
            </label>
            <Input id="exp-days" className="h-9 w-24" type="number" min={0} placeholder="days" value={expiringInDays} onChange={(e) => setExpiringInDays(e.target.value)} />
          </div>
        }
        filterLabel="Show packages"
        filters={[
          { value: "ALL", label: "All" },
          { value: "ACTIVE", label: "Active" },
          { value: "INACTIVE", label: "Ended" },
        ]}
        filter={activeOnly}
        onFilter={(v) => setActiveOnly(v as "ALL" | "ACTIVE" | "INACTIVE")}
        empty={<EmptyState title="No subscriptions match your filters" />}
      />

      {/* Grant dialog -> confirm reason in ReasonConfirmModal */}
      <Dialog open={grantOpen} onOpenChange={setGrantOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Grant Subscription</DialogTitle>
          </DialogHeader>

          <div className="space-y-3">
            <div>
              <Label>User ID</Label>
              <Input value={grantUserId} onChange={(e) => setGrantUserId(e.target.value)} placeholder="paste userId…" />
              <div className="text-xs text-[#5F6673] mt-1">
                Tip: from Users page, copy the userId. (We can upgrade to a searchable picker later.)
              </div>
            </div>

            <div>
              <Label>Plan</Label>
              <select aria-label="Package to grant"
                className="rounded-md border px-3 py-2 w-full"
                value={grantPlanId}
                onChange={(e) => setGrantPlanId(e.target.value)}
              >
                {plans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} — KES {p.price} — {p.durationInDays}d — {p.totalListings} listings / {p.featuredListings} featured
                  </option>
                ))}
                {!plans.length && <option value="">No plans found</option>}
              </select>
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setGrantOpen(false)}>Cancel</Button>
            <Button
              className="bg-brand-blue text-white"
              onClick={() =>
                askWithReason("Grant subscription (requires reason)", async (reason) => {
                  await doGrant(reason);
                })
              }
            >
              Grant
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Extend dialog -> confirm reason in ReasonConfirmModal */}
      <Dialog open={extendOpen} onOpenChange={setExtendOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Extend Subscription</DialogTitle>
          </DialogHeader>

          <div className="space-y-3">
            <div className="text-sm text-[#5F6673]">
              {target ? (
                <>
                  Extending <b>{target.user?.email ?? target.userId}</b> · <b>{target.plan?.name ?? target.planId}</b>
                </>
              ) : (
                "—"
              )}
            </div>

            <div>
              <Label>Days to extend</Label>
              <Input type="number" min={1} value={extendDays} onChange={(e) => setExtendDays(Number(e.target.value))} />
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setExtendOpen(false)}>Cancel</Button>
            <Button
              className="bg-brand-blue text-white"
              onClick={() =>
                askWithReason("Extend subscription (requires reason)", async (reason) => {
                  await doExtend(reason);
                })
              }
            >
              Extend
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reason modal */}
      <ReasonConfirmModal
        open={confirmOpen}
        title={confirmTitle}
        confirmText="Apply"
        onClose={() => setConfirmOpen(false)}
        onConfirm={async (reason) => {
          if (!confirmAction) return;
          await confirmAction(reason);
        }}
      />
    </section>
  );
}