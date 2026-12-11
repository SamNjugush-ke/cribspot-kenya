// frontend/app/dashboard/super/reports/page.tsx
"use client";
import { dateTimeLabel } from '@/lib/format';
import { usePermissions } from "@/components/super/PermissionsProvider";

import { useEffect, useMemo, useState } from "react";
import RequirePermission from "@/components/super/RequirePermission";
import { Download, FileText } from "lucide-react";
import { DataTable, EmptyState, PageHeader, StatusPill, type Column } from "@/components/dashboard/blocks";
import { roleName } from "@/lib/routes";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { API_BASE } from "@/lib/api";

type ExportKey = "users" | "listings" | "payments" | "subscriptions" | "audit";
type ExportFormat = "csv" | "json";
type AnyRow = Record<string, any>;

function buildQuery(params: Record<string, string | undefined>) {
  const q = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && String(v).trim() !== "") q.set(k, String(v));
  });
  const s = q.toString();
  return s ? `?${s}` : "";
}

function getTokenHeader(): HeadersInit {
  const token = typeof window !== "undefined" ? localStorage.getItem("rk_token") : null;
  const h: Record<string, string> = {};
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

function joinUrl(base: string, path: string) {
  const b = (base || "").replace(/\/+$/, "");
  const p = (path || "").replace(/^\/+/, "");
  return `${b}/${p}`;
}

/**
 * IMPORTANT:
 * API_BASE already includes `/api` (standardized in @/lib/api)
 * So super exports path must be: `${API_BASE}/admin/exports/...`
 * NOT `${API_BASE}/api/admin/...` (that becomes /api/api/admin...)
 */
async function fetchJsonExport(key: ExportKey, query: string) {
  const url = joinUrl(API_BASE, `/admin/exports/${key}${query}`);
  const res = await fetch(url, { headers: getTokenHeader(), cache: "no-store" });

  const contentType = res.headers.get("content-type") || "";
  const body = contentType.includes("application/json")
    ? await res.json().catch(() => null)
    : await res.text().catch(() => "");

  if (!res.ok) {
    const msg =
      (body && (body.message || body.error)) ||
      (typeof body === "string" && body.trim() ? body : null) ||
      `Failed to load ${key} (${res.status})`;
    throw new Error(msg);
  }

  // Normalize common shapes
  if (Array.isArray(body)) return body as AnyRow[];
  if (body?.items && Array.isArray(body.items)) return body.items as AnyRow[];
  if (body?.data && Array.isArray(body.data)) return body.data as AnyRow[];
  if (body?.rows && Array.isArray(body.rows)) return body.rows as AnyRow[];
  return [];
}

function pickFirstDateField(row: AnyRow): string | null {
  const candidates = ["createdAt", "updatedAt", "paidAt", "date", "timestamp", "expiresAt", "endAt", "endsAt", "startAt"];
  for (const k of candidates) {
    if (row?.[k]) return k;
  }
  const atKey = Object.keys(row || {}).find((k) => /At$/.test(k) && row[k]);
  return atKey || null;
}

function inDateRange(row: AnyRow, from?: string, to?: string) {
  if (!from && !to) return true;
  const field = pickFirstDateField(row);
  if (!field) return true;

  const raw = row[field];
  const dt = new Date(raw);
  if (Number.isNaN(dt.getTime())) return true;

  const fromDt = from ? new Date(from + "T00:00:00.000Z") : null;
  const toDt = to ? new Date(to + "T23:59:59.999Z") : null;

  if (fromDt && dt < fromDt) return false;
  if (toDt && dt > toDt) return false;
  return true;
}

function keywordHit(row: AnyRow, q: string) {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  try {
    const text = JSON.stringify(row).toLowerCase();
    return text.includes(needle);
  } catch {
    return true;
  }
}

function toCsv(rows: AnyRow[]) {
  const headers = Array.from(new Set(rows.flatMap((r) => Object.keys(r || {}))));

  const esc = (v: any) => {
    if (v === null || v === undefined) return "";
    const s = typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? String(v) : JSON.stringify(v);
    const needsQuotes = /[,"\n]/.test(s);
    const safe = s.replace(/"/g, '""');
    return needsQuotes ? `"${safe}"` : safe;
  };

  const lines = [headers.join(","), ...rows.map((r) => headers.map((h) => esc(r?.[h])).join(","))];
  return lines.join("\n");
}

function downloadBlob(content: string, filename: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

function uniqueValues(rows: AnyRow[], key: string) {
  const s = new Set<string>();
  for (const r of rows) {
    const v = r?.[key];
    if (v === null || v === undefined) continue;
    s.add(String(v));
  }
  return Array.from(s).sort((a, b) => a.localeCompare(b));
}

export default function SuperReportsPage() {
  return (
    <RequirePermission anyOf={["EXPORT_DATA"]}>
      <ReportsInner />
    </RequirePermission>
  );
}

function ReportsInner() {
  const [tab, setTab] = useState<ExportKey>("users");
  // U-26: the audit export needs VIEW_SYSTEM_LOGS (R-M20); without it the tab is not offered.
  const { role, permissions } = usePermissions();
  const canAudit = role === "SUPER_ADMIN" || (permissions as string[]).includes("VIEW_SYSTEM_LOGS");

  // Common filters
  const [from, setFrom] = useState(""); // YYYY-MM-DD
  const [to, setTo] = useState("");
  const [q, setQ] = useState("");

  // Per-tab filters
  const [userStatus, setUserStatus] = useState<"ALL" | "ACTIVE" | "INACTIVE">("ALL");
  const [userRole, setUserRole] = useState<string>("ALL");

  const [listingStatus, setListingStatus] = useState<string>("ALL");
  const [listingFeatured, setListingFeatured] = useState<"ALL" | "YES" | "NO">("ALL");

  const [paymentStatus, setPaymentStatus] = useState<string>("ALL");
  const [paymentProvider, setPaymentProvider] = useState<string>("ALL");

  const [subState, setSubState] = useState<"ALL" | "ACTIVE" | "EXPIRED">("ALL");

  const [auditAction, setAuditAction] = useState<string>("ALL");

  // Data
  const [rawRows, setRawRows] = useState<AnyRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string>("");

  // Always fetch JSON for table preview
  const queryForServer = useMemo(() => {
    // The dates and search filter the rows on this screen; the export endpoints take only the format.
    return buildQuery({ format: "json" });
  }, []);

  useEffect(() => {
    let alive = true;

    async function load() {
      try {
        setLoading(true);
        setErr("");

        const rows = await fetchJsonExport(tab, queryForServer);

        if (!alive) return;
        setRawRows(Array.isArray(rows) ? rows : []);
      } catch (e: any) {
        if (!alive) return;
        setRawRows([]);
        setErr(e?.message || "Failed to load data");
      } finally {
        if (alive) setLoading(false);
      }
    }

    load();
    return () => {
      alive = false;
    };
  }, [tab, queryForServer]);

  // Derived options
  const userRoles = useMemo(() => uniqueValues(rawRows, "role"), [rawRows]);
  const listingStatuses = useMemo(() => uniqueValues(rawRows, "status"), [rawRows]);
  const paymentStatuses = useMemo(() => uniqueValues(rawRows, "status"), [rawRows]);
  const paymentProviders = useMemo(() => uniqueValues(rawRows, "provider"), [rawRows]);
  const auditActions = useMemo(() => uniqueValues(rawRows, "action"), [rawRows]);

  // Client-side filtering
  const visibleRows = useMemo(() => {
    let out = [...rawRows];

    out = out.filter((r) => inDateRange(r, from || undefined, to || undefined));
    out = out.filter((r) => keywordHit(r, q));

    if (tab === "users") {
      if (userStatus !== "ALL") {
        out = out.filter((r) => {
          const isBanned = !!r?.isBanned;
          const active = !isBanned;
          return userStatus === "ACTIVE" ? active : !active;
        });
      }
      if (userRole !== "ALL") out = out.filter((r) => String(r?.role) === userRole);
    }

    if (tab === "listings") {
      if (listingStatus !== "ALL") out = out.filter((r) => String(r?.status) === listingStatus);
      if (listingFeatured !== "ALL") out = out.filter((r) => (listingFeatured === "YES" ? !!r?.featured : !r?.featured));
    }

    if (tab === "payments") {
      if (paymentStatus !== "ALL") out = out.filter((r) => String(r?.status) === paymentStatus);
      if (paymentProvider !== "ALL") out = out.filter((r) => String(r?.provider) === paymentProvider);
    }

    if (tab === "subscriptions") {
      if (subState !== "ALL") {
        out = out.filter((r) => {
          const endRaw = r?.endsAt ?? r?.endAt ?? r?.expiresAt;
          if (!endRaw) return subState === "ACTIVE";
          const end = new Date(endRaw);
          if (Number.isNaN(end.getTime())) return subState === "ACTIVE";
          const active = end.getTime() >= Date.now();
          return subState === "ACTIVE" ? active : !active;
        });
      }
    }

    if (tab === "audit") {
      if (auditAction !== "ALL") out = out.filter((r) => String(r?.action) === auditAction);
    }

    return out;
  }, [
    rawRows,
    tab,
    from,
    to,
    q,
    userStatus,
    userRole,
    listingStatus,
    listingFeatured,
    paymentStatus,
    paymentProvider,
    subState,
    auditAction,
  ]);

  const columns = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of visibleRows.slice(0, 300)) {
      for (const k of Object.keys(r || {})) counts.set(k, (counts.get(k) || 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([k]) => k)
      .slice(0, 12);
  }, [visibleRows]);

  function renderCell(v: any) {
    if (v === null || v === undefined) return <span className="opacity-50">—</span>;
    if (typeof v === "boolean") return v ? <StatusPill tone="green">Yes</StatusPill> : <StatusPill tone="grey">No</StatusPill>;
    if (typeof v === "number") return v.toLocaleString();
    if (typeof v === "string") {
      if (/^\d{4}-\d{2}-\d{2}T/.test(v)) return dateTimeLabel(v);
      return v;
    }
    try {
      const s = JSON.stringify(v);
      return s.length > 80 ? s.slice(0, 77) + "…" : s;
    } catch {
      return String(v);
    }
  }

  function exportVisible(format: ExportFormat) {
    const date = new Date().toISOString().slice(0, 10);
    const base = `${tab}_${date}_visible_${visibleRows.length}`;

    if (format === "json") {
      downloadBlob(JSON.stringify(visibleRows, null, 2), `${base}.json`, "application/json");
      return;
    }

    const csv = toCsv(visibleRows);
    downloadBlob(csv, `${base}.csv`, "text/csv;charset=utf-8");
  }

  const jsonLink = useMemo(() => {
    return joinUrl(
      API_BASE,
      `/admin/exports/${tab}${buildQuery({ format: "json" })}`
    );
  }, [tab]);

  const REPORTS: { key: ExportKey; title: string; text: string }[] = [
    { key: "users", title: "Users", text: "Every account with its role and status." },
    { key: "listings", title: "Rental listings", text: "Every rental listing with its status and featured flag." },
    { key: "payments", title: "Payments", text: "Package payments (CribSpot revenue). Guest money held for hosts is under Finance." },
    { key: "subscriptions", title: "Packages held", text: "Every package listers hold, with its dates and allowances." },
    ...(canAudit ? [{ key: "audit" as ExportKey, title: "Audit log", text: "Who did what and when." }] : []),
  ];
  const clearFilters = () => {
    setFrom("");
    setTo("");
    setQ("");
    setUserStatus("ALL");
    setUserRole("ALL");
    setListingStatus("ALL");
    setListingFeatured("ALL");
    setPaymentStatus("ALL");
    setPaymentProvider("ALL");
    setSubState("ALL");
    setAuditAction("ALL");
  };
  const opt = (values: string[]) =>
    values.map((v) => (
      <option key={v} value={v}>
        {v}
      </option>
    ));
  const tableCols: Column<AnyRow>[] = columns.map((c) => ({ key: c, header: c, cell: (r) => <span className="block max-w-[260px] truncate">{renderCell(r?.[c])}</span> }));
  const current = REPORTS.find((r) => r.key === tab);

  return (
    <section className="space-y-5">
      <PageHeader
        title="Reports"
        description="Choose a report, filter it, and export exactly what you see. Payments here are package payments (CribSpot revenue); guest money held for hosts is reported under Finance, with its own exports."
        actions={
          <>
            <Button variant="outline" onClick={() => exportVisible("csv")} disabled={loading}>
              <Download className="mr-2 h-4 w-4" aria-hidden />
              Export CSV
            </Button>
            <Button variant="outline" onClick={() => exportVisible("json")} disabled={loading}>
              <Download className="mr-2 h-4 w-4" aria-hidden />
              Export JSON
            </Button>
          </>
        }
      />

      <div role="tablist" aria-label="Reports" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {REPORTS.map((r) => {
          const on = tab === r.key;
          return (
            <button
              key={r.key}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => setTab(r.key)}
              className={`dash-focus flex flex-col gap-1 rounded-[18px] border bg-white p-4 text-left transition-colors ${on ? "border-[#004AAD] ring-1 ring-[#004AAD]" : "border-[#E8EBF0] hover:border-[#B9CBE6]"}`}
            >
              <span className="flex items-center gap-2 font-bold text-[#00214F]">
                <FileText className="h-4 w-4 text-[#004AAD]" aria-hidden />
                {r.title}
              </span>
              <span className="text-sm text-[#5F6673]">{r.text}</span>
              <span className="mt-1 text-xs font-semibold text-[#004AAD]">{on ? "Showing below" : "Show this report"}</span>
            </button>
          );
        })}
      </div>

      <div role="tabpanel" aria-label={current?.title ?? "Report"}>
        <DataTable
          caption={current?.title ?? "Report"}
          rows={visibleRows}
          columns={tableCols}
          rowKey={(r) => String(r?.id ?? JSON.stringify(r).slice(0, 80))}
          loading={loading}
          pageSize={50}
          toolbarStart={
            <div className="flex w-full flex-wrap items-center gap-2">
              <label className="flex min-w-[200px] flex-1 items-center gap-2 rounded-[10px] bg-[#F4F6F9] px-3">
                <span className="sr-only">Keyword</span>
                <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Email, id, action or any word" className="h-9 border-0 bg-transparent px-0 shadow-none focus-visible:ring-0" />
              </label>
              <Input type="date" aria-label="From date" className="h-9 w-40" value={from} onChange={(e) => setFrom(e.target.value)} />
              <Input type="date" aria-label="To date" className="h-9 w-40" value={to} onChange={(e) => setTo(e.target.value)} />
              {tab === "users" ? (
                <>
                  <select aria-label="User status" value={userStatus} onChange={(e) => setUserStatus(e.target.value as "ALL" | "ACTIVE" | "INACTIVE")} className="h-9 rounded-lg border border-input bg-white px-2 text-sm" title="Active means the account is not banned.">
                    <option value="ALL">All statuses</option>
                    <option value="ACTIVE">Active (not banned)</option>
                    <option value="INACTIVE">Banned</option>
                  </select>
                  <select aria-label="User role" value={userRole} onChange={(e) => setUserRole(e.target.value)} className="h-9 rounded-lg border border-input bg-white px-2 text-sm">
                    <option value="ALL">All roles</option>
                    {userRoles.map((r) => (
                      <option key={r} value={r}>
                        {roleName(r)}
                      </option>
                    ))}
                  </select>
                </>
              ) : null}
              {tab === "listings" ? (
                <>
                  <select aria-label="Listing status" value={listingStatus} onChange={(e) => setListingStatus(e.target.value)} className="h-9 rounded-lg border border-input bg-white px-2 text-sm">
                    <option value="ALL">All statuses</option>
                    {opt(listingStatuses)}
                  </select>
                  <select aria-label="Featured listings" value={listingFeatured} onChange={(e) => setListingFeatured(e.target.value as "ALL" | "YES" | "NO")} className="h-9 rounded-lg border border-input bg-white px-2 text-sm">
                    <option value="ALL">Featured or not</option>
                    <option value="YES">Featured</option>
                    <option value="NO">Not featured</option>
                  </select>
                </>
              ) : null}
              {tab === "payments" ? (
                <>
                  <select aria-label="Payment status" value={paymentStatus} onChange={(e) => setPaymentStatus(e.target.value)} className="h-9 rounded-lg border border-input bg-white px-2 text-sm">
                    <option value="ALL">All statuses</option>
                    {opt(paymentStatuses)}
                  </select>
                  <select aria-label="Payment method" value={paymentProvider} onChange={(e) => setPaymentProvider(e.target.value)} className="h-9 rounded-lg border border-input bg-white px-2 text-sm">
                    <option value="ALL">All methods</option>
                    {opt(paymentProviders)}
                  </select>
                </>
              ) : null}
              {tab === "subscriptions" ? (
                <select aria-label="Package state" value={subState} onChange={(e) => setSubState(e.target.value as "ALL" | "ACTIVE" | "EXPIRED")} className="h-9 rounded-lg border border-input bg-white px-2 text-sm" title="Ended means the end date has passed.">
                  <option value="ALL">Running or ended</option>
                  <option value="ACTIVE">Running</option>
                  <option value="EXPIRED">Ended</option>
                </select>
              ) : null}
              {tab === "audit" ? (
                <select aria-label="Audit action" value={auditAction} onChange={(e) => setAuditAction(e.target.value)} className="h-9 rounded-lg border border-input bg-white px-2 text-sm">
                  <option value="ALL">All actions</option>
                  {opt(auditActions)}
                </select>
              ) : null}
              <Button variant="outline" size="sm" onClick={clearFilters}>
                Clear filters
              </Button>
            </div>
          }
          empty={<EmptyState title={err ? "This report could not be loaded" : "No rows match the current filters"} text={err || undefined} />}
          footer={
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              <span>
                Showing <b>{visibleRows.length.toLocaleString("en-KE")}</b> rows
                {rawRows.length !== visibleRows.length ? <span> (filtered from {rawRows.length.toLocaleString("en-KE")})</span> : null}. Export includes every row shown.
              </span>
              <Button variant="outline" size="sm" onClick={() => navigator.clipboard.writeText(jsonLink)}>
                Copy JSON link
              </Button>
            </div>
          }
        />
      </div>
    </section>
  );
}