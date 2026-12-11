import api from "@/lib/api";
import EP from "@/lib/endpoints";
import type { Role, Permission, RoleDefinition, UserLite, UserRoleAttach, AuditEvent } from "@/types/rbac";
import { adminFetch } from "@/lib/adminFetch";

/** Every permission the backend knows (Prisma enum `Permission`), grouped, with plain names (H-037 → A-59). */
export const PERMISSION_LABELS: Record<Permission, string> = {
  ACCESS_FULL_ANALYTICS: "See all analytics",
  VIEW_OWN_PERFORMANCE: "See own performance",
  VIEW_ANALYTICS: "See the admin overview and analytics",
  VIEW_ALL_MESSAGES: "Read all messages",
  REPLY_MESSAGES: "Reply to messages",
  BULK_NOTIFICATIONS: "Send bulk notifications",
  SEND_ANNOUNCEMENTS: "Send announcements",
  MANAGE_BLOG_SETTINGS: "Manage blog settings",
  BLOG_CRUD: "Write and edit blog posts",
  MODERATE_COMMENTS: "Moderate comments",
  CONFIGURE_PAYMENT_GATEWAYS: "Configure payment gateways",
  VIEW_TRANSACTIONS_ALL: "See all package payments",
  MANUAL_REFUND: "Record manual package refunds",
  VIEW_OWN_INVOICES: "See own invoices",
  MANAGE_PACKAGES: "Manage packages and coupons",
  ASSIGN_PACKAGES: "Give packages to users",
  ENFORCE_QUOTAS: "Enforce allowances",
  VIEW_QUOTA_DASHBOARDS: "See packages held",
  VIEW_OWN_QUOTA: "See own allowances",
  APPROVE_LISTINGS: "Moderate rental listings",
  FEATURE_LISTINGS: "Feature listings",
  REMOVE_FLAG_LISTINGS: "Remove flagged listings",
  CRUD_OWN_LISTINGS: "Manage own listings",
  PUBLISH_OWN_LISTINGS: "Publish own listings",
  MANAGE_OWN_STAYS: "Host BnB stays (own stays, wallet)",
  MANAGE_OWN_STAY_RESERVATIONS: "Answer own BnB bookings",
  MODERATE_STAYS: "Moderate BnB stays and hosts",
  VIEW_ALL_RESERVATIONS: "See all BnB bookings",
  RESOLVE_RESERVATION_DISPUTES: "Decide BnB disputes and cancel bookings",
  MANAGE_LISTER_AGENT_ACCOUNTS: "Manage lister and agent accounts",
  APPROVE_AGENT_PROFILES: "Approve agent profiles",
  MODERATE_RENTERS: "Moderate customers",
  MANAGE_USERS: "Manage users",
  IMPERSONATE_USER: "Sign in as another user",
  MANAGE_SUPER_ADMIN_ACCOUNTS: "Manage super admin accounts",
  CHANGE_PLATFORM_SETTINGS: "Change platform settings (legacy)",
  MANAGE_SETTINGS: "Manage platform and BnB settings",
  MANAGE_PLATFORM_RULES: "Change rules and limits",
  EDIT_ROLE_DEFINITIONS: "Edit roles and permissions",
  VIEW_SYSTEM_LOGS: "See the audit log",
  MAINTENANCE_BACKUPS: "Run backups",
  EXPORT_DATA: "Export reports",
  PROCESS_PAYOUTS: "Pay host withdrawals",
  PROCESS_REFUNDS: "Send guest refunds",
  MANAGE_PLATFORM_FEES: "Change the processing fee",
  VIEW_LEDGER: "See the ledger and finance reports",
};

export const PERMISSION_GROUPS: Record<string, Permission[]> = {
  "Analytics": ["VIEW_ANALYTICS", "ACCESS_FULL_ANALYTICS", "VIEW_OWN_PERFORMANCE"],
  "Messages and announcements": ["VIEW_ALL_MESSAGES", "REPLY_MESSAGES", "BULK_NOTIFICATIONS", "SEND_ANNOUNCEMENTS"],
  "Blog": ["MANAGE_BLOG_SETTINGS", "BLOG_CRUD", "MODERATE_COMMENTS"],
  "Packages and package payments": ["VIEW_TRANSACTIONS_ALL", "MANAGE_PACKAGES", "ASSIGN_PACKAGES", "VIEW_QUOTA_DASHBOARDS", "ENFORCE_QUOTAS", "MANUAL_REFUND", "CONFIGURE_PAYMENT_GATEWAYS", "VIEW_OWN_INVOICES", "VIEW_OWN_QUOTA"],
  "Rental listings": ["APPROVE_LISTINGS", "FEATURE_LISTINGS", "REMOVE_FLAG_LISTINGS", "CRUD_OWN_LISTINGS", "PUBLISH_OWN_LISTINGS"],
  "BnB stays": ["MODERATE_STAYS", "VIEW_ALL_RESERVATIONS", "RESOLVE_RESERVATION_DISPUTES", "MANAGE_OWN_STAYS", "MANAGE_OWN_STAY_RESERVATIONS"],
  "Guest funds and payouts": ["PROCESS_PAYOUTS", "PROCESS_REFUNDS", "MANAGE_PLATFORM_FEES", "VIEW_LEDGER"],
  "Users": ["MANAGE_USERS", "IMPERSONATE_USER", "MANAGE_LISTER_AGENT_ACCOUNTS", "APPROVE_AGENT_PROFILES", "MODERATE_RENTERS"],
  "Platform and security": ["MANAGE_SETTINGS", "MANAGE_PLATFORM_RULES", "CHANGE_PLATFORM_SETTINGS", "EDIT_ROLE_DEFINITIONS", "VIEW_SYSTEM_LOGS", "EXPORT_DATA", "MANAGE_SUPER_ADMIN_ACCOUNTS", "MAINTENANCE_BACKUPS"],
};

