// frontend/src/lib/routes.ts — the app's main destinations in one place (W4, §18), so navigation never
// points at a page that does not exist. Roles are the backend's; the UI calls RENTER a "Customer" (A-50).

export type AppRole = "SUPER_ADMIN" | "ADMIN" | "EDITOR" | "AGENT" | "LISTER" | "RENTER";

export const ROUTES = {
  home: "/",
  /** Service landing pages (A-52) and their search results. */
  rentals: "/rentals",
  rentalsSearch: "/rentals/search",
  /** BnB Stays landing; null until its page exists (it is linked only when set). */
  stays: "/stays" as string | null,
  staysSearch: "/stays/search",
  sale: "/sale",
  /** The customer's BnB trips; null until its page exists. */
  trips: "/dashboard/trips" as string | null,
  listYourSpace: "/list-property",
  help: "/contact",
  login: "/login",
  signup: "/signup",
  messages: "/dashboard/messages",
  notifications: "/dashboard/notifications",
};

/** Where each role's workspace starts. */
export function workspaceFor(role?: string | null): string {
  switch (String(role || "").toUpperCase()) {
    case "SUPER_ADMIN":
      return "/dashboard/super";
    case "ADMIN":
      return "/dashboard/super";
    case "EDITOR":
      return "/dashboard/editor";
    case "AGENT":
      return "/dashboard/agent";
    case "LISTER":
      return "/dashboard/lister";
    case "RENTER":
      return "/dashboard/customer";
    default:
      return "/dashboard";
  }
}

/** Saved listings of a customer (other roles have none). */
export const savedFor = (role?: string | null) => (String(role || "").toUpperCase() === "RENTER" ? "/dashboard/customer/saved" : null);

/** Human role names (never show internal codes to users). */
export function roleName(role?: string | null): string {
  switch (String(role || "").toUpperCase()) {
    case "SUPER_ADMIN":
      return "Super admin";
    case "ADMIN":
      return "Admin";
    case "EDITOR":
      return "Editor";
    case "AGENT":
      return "Agent";
    case "LISTER":
      return "Lister / host";
    case "RENTER":
      return "Customer";
    default:
      return "Account";
  }
}

/** Sign-in link that returns to `next` afterwards. */
export const loginTo = (next: string) => `${ROUTES.login}?next=${encodeURIComponent(next)}`;

/** Profile and password settings of the signed-in user's workspace. */
export function settingsFor(role?: string | null): string {
  switch (String(role || "").toUpperCase()) {
    case "LISTER":
      return "/dashboard/lister/settings";
    case "RENTER":
      return "/dashboard/customer/settings";
    case "ADMIN":
    case "SUPER_ADMIN":
      return "/dashboard/admin/settings";
    case "EDITOR":
      return "/dashboard/editor/settings";
    case "AGENT":
      return "/dashboard/agent/settings";
    default:
      return "/login";
  }
}
