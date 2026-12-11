"use client";
import { usePlatformRules } from '@/lib/platformRules';
import { dayLabel } from '@/lib/format';

// §16.7 (A-34, T-057): coupon administration — list, create, edit, deactivate, delete an unused
// coupon, and see who used each one. Prices are always computed by the server.
import { useCallback, useEffect, useState } from "react";
import RequirePermission from "@/components/super/RequirePermission";
import { adminFetch } from "@/lib/adminFetch";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DataTable, EmptyState, PageHeader, StatTile, StatusPill, type Column } from "@/components/dashboard/blocks";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "sonner";
import { confirmAction } from "@/lib/feedback";

type Plan = { id: string; name: string; price: number };
type Coupon = {
  id: string;
  code: string;
  description: string | null;
  percentOff: number | null;
  amountOff: number | null;
  startsAt: string;
  endsAt: string | null;
  isActive: boolean;
  maxRedemptions: number | null;
  perUserLimit: number;
  appliesToAllPlans: boolean;
  plans: { id: string; name: string }[];
  redeemed: number;
  reserved: number;
};
type Redemption = {
  id: string;
  status: "RESERVED" | "REDEEMED" | "RELEASED";
  discountKes: number;
  createdAt: string;
  user: { id: string; name: string; email: string };
  payment: { id: string; status: string; amount: number; createdAt: string };
};

type Form = {
  id?: string;
  code: string;
  description: string;
  kind: "percent" | "amount";
  value: string;
  startsAt: string;
  endsAt: string;
  maxRedemptions: string;
  perUserLimit: string;
  appliesToAllPlans: boolean;
  planIds: string[];
};

const EMPTY: Form = { code: "", description: "", kind: "percent", value: "", startsAt: "", endsAt: "", maxRedemptions: "", perUserLimit: "1", appliesToAllPlans: true, planIds: [] };
const toLocalInput = (iso: string | null) => (iso ? new Date(iso).toISOString().slice(0, 16) : "");
const fmt = (iso: string | null) => (iso ? dayLabel(iso) : "—");
const discountText = (c: Pick<Coupon, "percentOff" | "amountOff">) => (c.percentOff != null ? `${c.percentOff}% off` : `KES ${c.amountOff} off`);

