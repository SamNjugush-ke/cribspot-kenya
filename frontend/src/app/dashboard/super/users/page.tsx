// frontend/src/app/dashboard/super/users/page.tsx
"use client";

import React, { useEffect, useMemo, useState } from "react";
import RequirePermission from "@/components/super/RequirePermission";
import { apiFetch } from "@/lib/apiClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { DataTable, EmptyState, FilterTabs, KeyValue, PageHeader, SidePanel, StatusPill, type Column } from "@/components/dashboard/blocks";
import { roleName } from "@/lib/routes";
import { dayLabel } from "@/lib/format";
import { notify } from "@/lib/feedback";

type Role = "SUPER_ADMIN" | "ADMIN" | "LISTER" | "RENTER" | "AGENT" | "EDITOR";

type UserRow = {
  id: string;
  name: string | null;
  email: string;
  role: Role;
  isBanned?: boolean;
  deactivatedAt?: string | null;
  createdAt?: string;
};

const ROLES: Role[] = ["SUPER_ADMIN", "ADMIN", "LISTER", "RENTER", "AGENT", "EDITOR"];
type RoleTab = "ALL" | "RENTER" | "LISTER" | "AGENT" | "EDITOR" | "STAFF";
const ROLE_TABS: { value: RoleTab; label: string }[] = [
  { value: "ALL", label: "All roles" },
  { value: "RENTER", label: "Customers" },
  { value: "LISTER", label: "Listers" },
  { value: "AGENT", label: "Agents" },
  { value: "EDITOR", label: "Editors" },
  { value: "STAFF", label: "Staff" },
];

function clearImpersonationKeys() {
  // Support both conventions used across the project
  localStorage.removeItem("rk_token_impersonator");
  localStorage.removeItem("rk_impersonator_user");
  localStorage.removeItem("rk_impersonated_user");

  localStorage.removeItem("rk_impersonator_token");
  localStorage.removeItem("rk_impersonating");
}

export default function UsersPage() {
  return (
    <RequirePermission anyOf={["MANAGE_USERS"]}>
      <UsersInner />
    </RequirePermission>
  );
}

