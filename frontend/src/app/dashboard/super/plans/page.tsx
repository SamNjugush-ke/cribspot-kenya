// frontend/app/dashboard/super/plans/page.tsx
"use client";

import { useEffect, useMemo, useState } from "react";
import RequirePermission from "@/components/super/RequirePermission";
import { API_BASE } from "@/lib/api";

import { Button } from "@/components/ui/button";
import { DataTable, EmptyState, PageHeader, StatTile, StatusPill as PillBlock, type Column } from "@/components/dashboard/blocks";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription as AlertDialogDesc,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";

import {
  Plus,
  RefreshCw,
  Search,
  MoreHorizontal,
  Pencil,
  PauseCircle,
  PlayCircle,
  Trash2,
  Power,
} from "lucide-react";
import { toast } from "sonner";
import { SCOPE_HINT, SCOPE_LABEL, allowanceLines, scopeOf, type PlanScope } from "@/lib/packages";

type Plan = {
  id: string;
  name: string;
  price: number;
  durationInDays: number;
  totalListings: number;
  featuredListings: number;
  scope?: PlanScope | null;
  stayListings?: number | null;
  stayFeatured?: number | null;
  isActive: boolean;
  createdAt?: string;
};

type Sort = { field: keyof Plan; dir: "asc" | "desc" };

/**
 * IMPORTANT:
 * API_BASE already includes `/api`.
 * So paths must NOT start with `/api/...` or you get `/api/api/...` → 404.
 *
 * These candidates are ordered to prefer a super/admin list (all plans),
 * and fall back to the public active-only list.
 */
const PLAN_LIST_ENDPOINT_CANDIDATES = [
  "/plans/admin", // ✅ best: admin list (ALL plans)
  "/plans", // fallback: usually ACTIVE only
];

function getToken() {
  return typeof window !== "undefined" ? localStorage.getItem("rk_token") : null;
}

function joinUrl(base: string, path: string) {
  const b = (base || "").replace(/\/+$/, "");
  const p = (path || "").replace(/^\/+/, "");
  return `${b}/${p}`;
}