export default function CouponsPage() {
  const rules = usePlatformRules();
  const [coupons, setCoupons] = useState<Coupon[] | null>(null);
  const [couponTab, setCouponTab] = useState("ALL");
  const [plans, setPlans] = useState<Plan[]>([]);
  const [form, setForm] = useState<Form | null>(null);
  const [saving, setSaving] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);
  const [usage, setUsage] = useState<{ coupon: Coupon; rows: Redemption[] } | null>(null);

  const load = useCallback(async () => {
    try {
      const [c, p] = await Promise.all([adminFetch<Coupon[]>("/api/admin/coupons"), adminFetch<Plan[]>("/api/plans/admin")]);
      setCoupons(c);
      setPlans(p);
    } catch (e) {
      toast.error((e as Error).message || "Could not load coupons");
      setCoupons([]);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function edit(c: Coupon) {
    setFormErr(null);
    setForm({
      id: c.id,
      code: c.code,
      description: c.description ?? "",
      kind: c.percentOff != null ? "percent" : "amount",
      value: String(c.percentOff ?? c.amountOff ?? ""),
      startsAt: toLocalInput(c.startsAt),
      endsAt: toLocalInput(c.endsAt),
      maxRedemptions: c.maxRedemptions != null ? String(c.maxRedemptions) : "",
      perUserLimit: String(c.perUserLimit),
      appliesToAllPlans: c.appliesToAllPlans,
      planIds: c.plans.map((p) => p.id),
    });
  }

  async function save() {
    if (!form) return;
    const value = Number(form.value);
    if (!Number.isInteger(value) || value < 1 || (form.kind === "percent" && value > 100)) {
      return setFormErr(form.kind === "percent" ? "Enter a whole percentage from 1 to 100." : "Enter a whole amount of at least KES 1.");
    }
    const body = {
      code: form.code.trim(),
      description: form.description.trim() || null,
      percentOff: form.kind === "percent" ? value : null,
      amountOff: form.kind === "amount" ? value : null,
      ...(form.startsAt ? { startsAt: new Date(form.startsAt).toISOString() } : {}),
      endsAt: form.endsAt ? new Date(form.endsAt).toISOString() : null,
      maxRedemptions: form.maxRedemptions ? Number(form.maxRedemptions) : null,
      perUserLimit: Number(form.perUserLimit) || 1,
      appliesToAllPlans: form.appliesToAllPlans,
      planIds: form.appliesToAllPlans ? [] : form.planIds,
    };
    setSaving(true);
    setFormErr(null);
    try {
      if (form.id) await adminFetch(`/api/admin/coupons/${form.id}`, { method: "PATCH", json: body });
      else await adminFetch("/api/admin/coupons", { method: "POST", json: body });
      toast.success(form.id ? "Coupon updated" : "Coupon created");
      setForm(null);
      await load();
    } catch (e) {
      setFormErr((e as Error).message || "The coupon could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  async function act(c: Coupon, action: "deactivate" | "activate" | "delete") {
    try {
      if (action === "deactivate") await adminFetch(`/api/admin/coupons/${c.id}/deactivate`, { method: "POST" });
      if (action === "activate") await adminFetch(`/api/admin/coupons/${c.id}`, { method: "PATCH", json: { isActive: true } });
      if (action === "delete") {
        if (!await confirmAction({ title: `Delete coupon ${c.code}?`, description: "This cannot be undone.", confirmLabel: "Delete coupon", destructive: true })) return;
        await adminFetch(`/api/admin/coupons/${c.id}`, { method: "DELETE" });
      }
      toast.success(action === "delete" ? "Coupon deleted" : action === "activate" ? "Coupon activated" : "Coupon deactivated");
      await load();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  async function showUsage(c: Coupon) {
    try {
      setUsage({ coupon: c, rows: await adminFetch<Redemption[]>(`/api/admin/coupons/${c.id}/redemptions`) });
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  const shown = (coupons ?? []).filter((c) => couponTab === "ALL" || (couponTab === "ACTIVE" ? c.isActive : !c.isActive));
  const couponCols: Column<Coupon>[] = [
    {
      key: "code",
      header: "Code",
      cell: (c) => (
        <span className="block min-w-[140px]">
          <span className="font-mono font-semibold">{c.code}</span>
          {c.description && <span className="block whitespace-normal text-xs text-[#5F6673]">{c.description}</span>}
        </span>
      ),
    },
    { key: "disc", header: "Discount", cell: (c) => <strong className="whitespace-nowrap">{discountText(c)}</strong> },
    { key: "pk", header: "Packages", cell: (c) => <span className="block min-w-[140px] whitespace-normal">{c.appliesToAllPlans ? "All packages" : c.plans.map((p) => p.name).join(", ")}</span> },
    { key: "valid", header: "Valid", cell: (c) => <span className="whitespace-nowrap">{fmt(c.startsAt)} – {c.endsAt ? fmt(c.endsAt) : "no end"}</span> },
    {
      key: "used",
      header: "Used",
      cell: (c) => (
        <span className="block whitespace-nowrap">
          {c.redeemed}
          {c.maxRedemptions != null ? ` of ${c.maxRedemptions}` : ""}
          {c.reserved > 0 ? ` (+${c.reserved} pending)` : ""}
          <span className="block text-xs text-[#5F6673]">{c.perUserLimit} per user</span>
        </span>
      ),
    },
    { key: "status", header: "Status", cell: (c) => <StatusPill tone={c.isActive ? "green" : "grey"}>{c.isActive ? "Active" : "Inactive"}</StatusPill> },
    {
      key: "act",
      header: "Actions",
      srOnlyHeader: true,
      className: "text-right",
      cell: (c) => (
        <div className="flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="outline" onClick={() => edit(c)} aria-label={`Edit ${c.code}`}>
            Edit
          </Button>
          <Button size="sm" variant="outline" onClick={() => showUsage(c)} aria-label={`Usage of ${c.code}`}>
            Usage
          </Button>
          {c.isActive ? (
            <Button size="sm" variant="outline" onClick={() => act(c, "deactivate")}>
              Deactivate
            </Button>
          ) : (
            <Button size="sm" variant="outline" onClick={() => act(c, "activate")}>
              Activate
            </Button>
          )}
          {c.redeemed === 0 && c.reserved === 0 && (
            <Button size="sm" variant="outline" className="border-red-300 text-red-700" onClick={() => act(c, "delete")}>
              Delete
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <RequirePermission anyOf={["MANAGE_PACKAGES"]}>
      <section className="space-y-5">
        <PageHeader
          title="Coupons"
          description={`Discounts on packages. A coupon never makes a package free: the lowest price is KES ${rules.coupons.priceFloorKes.toLocaleString("en-KE")}.`}
          actions={<Button onClick={() => (setFormErr(null), setForm({ ...EMPTY }))}>New coupon</Button>}
        />
        <section className="grid gap-3 sm:grid-cols-3" aria-label="Coupons">
          <StatTile label="Active" value={String((coupons ?? []).filter((c) => c.isActive).length)} />
          <StatTile label="Inactive" value={String((coupons ?? []).filter((c) => !c.isActive).length)} />
          <StatTile label="Times used" value={String((coupons ?? []).reduce((n, c) => n + c.redeemed, 0))} hint="Paid purchases with a coupon" />
        </section>
        <DataTable
          caption="Coupons"
          rows={shown}
          columns={couponCols}
          rowKey={(c) => c.id}
          loading={coupons === null}
          searchText={(c) => `${c.code} ${c.description ?? ""}`}
          searchLabel="Search code or description"
          filterLabel="Coupon status"
          filters={[
            { value: "ALL", label: "All" },
            { value: "ACTIVE", label: "Active" },
            { value: "INACTIVE", label: "Inactive" },
          ]}
          filter={couponTab}
          onFilter={setCouponTab}
          empty={<EmptyState title={coupons?.length ? "No coupons match" : "No coupons yet"} />}
        />

        <Dialog open={!!form} onOpenChange={(v) => !saving && !v && setForm(null)}>
          <DialogContent className="sm:max-w-[560px]">
            <DialogHeader>
              <DialogTitle>{form?.id ? `Edit ${form.code}` : "New coupon"}</DialogTitle>
              <DialogDescription>Once a coupon has been used, its code and discount can no longer change.</DialogDescription>
            </DialogHeader>
            {form && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1 sm:col-span-2">
                  <Label htmlFor="c-code">Code</Label>
                  <Input id="c-code" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} placeholder="WELCOME10" />
                </div>
                <div className="space-y-1 sm:col-span-2">
                  <Label htmlFor="c-desc">Description (optional)</Label>
                  <Input id="c-desc" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="c-kind">Discount type</Label>
                  <select id="c-kind" className="h-9 w-full rounded-md border px-2 text-sm" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as Form["kind"] })}>
                    <option value="percent">Percentage</option>
                    <option value="amount">Fixed amount (KES)</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="c-value">{form.kind === "percent" ? "Percent off (1–100)" : "KES off"}</Label>
                  <Input id="c-value" inputMode="numeric" value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="c-start">Starts (optional, default now)</Label>
                  <Input id="c-start" type="datetime-local" value={form.startsAt} onChange={(e) => setForm({ ...form, startsAt: e.target.value })} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="c-end">Ends (optional)</Label>
                  <Input id="c-end" type="datetime-local" value={form.endsAt} onChange={(e) => setForm({ ...form, endsAt: e.target.value })} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="c-max">Total uses (empty = unlimited)</Label>
                  <Input id="c-max" inputMode="numeric" value={form.maxRedemptions} onChange={(e) => setForm({ ...form, maxRedemptions: e.target.value })} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="c-user">Uses per user</Label>
                  <Input id="c-user" inputMode="numeric" value={form.perUserLimit} onChange={(e) => setForm({ ...form, perUserLimit: e.target.value })} />
                </div>
                <fieldset className="space-y-2 sm:col-span-2">
                  <legend className="text-sm font-medium">Packages</legend>
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={form.appliesToAllPlans} onChange={(e) => setForm({ ...form, appliesToAllPlans: e.target.checked })} />
                    All packages
                  </label>
                  {!form.appliesToAllPlans && (
                    <div className="grid gap-1 sm:grid-cols-2">
                      {plans.map((p) => (
                        <label key={p.id} className="flex items-center gap-2 text-sm">
                          <input
                            type="checkbox"
                            checked={form.planIds.includes(p.id)}
                            onChange={(e) =>
                              setForm({ ...form, planIds: e.target.checked ? [...form.planIds, p.id] : form.planIds.filter((x) => x !== p.id) })
                            }
                          />
                          {p.name} (KES {p.price})
                        </label>
                      ))}
                    </div>
                  )}
                </fieldset>
                {formErr && (
                  <p role="alert" className="text-sm text-red-700 sm:col-span-2">
                    {formErr}
                  </p>
                )}
              </div>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setForm(null)} disabled={saving}>
                Cancel
              </Button>
              <Button className="bg-[#004AAD] text-white hover:bg-[#00398a]" onClick={save} disabled={saving || !form?.code.trim()}>
                {saving ? "Saving…" : "Save coupon"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={!!usage} onOpenChange={(v) => !v && setUsage(null)}>
          <DialogContent className="sm:max-w-[640px]">
            <DialogHeader>
              <DialogTitle>Usage of {usage?.coupon.code}</DialogTitle>
              <DialogDescription>Reserved uses are held by payments still in progress; released ones were not paid.</DialogDescription>
            </DialogHeader>
            {usage && usage.rows.length === 0 ? (
              <p className="text-sm text-gray-700">Not used yet.</p>
            ) : (
              <div className="max-h-[50vh] overflow-auto">
                <table className="w-full text-sm">
                  <thead className="text-left text-xs text-gray-700">
                    <tr>
                      <th className="py-1 pr-2">User</th>
                      <th className="py-1 pr-2">Paid</th>
                      <th className="py-1 pr-2">Discount</th>
                      <th className="py-1 pr-2">Status</th>
                      <th className="py-1">Date</th>
                    </tr>
                  </thead>
                  <tbody>
                    {usage?.rows.map((r) => (
                      <tr key={r.id} className="border-t">
                        <td className="py-1 pr-2">
                          {r.user.name}
                          <div className="text-xs text-[#5F6673]">{r.user.email}</div>
                        </td>
                        <td className="py-1 pr-2">KES {r.payment.amount}</td>
                        <td className="py-1 pr-2">KES {r.discountKes}</td>
                        <td className="py-1 pr-2">{r.status.toLowerCase()}</td>
                        <td className="py-1">{fmt(r.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </DialogContent>
        </Dialog>
      </section>
    </RequirePermission>
  );
}