function UsersInner() {
  const [items, setItems] = useState<UserRow[]>([]);
  const [loading, setLoading] = useState(true);

  // filters
  const [roleFilter, setRoleFilter] = useState<RoleTab>("ALL");
  const [banFilter, setBanFilter] = useState<"ALL" | "BANNED" | "ACTIVE">("ALL");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // create modal
  const [createOpen, setCreateOpen] = useState(false);
  const [cName, setCName] = useState("");
  const [cEmail, setCEmail] = useState("");
  const [cRole, setCRole] = useState<Role>("LISTER");
  const [cPassword, setCPassword] = useState("");

  // confirm modal (ban / impersonate / role change)
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmTitle, setConfirmTitle] = useState("");
  const [confirmBody, setConfirmBody] = useState<React.ReactNode>(null);
  const [confirmReason, setConfirmReason] = useState("");
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [confirmAction, setConfirmAction] = useState<null | (() => Promise<void>)>(null);
  const [confirmReasonPlaceholder, setConfirmReasonPlaceholder] = useState(
    "Short reason (logged/audited)"
  );

  // reset password modal
  const [resetOpen, setResetOpen] = useState(false);
  const [resetUser, setResetUser] = useState<UserRow | null>(null);
  const [resetPassword, setResetPassword] = useState("");
  const [resetPassword2, setResetPassword2] = useState("");
  const [resetBusy, setResetBusy] = useState(false);
  const [resetReveal, setResetReveal] = useState(false);

  useEffect(() => {
    load();
  }, []);

  async function load() {
    try {
      setLoading(true);
      const json = await apiFetch<any>("/api/admin/users");
      const arr: UserRow[] = Array.isArray(json) ? json : json?.items || json?.users || [];
      setItems(arr);
    } catch (e: any) {
      console.error(e);
      notify(e?.message || "Failed to load users");
      setItems([]);
    } finally {
      setLoading(false);
    }
  }

  const displayed = useMemo(() => {
    return items.filter((u) => {
      const okRole = roleFilter === "ALL" || (roleFilter === "STAFF" ? u.role === "ADMIN" || u.role === "SUPER_ADMIN" : u.role === roleFilter);
      const banned = !!u.isBanned;
      const okBan = banFilter === "ALL" || (banFilter === "BANNED" ? banned : !banned);
      return okRole && okBan;
    });
  }, [items, roleFilter, banFilter]);

  function openConfirm(opts: {
    title: string;
    body?: React.ReactNode;
    action: () => Promise<void>;
    reasonPlaceholder?: string;
  }) {
    setConfirmTitle(opts.title);
    setConfirmBody(opts.body ?? null);
    setConfirmAction(() => opts.action);
    setConfirmReason("");
    setConfirmReasonPlaceholder(opts.reasonPlaceholder || "Short reason (logged/audited)");
    setConfirmOpen(true);
  }

  async function runConfirm() {
    if (!confirmAction) return;
    try {
      setConfirmBusy(true);
      await confirmAction();
      setConfirmOpen(false);
    } catch (e: any) {
      console.error(e);
      notify(e?.message || "Action failed");
    } finally {
      setConfirmBusy(false);
    }
  }

  async function createUser() {
    const name = cName.trim();
    const email = cEmail.trim().toLowerCase();
    const password = cPassword;

    if (!email || !password) {
      notify("Email + password are required");
      return;
    }
    if (password.length < 10) {
      notify("Password must be at least 10 characters");
      return;
    }

    try {
      await apiFetch("/api/admin/users", {
        method: "POST",
        body: JSON.stringify({ name: name || undefined, email, role: cRole, password }),
      });
      setCreateOpen(false);
      setCName("");
      setCEmail("");
      setCRole("LISTER");
      setCPassword("");
      await load();
    } catch (e: any) {
      console.error(e);
      notify(e?.message || "Failed to create user");
    }
  }

  function askToggleBan(u: UserRow) {
    const next = !u.isBanned;
    openConfirm({
      title: next ? "Ban user" : "Unban user",
      body: (
        <div className="text-sm text-gray-700 space-y-1">
          <div>
            <b>{u.email}</b>
          </div>
          <div>{next ? "They will be blocked from using the platform." : "They will regain access."}</div>
        </div>
      ),
      action: async () => {
        // The server needs the target state (before: only `reason` was sent, so "Ban" unbanned).
        await apiFetch(`/api/admin/users/${u.id}/ban`, {
          method: "PATCH",
          body: JSON.stringify({ isBanned: next, reason: confirmReason || undefined }),
        });
        await load();
      },
      reasonPlaceholder: next ? "Reason for ban (recommended)" : "Reason (optional)",
    });
  }

  function askChangeRole(u: UserRow, nextRole: Role) {
    if (nextRole === u.role) return;

    openConfirm({
      title: "Change user role",
      body: (
        <div className="text-sm text-gray-700 space-y-1">
          <div>
            <b>{u.email}</b>
          </div>
          <div>
            {roleName(u.role)} → <b>{roleName(nextRole)}</b>
          </div>
        </div>
      ),
      action: async () => {
        await apiFetch(`/api/admin/users/${u.id}/role`, {
          method: "PATCH",
          body: JSON.stringify({ role: nextRole, reason: confirmReason || undefined }),
        });
        await load();
      },
      reasonPlaceholder: "Reason (recommended)",
    });
  }

  function askResetPassword(u: UserRow) {
    setResetUser(u);
    setResetPassword("");
    setResetPassword2("");
    setResetReveal(false);
    setConfirmReason("");
    setResetOpen(true);
  }

  async function doResetPassword() {
    if (!resetUser) return;

    const p1 = resetPassword;
    const p2 = resetPassword2;

    if (!p1 || p1.length < 10) {
      notify("Password must be at least 10 characters");
      return;
    }
    if (p1 !== p2) {
      notify("Passwords do not match");
      return;
    }

    try {
      setResetBusy(true);

      // ✅ assumes you added PATCH /api/admin/users/:id/password
      await apiFetch(`/api/admin/users/${resetUser.id}/password`, {
        method: "PATCH",
        body: JSON.stringify({
          newPassword: p1,
          reason: confirmReason || undefined,
        }),
      });

      setResetOpen(false);
      setResetUser(null);
      setResetPassword("");
      setResetPassword2("");
      setConfirmReason("");

      // Optional: refresh list (not strictly necessary, but keeps UI consistent)
      await load();

      notify("Password reset successfully.");
    } catch (e: any) {
      console.error(e);
      notify(e?.message || "Failed to reset password");
    } finally {
      setResetBusy(false);
    }
  }

  function askImpersonate(u: UserRow) {
    openConfirm({
      title: "Impersonate user",
      body: (
        <div className="text-sm text-gray-700 space-y-2">
          <div>
            You’re about to impersonate <b>{u.email}</b>.
          </div>
          <div className="text-xs text-[#5F6673]">
            Use this only to help a user with a problem. Every session is recorded in the audit log.
          </div>
        </div>
      ),
      action: async () => {
        const res = await apiFetch<{ token: string }>(`/api/admin/users/${u.id}/impersonate`, {
          method: "POST",
          body: JSON.stringify({ reason: confirmReason || undefined }),
        });

        if (!res?.token) throw new Error("No token returned from impersonation");

        // 1) Preserve original token (impersonator) if not already stored
        const currentToken = localStorage.getItem("rk_token");
        if (currentToken) {
          // If already impersonating, we don't overwrite the original; keep the first one.
          if (!localStorage.getItem("rk_token_impersonator") && !localStorage.getItem("rk_impersonator_token")) {
            localStorage.setItem("rk_token_impersonator", currentToken);
            localStorage.setItem("rk_impersonator_token", currentToken);
          }
        }

        // 2) Preserve impersonator identity (best-effort)
        const rawMe = localStorage.getItem("rk_user");
        if (rawMe) {
          if (!localStorage.getItem("rk_impersonator_user")) localStorage.setItem("rk_impersonator_user", rawMe);
          localStorage.setItem("rk_impersonating", "1");
        }

        // 3) Store impersonated identity (best-effort for UI/banner)
        localStorage.setItem(
          "rk_impersonated_user",
          JSON.stringify({ id: u.id, email: u.email, name: u.name, role: u.role })
        );

        // 4) Swap token -> now you are impersonated
        localStorage.setItem("rk_token", res.token);

        // 5) Force re-hydration of /me (your AuthBootstrap will repopulate rk_user)
        localStorage.removeItem("rk_user");

        // 6) Activity baseline (avoid immediate idle logout)
        localStorage.setItem("rk_last_activity", String(Date.now()));

        // 7) Go to dashboard; header will show impersonation banner via rk_token_impersonator
        window.location.href = "/dashboard";
      },
      reasonPlaceholder: "Reason for impersonation (recommended)",
    });
  }

  function askStopImpersonation() {
    openConfirm({
      title: "Stop impersonating",
      body: (
        <div className="text-sm text-gray-700 space-y-2">
          <div>You’re about to revert back to your original account.</div>
        </div>
      ),
      action: async () => {
        const original = localStorage.getItem("rk_token_impersonator") || localStorage.getItem("rk_impersonator_token");

        if (!original) {
          clearImpersonationKeys();
          notify("No original token found (you may not be impersonating).");
          return;
        }

        localStorage.setItem("rk_token", original);
        localStorage.removeItem("rk_user");
        clearImpersonationKeys();
        localStorage.setItem("rk_last_activity", String(Date.now()));
        window.location.href = "/dashboard";
      },
      reasonPlaceholder: "Reason (optional)",
    });
  }

  const isImpersonating = useMemo(() => {
    if (typeof window === "undefined") return false;
    return !!(localStorage.getItem("rk_token_impersonator") || localStorage.getItem("rk_impersonator_token"));
  }, []);

  const selected = items.find((u) => u.id === selectedId) ?? null;
  const statusPill = (u: UserRow) =>
    u.isBanned ? <StatusPill tone="red">Banned</StatusPill> : u.deactivatedAt ? <StatusPill tone="grey">Deactivated</StatusPill> : <StatusPill tone="green">Active</StatusPill>;
  const cols: Column<UserRow>[] = [
    { key: "name", header: "Name", cell: (u) => <strong>{u.name || "—"}</strong> },
    { key: "email", header: "Email", cell: (u) => u.email },
    { key: "role", header: "Role", cell: (u) => <StatusPill tone={u.role === "ADMIN" || u.role === "SUPER_ADMIN" ? "blue" : "grey"}>{roleName(u.role)}</StatusPill> },
    { key: "status", header: "Status", cell: statusPill },
    { key: "joined", header: "Joined", cell: (u) => <span className="whitespace-nowrap">{u.createdAt ? dayLabel(u.createdAt) : "—"}</span> },
    {
      key: "manage",
      header: "Actions",
      srOnlyHeader: true,
      className: "text-right",
      cell: (u) => (
        <Button size="sm" variant={selectedId === u.id ? "default" : "outline"} onClick={() => setSelectedId(u.id)} aria-label={`Manage ${u.name || u.email}`}>
          Manage
        </Button>
      ),
    },
  ];

  return (
    <section className="space-y-5">
      <PageHeader
        title="Users"
        description={loading ? "Loading…" : `${items.length} accounts`}
        actions={
          <>
            <Button variant="outline" onClick={load}>
              Refresh
            </Button>
            {isImpersonating && (
              <Button variant="outline" className="border-red-300 text-red-700" onClick={askStopImpersonation}>
                Stop impersonating
              </Button>
            )}
            <Button onClick={() => setCreateOpen(true)}>Add a user</Button>
          </>
        }
      />

      <div className={`grid gap-5 ${selected ? "lg:grid-cols-[minmax(0,1fr)_340px]" : ""}`}>
        <DataTable
          caption="Users"
          rows={displayed}
          columns={cols}
          rowKey={(u) => u.id}
          loading={loading}
          searchText={(u) => `${u.name ?? ""} ${u.email} ${roleName(u.role)}`}
          searchLabel="Search name or email"
          toolbarStart={<FilterTabs label="Role" options={ROLE_TABS} value={roleFilter} onChange={(v) => setRoleFilter(v as RoleTab)} />}
          filterLabel="Account status"
          filters={[
            { value: "ACTIVE", label: "Active" },
            { value: "BANNED", label: "Banned" },
            { value: "ALL", label: "All" },
          ]}
          filter={banFilter}
          onFilter={(v) => setBanFilter(v as "ALL" | "BANNED" | "ACTIVE")}
          empty={<EmptyState title="No users match your filters" />}
        />

        {selected ? (
          <SidePanel title={selected.name || selected.email} onClose={() => setSelectedId(null)}>
            <KeyValue
              rows={[
                ["Email", selected.email],
                ["Role", roleName(selected.role)],
                ["Status", statusPill(selected)],
                ["Joined", selected.createdAt ? dayLabel(selected.createdAt) : "—"],
              ]}
            />
            <div>
              <label htmlFor="user-role" className="text-sm font-medium">
                Change role
              </label>
              <select id="user-role" className="mt-1 h-10 w-full rounded-lg border border-input bg-white px-3 text-sm" value={selected.role} onChange={(e) => askChangeRole(selected, e.target.value as Role)}>
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {roleName(r)}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-2">
              {selected.deactivatedAt && (
                <Button
                  variant="outline"
                  onClick={async () => {
                    await apiFetch(`/api/admin/users/${selected.id}/reactivate`, { method: "PATCH", body: JSON.stringify({}) });
                    await load();
                  }}
                >
                  Reactivate
                </Button>
              )}
              <Button variant="outline" onClick={() => askResetPassword(selected)}>
                Reset password
              </Button>
              <Button variant="outline" onClick={() => askImpersonate(selected)}>
                Impersonate
              </Button>
              <Button variant="outline" className={selected.isBanned ? "border-green-300 text-green-700" : "border-red-300 text-red-700"} onClick={() => askToggleBan(selected)}>
                {selected.isBanned ? "Unban" : "Ban"}
              </Button>
            </div>
          </SidePanel>
        ) : null}
      </div>

      {/* Create user dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Add a user</DialogTitle>
          </DialogHeader>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="md:col-span-2">
              <Input placeholder="Name (optional)" value={cName} onChange={(e) => setCName(e.target.value)} />
            </div>

            <div className="md:col-span-2">
              <Input placeholder="Email" value={cEmail} onChange={(e) => setCEmail(e.target.value)} />
            </div>

            <div>
              <select aria-label="Role for the new account" className="border rounded px-2 py-2 w-full" value={cRole} onChange={(e) => setCRole(e.target.value as Role)}>
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {roleName(r)}
                  </option>
                ))}
              </select>
              <div className="text-xs text-[#5F6673] mt-1">Primary role</div>
            </div>

            <div>
              <Input placeholder="Password" type="password" value={cPassword} onChange={(e) => setCPassword(e.target.value)} />
              <div className="text-xs text-[#5F6673] mt-1">Temporary password</div>
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button className="bg-brand-blue text-white" onClick={createUser}>
              Create
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reset password dialog */}
      <Dialog
        open={resetOpen}
        onOpenChange={(open) => {
          setResetOpen(open);
          if (!open) {
            setResetUser(null);
            setResetPassword("");
            setResetPassword2("");
            setConfirmReason("");
            setResetReveal(false);
          }
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Reset password</DialogTitle>
          </DialogHeader>

          <div className="space-y-4">
            <div className="text-sm text-gray-700">
              Resetting password for: <b>{resetUser?.email}</b>
            </div>

            <div className="space-y-2">
              <div className="text-sm font-medium text-gray-700">New password</div>
              <Input
                type={resetReveal ? "text" : "password"}
                placeholder="New temporary password"
                value={resetPassword}
                onChange={(e) => setResetPassword(e.target.value)}
              />
            </div>

            <div className="space-y-2">
              <div className="text-sm font-medium text-gray-700">Confirm new password</div>
              <Input
                type={resetReveal ? "text" : "password"}
                placeholder="Re-enter password"
                value={resetPassword2}
                onChange={(e) => setResetPassword2(e.target.value)}
              />
            </div>

            <div className="flex items-center gap-2">
              <input
                id="reveal_pw"
                type="checkbox"
                className="h-4 w-4"
                checked={resetReveal}
                onChange={(e) => setResetReveal(e.target.checked)}
              />
              <label htmlFor="reveal_pw" className="text-sm text-gray-700">
                Show password
              </label>
            </div>

            <div className="space-y-2">
              <div className="text-sm font-medium text-gray-700">Reason</div>
              <Input
                placeholder="Reason (recommended)"
                value={confirmReason}
                onChange={(e) => setConfirmReason(e.target.value)}
              />
              <div className="text-xs text-[#5F6673]">
                Tip: “User forgot password” is a classic.
              </div>
            </div>

            <div className="rounded-md border bg-amber-50 p-3 text-sm text-amber-900">
              This sets a <b>temporary</b> password. Tell the user to log in and change it immediately.
            
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setResetOpen(false)} disabled={resetBusy}>
              Cancel
            </Button>
            <Button className="bg-brand-blue text-white" onClick={doResetPassword} disabled={resetBusy}>
              {resetBusy ? "Resetting…" : "Reset Password"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirm dialog */}
      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{confirmTitle}</DialogTitle>
          </DialogHeader>

          {confirmBody}

          <div className="space-y-2">
            <div className="text-sm font-medium text-gray-700">Reason</div>
            <Input
              placeholder={confirmReasonPlaceholder}
              value={confirmReason}
              onChange={(e) => setConfirmReason(e.target.value)}
            />
            <div className="text-xs text-[#5F6673]">It is kept in the audit log with this change.</div>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setConfirmOpen(false)} disabled={confirmBusy}>
              Cancel
            </Button>
            <Button className="bg-brand-blue text-white" onClick={runConfirm} disabled={confirmBusy}>
              {confirmBusy ? "Working…" : "Confirm"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}