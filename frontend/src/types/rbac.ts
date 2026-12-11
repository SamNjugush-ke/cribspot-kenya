export type Role =
  | "SUPER_ADMIN"
  | "ADMIN"
  | "LISTER"
  | "RENTER"
  | "AGENT"
  | "EDITOR";

/** Every value of the backend's Prisma enum `Permission` (kept in step by backend/test/permissionCatalogue.test.ts). */
export type Permission =
  | "ACCESS_FULL_ANALYTICS"
  | "VIEW_OWN_PERFORMANCE"
  | "VIEW_ALL_MESSAGES"
  | "REPLY_MESSAGES"
  | "BULK_NOTIFICATIONS"
  | "MANAGE_BLOG_SETTINGS"
  | "BLOG_CRUD"
  | "MODERATE_COMMENTS"
  | "SEND_ANNOUNCEMENTS"
  | "CONFIGURE_PAYMENT_GATEWAYS"
  | "VIEW_TRANSACTIONS_ALL"
  | "MANUAL_REFUND"
  | "VIEW_OWN_INVOICES"
  | "MANAGE_PACKAGES"
  | "ASSIGN_PACKAGES"
  | "ENFORCE_QUOTAS"
  | "VIEW_QUOTA_DASHBOARDS"
  | "VIEW_OWN_QUOTA"
  | "APPROVE_LISTINGS"
  | "FEATURE_LISTINGS"
  | "REMOVE_FLAG_LISTINGS"
  | "CRUD_OWN_LISTINGS"
  | "PUBLISH_OWN_LISTINGS"
  | "MANAGE_LISTER_AGENT_ACCOUNTS"
  | "APPROVE_AGENT_PROFILES"
  | "MODERATE_RENTERS"
  | "MANAGE_SUPER_ADMIN_ACCOUNTS"
  | "CHANGE_PLATFORM_SETTINGS"
  | "EDIT_ROLE_DEFINITIONS"
  | "VIEW_SYSTEM_LOGS"
  | "MAINTENANCE_BACKUPS"
  | "EXPORT_DATA"
  | "IMPERSONATE_USER"
  | "MANAGE_SETTINGS"
  | "VIEW_ANALYTICS"
  | "MANAGE_USERS"
  | "MANAGE_OWN_STAYS"
  | "MANAGE_OWN_STAY_RESERVATIONS"
  | "MODERATE_STAYS"
  | "VIEW_ALL_RESERVATIONS"
  | "RESOLVE_RESERVATION_DISPUTES"
  | "MANAGE_PLATFORM_RULES"
  | "PROCESS_PAYOUTS"
  | "PROCESS_REFUNDS"
  | "MANAGE_PLATFORM_FEES"
  | "VIEW_LEDGER";

export type RoleDefinition = {
  id: string;
  name: string;
  description?: string | null;
  permissions: Permission[];
  createdAt?: string;
  updatedAt?: string;
};

export type UserLite = {
  id: string;
  name: string;
  email: string;
  role: Role;
  status?: "ACTIVE" | "INVITED" | "SUSPENDED";
  createdAt?: string;
};

export type UserRoleAttach = {
  userId: string;
  roles: string[];
  overrides?: {
    allow: Permission[];
    deny: Permission[];
  };
};

export type AuditEvent = {
  id: string;
  actorEmail: string;
  action: string;
  subject?: string;
  createdAt: string;
};