async function authedFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getToken();
  const res = await fetch(joinUrl(API_BASE, path), {
    ...init,
    cache: "no-store",
    headers: {
      ...(init?.headers || {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });

  const contentType = res.headers.get("content-type") || "";
  const body = contentType.includes("application/json")
    ? await res.json().catch(() => null)
    : await res.text().catch(() => "");

  if (!res.ok) {
    const msg =
      (body && (body.message || body.error)) ||
      (typeof body === "string" && body.trim() ? body : null) ||
      `Request failed (${res.status})`;
    const err: any = new Error(msg);
    err.status = res.status;
    err.body = body;
    throw err;
  }
  return body as T;
}

async function tryEndpoints<T>(fn: (path: string) => Promise<T>): Promise<{ path: string; data: T }> {
  let lastErr: any = null;
  for (const path of PLAN_LIST_ENDPOINT_CANDIDATES) {
    try {
      const data = await fn(path);
      return { path, data };
    } catch (e: any) {
      // keep trying on common "not allowed/not found" cases
      if ([401, 403, 404].includes(e?.status)) {
        lastErr = e;
        continue;
      }
      throw e;
    }
  }
  throw lastErr || new Error("No plans endpoint matched");
}

function moneyKES(n: number) {
  const v = Number(n || 0);
  return `KES ${v.toLocaleString()}`;
}

function StatusPill({ isActive }: { isActive: boolean }) {
  return isActive ? <PillBlock tone="green">On sale</PillBlock> : <PillBlock tone="amber">Off sale</PillBlock>;
}

export default function PlansPage() {
  return (
    <RequirePermission anyOf={["MANAGE_PACKAGES"]}>
      <PlansInner />
    </RequirePermission>
  );
}

function PlansInner() {
  const [items, setItems] = useState<Plan[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [listSource, setListSource] = useState<string | null>(null);

  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "ACTIVE" | "SUSPENDED">("ALL");
  const [sort, setSort] = useState<Sort>({ field: "createdAt" as any, dir: "desc" });

  const [createOpen, setCreateOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [editing, setEditing] = useState<Plan | null>(null);

  // form
  const [fName, setFName] = useState("");
  const [fPrice, setFPrice] = useState<number>(0);
  const [fDuration, setFDuration] = useState<number>(30);
  const [fTotal, setFTotal] = useState<number>(10);
  const [fFeatured, setFFeatured] = useState<number>(0);
  const [fScope, setFScope] = useState<PlanScope>("RENTAL");
  const [fStayTotal, setFStayTotal] = useState<number>(0);
  const [fStayFeatured, setFStayFeatured] = useState<number>(0);

  /** §16.6: choosing a type shows only its fields; the other type's allowances are cleared. */
  function chooseScope(next: PlanScope) {
    setFScope(next);
    if (next === "BNB") {
      setFTotal(0);
      setFFeatured(0);
    } else if (fTotal < 1) setFTotal(1);
    if (next === "RENTAL") {
      setFStayTotal(0);
      setFStayFeatured(0);
    } else if (fStayTotal < 1) setFStayTotal(1);
  }
  const hasRental = fScope !== "BNB";
  const hasStay = fScope !== "RENTAL";
  const [reason, setReason] = useState("");

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function load() {
    try {
      setLoading(true);

      const { path, data } = await tryEndpoints<any>((p) => authedFetch<any>(p, { method: "GET" }));

      // Normalize shapes
      const arr: Plan[] = Array.isArray(data)
        ? data
        : Array.isArray(data?.items)
          ? data.items
          : Array.isArray(data?.plans)
            ? data.plans
            : [];

      // If backend returns numbers as strings, normalize lightly
      const normalized = arr.map((p: any) => ({
        ...p,
        price: Number(p.price || 0),
        durationInDays: Number(p.durationInDays || 0),
        totalListings: Number(p.totalListings || 0),
        featuredListings: Number(p.featuredListings || 0),
        scope: scopeOf(p),
        stayListings: Number(p.stayListings || 0),
        stayFeatured: Number(p.stayFeatured || 0),
        isActive: !!p.isActive,
      })) as Plan[];

      setListSource(path);
      setItems(normalized);
    } catch (e: any) {
      console.error(e);
      toast.error(e?.message || "Failed to load plans");
      setItems([]);
    } finally {
      setLoading(false);
    }
  }

  const stats = useMemo(() => {
    const total = items.length;
    const active = items.filter((p) => p.isActive).length;
    const suspended = items.filter((p) => !p.isActive).length;
    return { total, active, suspended };
  }, [items]);

  const displayed = useMemo(() => {
    const needle = q.trim().toLowerCase();
    let out = items.filter((p) => {
      const text = `${p.name} ${p.price} ${p.durationInDays} ${p.totalListings} ${p.featuredListings}`.toLowerCase();
      const okQ = !needle || text.includes(needle);
      const okStatus = statusFilter === "ALL" || (statusFilter === "ACTIVE" ? p.isActive : !p.isActive);
      return okQ && okStatus;
    });

    out = [...out].sort((a, b) => {
      const v1: any = (a as any)[sort.field];
      const v2: any = (b as any)[sort.field];

      // createdAt sorts better by date
      if (sort.field === "createdAt") {
        const t1 = v1 ? new Date(v1).getTime() : 0;
        const t2 = v2 ? new Date(v2).getTime() : 0;
        return sort.dir === "asc" ? t1 - t2 : t2 - t1;
      }

      // numbers
      if (typeof v1 === "number" && typeof v2 === "number") {
        return sort.dir === "asc" ? v1 - v2 : v2 - v1;
      }

      const A = v1 === null || v1 === undefined ? "" : String(v1);
      const B = v2 === null || v2 === undefined ? "" : String(v2);
      return sort.dir === "asc" ? A.localeCompare(B) : B.localeCompare(A);
    });

    return out;
  }, [items, q, statusFilter, sort]);

  function openCreate() {
    setEditing(null);
    setFName("");
    setFPrice(0);
    setFDuration(30);
    setFTotal(10);
    setFFeatured(0);
    setFScope("RENTAL");
    setFStayTotal(0);
    setFStayFeatured(0);
    setReason("");
    setCreateOpen(true);
  }

  function openEdit(plan: Plan) {
    setEditing(plan);
    setFName(plan.name);
    setFPrice(plan.price);
    setFDuration(plan.durationInDays);
    setFTotal(plan.totalListings);
    setFFeatured(plan.featuredListings);
    setFScope(scopeOf(plan));
    setFStayTotal(Number(plan.stayListings || 0));
    setFStayFeatured(Number(plan.stayFeatured || 0));
    setReason("");
    setEditOpen(true);
  }

  function validateForm() {
    const name = fName.trim();
    if (!name) return "Plan name is required";
    if (Number(fPrice) < 1 || !Number.isInteger(Number(fPrice))) return "Price must be a whole number of at least KES 1";
    if (Number(fDuration) <= 0) return "The duration must be at least 1 day.";
    if ([fTotal, fFeatured, fStayTotal, fStayFeatured].some((v) => Number(v) < 0)) return "Allowances cannot be negative";
    if (hasRental && Number(fTotal) < 1) return "This package needs at least 1 rental listing";
    if (hasStay && Number(fStayTotal) < 1) return "This package needs at least 1 BnB listing";
    if (hasRental && Number(fFeatured) > Number(fTotal)) return "Rental featured listings cannot exceed rental listings";
    if (hasStay && Number(fStayFeatured) > Number(fStayTotal)) return "BnB featured listings cannot exceed BnB listings";
    return null;
  }

  function allowancePayload() {
    return {
      scope: fScope,
      totalListings: hasRental ? Number(fTotal) : 0,
      featuredListings: hasRental ? Number(fFeatured) : 0,
      stayListings: hasStay ? Number(fStayTotal) : 0,
      stayFeatured: hasStay ? Number(fStayFeatured) : 0,
    };
  }

  const idp = "plan"; // one package dialog is open at a time, so these ids are unique on the page
  const typeAndAllowanceFields = (
    <>
      <div className="md:col-span-2 space-y-1">
        <Label htmlFor="plan-type">Package type</Label>
        <select
          id="plan-type"
          className="w-full rounded-md border px-3 py-2 text-sm"
          value={fScope}
          onChange={(e) => chooseScope(e.target.value as PlanScope)}
        >
          {(["RENTAL", "BNB", "MIXED"] as PlanScope[]).map((s) => (
            <option key={s} value={s}>
              {SCOPE_LABEL[s]}
            </option>
          ))}
        </select>
        <p className="text-xs text-muted-foreground">
          {SCOPE_HINT[fScope]} The type cannot change once someone has bought the package.
        </p>
      </div>

      <div className="space-y-1">
        <Label htmlFor={`${idp}-price`}>Price (KES) *</Label>
        <Input id={`${idp}-price`} required type="number" min={1} value={String(fPrice)} onChange={(e) => setFPrice(Number(e.target.value || 0))} />
      </div>

      <div className="space-y-1">
        <Label htmlFor={`${idp}-days`}>Duration (days) *</Label>
        <Input id={`${idp}-days`} required type="number" min={1} value={String(fDuration)} onChange={(e) => setFDuration(Number(e.target.value || 0))} />
      </div>

      {hasRental && (
        <>
          <div className="space-y-1">
            <Label htmlFor="plan-rental">Rental listings</Label>
            <Input id="plan-rental" type="number" min={1} value={String(fTotal)} onChange={(e) => setFTotal(Number(e.target.value || 0))} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="plan-rental-featured">Rental featured listings</Label>
            <Input id="plan-rental-featured" type="number" min={0} value={String(fFeatured)} onChange={(e) => setFFeatured(Number(e.target.value || 0))} />
          </div>
        </>
      )}

      {hasStay && (
        <>
          <div className="space-y-1">
            <Label htmlFor="plan-stay">BnB listings</Label>
            <Input id="plan-stay" type="number" min={1} value={String(fStayTotal)} onChange={(e) => setFStayTotal(Number(e.target.value || 0))} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="plan-stay-featured">BnB featured listings</Label>
            <Input id="plan-stay-featured" type="number" min={0} value={String(fStayFeatured)} onChange={(e) => setFStayFeatured(Number(e.target.value || 0))} />
          </div>
        </>
      )}
    </>
  );

  /**
   * Create: try admin create endpoint first if you have it; else fallback.
   * NOTE: paths must not start with `/api`.
   */
  async function doCreate() {
    const err = validateForm();
    if (err) return toast.error(err);

    setSaving(true);
    try {
      const payload = {
        name: fName.trim(),
        price: Number(fPrice),
        durationInDays: Number(fDuration),
        ...allowancePayload(),
        reason: reason || undefined,
      };

      // Prefer admin create if present; fallback to /plans
      try {
        await authedFetch(`/plans/admin`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
      } catch (e: any) {
        if (e?.status === 404) {
          await authedFetch(`/plans`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
        } else {
          throw e;
        }
      }

      toast.success("Plan created");
      setCreateOpen(false);
      await load();
    } catch (e: any) {
      toast.error(e?.message || "Failed to create plan");
    } finally {
      setSaving(false);
    }
  }

  async function doUpdate() {
    if (!editing) return;
    const err = validateForm();
    if (err) return toast.error(err);

    setSaving(true);
    try {
      await authedFetch(`/plans/${editing.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: fName.trim(),
          price: Number(fPrice),
          durationInDays: Number(fDuration),
          ...allowancePayload(),
          reason: reason || undefined,
        }),
      });

      toast.success("Plan updated");
      setEditOpen(false);
      setEditing(null);
      await load();
    } catch (e: any) {
      toast.error(e?.message || "Failed to update plan");
    } finally {
      setSaving(false);
    }
  }

  async function doSuspend(plan: Plan) {
    setSaving(true);
    try {
      await authedFetch(`/plans/${plan.id}/suspend`, { method: "PATCH" });
      toast.success(`Suspended: ${plan.name}`);
      await load();
    } catch (e: any) {
      toast.error(e?.message || "Failed to suspend plan");
    } finally {
      setSaving(false);
    }
  }

  async function doResume(plan: Plan) {
    setSaving(true);
    try {
      await authedFetch(`/plans/${plan.id}/resume`, { method: "PATCH" });
      toast.success(`Resumed: ${plan.name}`);
      await load();
    } catch (e: any) {
      toast.error(e?.message || "Failed to resume plan");
    } finally {
      setSaving(false);
    }
  }

  async function doDelete(plan: Plan) {
    setSaving(true);
    try {
      const resp: any = await authedFetch(`/plans/${plan.id}`, { method: "DELETE" });
      if (resp?.action === "suspended") {
        toast.message("Not deletable — suspended instead", {
          description: `“${plan.name}” has active subscriptions, so it was suspended.`,
        });
      } else {
        toast.success(`Deleted: ${plan.name}`);
      }
      await load();
    } catch (e: any) {
      toast.error(e?.message || "Failed to delete plan");
    } finally {
      setSaving(false);
    }
  }

  async function doStrictToggle(plan: Plan) {
    setSaving(true);
    try {
      await authedFetch(`/plans/${plan.id}/toggle`, { method: "PATCH" });
      toast.success(`Toggled: ${plan.name}`);
      await load();
    } catch (e: any) {
      toast.error(e?.message || "Failed to toggle plan");
    } finally {
      setSaving(false);
    }
  }

  const planCols: Column<Plan>[] = [
    {
      key: "name",
      header: "Package",
      cell: (p) => (
        <span className="block min-w-[160px]">
          <strong>{p.name}</strong>
          <span className="block text-xs text-[#5F6673]">{SCOPE_HINT[scopeOf(p)] ?? ""}</span>
        </span>
      ),
    },
    { key: "price", header: "Price", cell: (p) => <span className="whitespace-nowrap">{moneyKES(p.price)}</span> },
    { key: "dur", header: "Duration", cell: (p) => <span className="whitespace-nowrap">{p.durationInDays} days</span> },
    { key: "type", header: "Type", cell: (p) => <PillBlock tone="blue">{SCOPE_LABEL[scopeOf(p)]}</PillBlock> },
    { key: "allow", header: "Allowances", cell: (p) => <span className="block min-w-[200px] whitespace-normal text-sm">{allowanceLines(p).join(" · ")}</span> },
    { key: "status", header: "Status", cell: (p) => <StatusPill isActive={p.isActive} /> },
    {
      key: "actions",
      header: "Actions",
      srOnlyHeader: true,
      className: "text-right",
      cell: (p) => (
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="outline" onClick={() => openEdit(p)} disabled={saving}>
          <Pencil className="mr-2 h-4 w-4" />
          Edit
        </Button>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="outline" disabled={saving} aria-label={`More actions for ${p.name}`}>
              <MoreHorizontal className="h-4 w-4" aria-hidden />
            </Button>
          </DropdownMenuTrigger>

          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuLabel>Actions</DropdownMenuLabel>
            <DropdownMenuSeparator />

            {p.isActive ? (
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <DropdownMenuItem onSelect={(e) => e.preventDefault()} className="cursor-pointer">
                    <PauseCircle className="mr-2 h-4 w-4" />
                    Suspend (Sales Off)
                  </DropdownMenuItem>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Suspend this plan?</AlertDialogTitle>
                    <AlertDialogDesc>
                      It will be hidden from new subscribers, but current subscriptions remain valid.
                    </AlertDialogDesc>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction onClick={() => doSuspend(p)}>Suspend</AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            ) : (
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <DropdownMenuItem onSelect={(e) => e.preventDefault()} className="cursor-pointer">
                    <PlayCircle className="mr-2 h-4 w-4" />
                    Resume (Sales On)
                  </DropdownMenuItem>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Resume this plan?</AlertDialogTitle>
                    <AlertDialogDesc>It will become visible again to new subscribers.</AlertDialogDesc>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction onClick={() => doResume(p)}>Resume</AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )}

            <DropdownMenuSeparator />

            <AlertDialog>
              <AlertDialogTrigger asChild>
                <DropdownMenuItem
                  onSelect={(e) => e.preventDefault()}
                  className="cursor-pointer text-red-600 focus:text-red-600"
                >
                  <Trash2 className="mr-2 h-4 w-4" />
                  Delete
                </DropdownMenuItem>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Delete this plan?</AlertDialogTitle>
                  <AlertDialogDesc>
                    If it has active subscriptions, it cannot be deleted and will be suspended instead.
                  </AlertDialogDesc>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction onClick={() => doDelete(p)}>Delete</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>

            <DropdownMenuSeparator />

            <AlertDialog>
              <AlertDialogTrigger asChild>
                <DropdownMenuItem onSelect={(e) => e.preventDefault()} className="cursor-pointer">
                  <Power className="mr-2 h-4 w-4" />
                  {p.isActive ? 'Stop selling' : 'Start selling'}
                </DropdownMenuItem>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{p.isActive ? 'Stop selling this package?' : 'Start selling this package?'}</AlertDialogTitle>
                  <AlertDialogDesc>
                    {p.isActive ? 'A package cannot be taken off sale while listers still hold it.' : 'Listers will be able to buy it on the pricing and billing pages.'}
                  </AlertDialogDesc>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction onClick={() => doStrictToggle(p)}>{p.isActive ? 'Stop selling' : 'Start selling'}</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      ),
    },
  ];

  return (
    <section className="space-y-5">
      <PageHeader
        title="Plans"
        description="The packages listers buy to publish and feature rentals and BnB stays. Prices are set here."
        actions={
          <>
            <Button variant="outline" onClick={load} disabled={loading || saving}>
              <RefreshCw className="mr-2 h-4 w-4" aria-hidden />
              Refresh
            </Button>
            <Button onClick={openCreate} disabled={saving}>
              <Plus className="mr-2 h-4 w-4" aria-hidden />
              New plan
            </Button>
          </>
        }
      />

      <section className="grid gap-3 sm:grid-cols-3" aria-label="Plans">
        <StatTile label="Total plans" value={String(stats.total)} />
        <StatTile label="On sale" value={String(stats.active)} />
        <StatTile label="Off sale" value={String(stats.suspended)} />
      </section>

      <DataTable
        caption="Plans"
        rows={displayed}
        columns={planCols}
        rowKey={(p) => p.id}
        loading={loading}
        toolbarStart={
          <>
          <select
            aria-label="Sort"
            value={`${String(sort.field)}:${sort.dir}`}
            onChange={(e) => {
              const [field, dir] = e.target.value.split(":") as [keyof Plan, "asc" | "desc"];
              setSort({ field, dir });
            }}
            className="h-9 rounded-lg border border-input bg-white px-2 text-sm"
          >
            <option value="createdAt:desc">Newest first</option>
            <option value="name:asc">Name A–Z</option>
            <option value="price:asc">Lowest price</option>
            <option value="price:desc">Highest price</option>
            <option value="durationInDays:asc">Shortest</option>
            <option value="durationInDays:desc">Longest</option>
          </select>
          <label className="flex min-w-[200px] flex-1 items-center gap-2 rounded-[10px] bg-[#F4F6F9] px-3">
            <Search className="h-4 w-4 text-[#5F6673]" aria-hidden />
            <span className="sr-only">Search plans</span>
            <Input placeholder="Search by name, price or duration" value={q} onChange={(e) => setQ(e.target.value)} className="h-9 border-0 bg-transparent px-0 shadow-none focus-visible:ring-0" />
          </label>
          </>
        }
        filterLabel="Sale status"
        filters={[
          { value: "ALL", label: "All" },
          { value: "ACTIVE", label: "On sale" },
          { value: "SUSPENDED", label: "Off sale" },
        ]}
        filter={statusFilter}
        onFilter={(v) => setStatusFilter(v as "ALL" | "ACTIVE" | "SUSPENDED")}
        empty={<EmptyState title="No plans match your filters" />}
        footer={<span>{loading ? "Loading…" : `Showing ${displayed.length} of ${items.length}`}</span>}
      />

      {/* Create */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Create new plan</DialogTitle>
            <DialogDescription>This plan will be available to new subscribers immediately (Sales On).</DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="md:col-span-2 space-y-1">
              <Label htmlFor="plan-new-name">Package name *</Label>
              <Input id="plan-new-name" required value={fName} onChange={(e) => setFName(e.target.value)} placeholder="e.g. Starter" />
            </div>

            {typeAndAllowanceFields}

            <div className="md:col-span-2 space-y-1">
              <Label htmlFor="plan-new-reason">Reason (optional, kept in the audit log)</Label>
              <Input id="plan-new-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setCreateOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button onClick={doCreate} disabled={saving}>
              {saving ? "Creating…" : "Create"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit */}
      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Edit plan</DialogTitle>
            <DialogDescription>Changes apply globally (DB is the source of truth).</DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="md:col-span-2 space-y-1">
              <Label htmlFor="plan-edit-name">Package name *</Label>
              <Input id="plan-edit-name" required value={fName} onChange={(e) => setFName(e.target.value)} />
            </div>

            {typeAndAllowanceFields}

            <div className="md:col-span-2 space-y-1">
              <Label htmlFor="plan-edit-reason">Reason (optional, kept in the audit log)</Label>
              <Input id="plan-edit-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setEditOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button onClick={doUpdate} disabled={saving || !editing}>
              {saving ? "Saving…" : "Save changes"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}