const mockRoles: RoleDefinition[] = [
  { id: "r1", name: "ADMIN", description: "Platform admin", permissions: ["VIEW_SYSTEM_LOGS","EDIT_ROLE_DEFINITIONS"] },
  { id: "r2", name: "EDITOR", description: "Blog editor", permissions: ["BLOG_CRUD","MODERATE_COMMENTS"] },
];

const mockUsers: UserLite[] = [
  { id: "1", name: "Super Admin", email: "super@rk.co.ke", role: "SUPER_ADMIN" },
  { id: "2", name: "Main Admin", email: "admin@rk.co.ke", role: "ADMIN" },
  { id: "3", name: "Mercy Lister", email: "lister@rk.co.ke", role: "LISTER" },
  { id: "4", name: "Jane Renter", email: "renter@rk.co.ke", role: "RENTER" },
];

export async function getRoleDefs(q?: string): Promise<RoleDefinition[]> {
  try {
    const res = await api.get(EP.roleDefs, { params: { q: q || "" } });
    return res.data as RoleDefinition[];
  } catch {
    return mockRoles.filter(r => !q || r.name.toLowerCase().includes((q||"").toLowerCase()));
  }
}

export async function createRoleDef(payload: { name: string; description?: string; permissions: Permission[]; }): Promise<RoleDefinition> {
  try {
    const res = await api.post(EP.roleDefs, payload);
    return res.data as RoleDefinition;
  } catch {
    return { id: Math.random().toString(36).slice(2), ...payload };
  }
}

export async function updateRoleDef(nameOrId: string, payload: { description?: string; permissions: Permission[]; }): Promise<RoleDefinition> {
  try {
    const res = await api.put(EP.roleDef(nameOrId), payload);
    return res.data as RoleDefinition;
  } catch {
    return { id: nameOrId, name: nameOrId, ...payload } as RoleDefinition;
  }
}

export async function deleteRoleDef(nameOrId: string): Promise<{ ok: true }> {
  if (nameOrId === "SUPER_ADMIN") throw new Error("SUPER_ADMIN role is protected and cannot be deleted");
  try { await api.delete(EP.roleDef(nameOrId)); return { ok: true }; } catch { return { ok: true }; }
}

export async function getUsers(q?: string, roleFilter?: Role | "ALL"): Promise<UserLite[]> {
  try {
    const res = await api.get(EP.users, { params: { q: q || "", role: roleFilter && roleFilter !== "ALL" ? roleFilter : "" } });
    return res.data as UserLite[];
  } catch {
    const base = mockUsers.filter(u => !q || (u.name + " " + u.email).toLowerCase().includes((q||"").toLowerCase()));
    return roleFilter && roleFilter !== "ALL" ? base.filter(u => u.role === roleFilter) : base;
  }
}

export async function attachRoleDefToUser(userId: string, roleName: string): Promise<UserRoleAttach> {
  try {
    const res = await api.post(EP.userRoleDefs(userId), { role: roleName });
    return res.data as UserRoleAttach;
  } catch {
    return { userId, roles: [roleName] };
  }
}

export async function setPrimaryRole(userId: string, role: Role | string) {
  return adminFetch(`/api/admin/users/${userId}/role`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ role }),
  });
}


export async function detachRoleDefFromUser(userId: string, roleName: string): Promise<UserRoleAttach> {
  try {
    const res = await api.delete(EP.userRoleDefs(userId), { data: { role: roleName } });
    return res.data as UserRoleAttach;
  } catch {
    return { userId, roles: [] };
  }
}

export async function getUserOverrides(userId: string): Promise<{ allow: Permission[]; deny: Permission[]; }> {
  try { const res = await api.get(EP.userOverrides(userId)); return res.data; } catch { return { allow: [], deny: [] }; }
}

export async function setUserOverrides(userId: string, payload: { allow: Permission[]; deny: Permission[]; }) {
  try { const res = await api.put(EP.userOverrides(userId), payload); return res.data; } catch { return payload; }
}

export async function getAudit(): Promise<AuditEvent[]> {
  try { const res = await api.get(EP.audit, { params: { limit: 25 } }); return res.data as AuditEvent[]; } 
  catch {
    const now = new Date().toISOString();
    return [
      { id: "a1", actorEmail: "super@rk.co.ke", action: "EDIT_ROLE_DEFINITIONS add BLOG_CRUD to EDITOR", createdAt: now },
      { id: "a2", actorEmail: "admin@rk.co.ke", action: "ATTACH ROLE ADMIN to jane@rk.co.ke", createdAt: now },
    ];
  }
}
