// frontend/src/components/dashboard/nav.ts — W7e (A-65): the dashboard menus for every role (labels exactly as the
// approved design) and the pure filter that applies the BnB switch and the console permissions. No React, no
// imports, so it is unit-tested directly (nav.test.ts, `node --experimental-strip-types --test`).
// The permission logic is the W4-B6 console's, unchanged item by item: an item without `perms` is open to the role;
// otherwise the user needs one of them; "SUPER_ADMIN_ONLY" items show only to a SUPER_ADMIN.

export type Role = "SUPER_ADMIN" | "ADMIN" | "LISTER" | "RENTER" | "AGENT" | "EDITOR";

export type NavIcon =
  | "overview" | "trips" | "saved" | "messages" | "bell" | "alerts" | "support" | "settings"
  | "rentals" | "stays" | "money" | "you" | "users" | "lock" | "listing" | "calendar" | "scale"
  | "finance" | "content" | "insights" | "platform" | "broadcast" | "posts" | "media" | "comments" | "inbox";

export type NavItem = {
  label: string;
  href: string;
  icon?: NavIcon;
  /** Shown only while BnB Stays is switched on (§16.9, §17.9). */
  bnb?: boolean;
  /** The user needs one of these permissions (console); "SUPER_ADMIN_ONLY" is for a SUPER_ADMIN only. */
  perms?: string[];
  /** The phone tab label when it differs from the menu label. */
  tab?: string;
};
export type NavGroup = { heading?: string; icon?: NavIcon; bnb?: boolean; items: NavItem[] };

export const MSG = {
  HUB: "/dashboard/messages",
  LEADS: "/dashboard/messages/leads",
  SUPPORT: "/dashboard/messages/support",
  BROADCASTS: "/dashboard/messages/broadcasts",
};

const CUSTOMER: NavGroup[] = [
  {
    items: [
      { label: "Overview", href: "/dashboard/customer", icon: "overview", tab: "Home" },
      { label: "Trips", href: "/dashboard/trips", icon: "trips" },
      { label: "Saved", href: "/dashboard/customer/saved", icon: "saved" },
      { label: "Messages", href: MSG.HUB, icon: "messages" },
      { label: "Notifications", href: "/dashboard/notifications", icon: "bell" },
      { label: "Alerts", href: "/dashboard/customer/alerts", icon: "alerts" },
      { label: "Support", href: MSG.SUPPORT, icon: "support" },
      { label: "Settings", href: "/dashboard/customer/settings", icon: "settings" },
    ],
  },
];

const HOST: NavGroup[] = [
  { items: [{ label: "Overview", href: "/dashboard/lister", icon: "overview", tab: "Home" }] },
  {
    heading: "Rentals",
    icon: "rentals",
    items: [
      { label: "My rentals", href: "/dashboard/lister/listings", icon: "listing", tab: "Listings" },
      { label: "Add a rental", href: "/dashboard/lister/list" },
      { label: "Leads", href: MSG.LEADS },
    ],
  },
  {
    heading: "BnB Stays",
    icon: "stays",
    bnb: true,
    items: [
      { label: "My stays", href: "/dashboard/lister/stays" },
      { label: "Add a stay", href: "/dashboard/lister/stays/new" },
      { label: "Reservations", href: "/dashboard/lister/reservations", icon: "calendar" },
      { label: "Payment details for guests", href: "/dashboard/lister/payment-methods" },
    ],
  },
  {
    heading: "Money",
    icon: "money",
    items: [
      // Pay now earnings exist only with BnB Stays (A-55).
      { label: "Earnings and withdrawals", href: "/dashboard/lister/earnings", bnb: true },
      { label: "Payout methods", href: "/dashboard/lister/payout-methods", bnb: true },
      { label: "Packages and billing", href: "/dashboard/lister/billing" },
    ],
  },
  {
    heading: "You",
    icon: "you",
    items: [
      { label: "My trips", href: "/dashboard/trips", bnb: true },
      { label: "Messages", href: MSG.HUB, icon: "messages" },
      { label: "Support", href: MSG.SUPPORT },
      { label: "Settings", href: "/dashboard/lister/settings" },
    ],
  },
];

const BNB_ADMIN = ["MODERATE_STAYS", "VIEW_ALL_RESERVATIONS", "RESOLVE_RESERVATION_DISPUTES"];

/** One console for SUPER_ADMIN and ADMIN; every item keeps the permission its API requires (W4-B6). */
const CONSOLE: NavGroup[] = [
  { items: [{ label: "Overview", href: "/dashboard/super", icon: "overview", perms: ["VIEW_ANALYTICS"] }] },
  {
    heading: "People",
    icon: "users",
    items: [
      { label: "Users", href: "/dashboard/super/users", icon: "users", perms: ["MANAGE_USERS"] },
      { label: "Access control", href: "/dashboard/super/access", icon: "lock", perms: ["SUPER_ADMIN_ONLY"] },
    ],
  },
  {
    heading: "Listings and bookings",
    icon: "listing",
    items: [
      { label: "Rental listings", href: "/dashboard/super/listings", icon: "listing", perms: ["APPROVE_LISTINGS"] },
      { label: "BnB overview and queues", href: "/dashboard/super/bnb", icon: "stays", bnb: true, perms: BNB_ADMIN },
      { label: "BnB stays and hosts", href: "/dashboard/super/bnb/stays", bnb: true, perms: ["MODERATE_STAYS"] },
      { label: "Reservations", href: "/dashboard/super/bnb/reservations", icon: "calendar", bnb: true, perms: ["VIEW_ALL_RESERVATIONS"] },
      { label: "Disputes", href: "/dashboard/super/bnb/disputes", icon: "scale", bnb: true, perms: ["RESOLVE_RESERVATION_DISPUTES"] },
    ],
  },
  {
    heading: "Money",
    icon: "finance",
    items: [
      { label: "Finance overview", href: "/dashboard/super/finance", icon: "finance", perms: ["VIEW_LEDGER"] },
      { label: "Collections", href: "/dashboard/super/finance/collections", perms: ["VIEW_LEDGER"] },
      { label: "Withdrawals", href: "/dashboard/super/finance/withdrawals", perms: ["PROCESS_PAYOUTS"] },
      { label: "Refund queue", href: "/dashboard/super/finance/refunds", perms: ["PROCESS_REFUNDS"] },
      { label: "Suspense", href: "/dashboard/super/finance/suspense", perms: ["VIEW_LEDGER", "PROCESS_REFUNDS"] },
      { label: "Ledger", href: "/dashboard/super/finance/ledger", perms: ["VIEW_LEDGER"] },
      { label: "Daily reconciliation", href: "/dashboard/super/finance/reconciliation", perms: ["VIEW_LEDGER"] },
      { label: "Fees", href: "/dashboard/super/finance/fees", perms: ["MANAGE_PLATFORM_FEES"] },
      { label: "Package payments", href: "/dashboard/super/payments", perms: ["VIEW_TRANSACTIONS_ALL"] },
      { label: "Packages", href: "/dashboard/super/plans", perms: ["MANAGE_PACKAGES"] },
      { label: "Coupons", href: "/dashboard/super/coupons", perms: ["MANAGE_PACKAGES"] },
      { label: "Packages held", href: "/dashboard/super/subscriptions", perms: ["VIEW_QUOTA_DASHBOARDS"] },
    ],
  },
  {
    heading: "Content",
    icon: "content",
    items: [
      { label: "Blog posts", href: "/dashboard/admin/blogs", icon: "posts" },
      { label: "Add a post", href: "/dashboard/admin/blog-editor" },
      { label: "Categories", href: "/dashboard/admin/categories" },
      { label: "Tags", href: "/dashboard/admin/tags" },
    ],
  },
  {
    heading: "Insights",
    icon: "insights",
    items: [
      { label: "Reports and exports", href: "/dashboard/super/reports", icon: "insights", perms: ["EXPORT_DATA"] },
      { label: "Analytics", href: "/dashboard/super/analytics", perms: ["VIEW_ANALYTICS"] },
      { label: "Visitor funnel", href: "/dashboard/super/analytics/funnel", perms: ["VIEW_ANALYTICS"] },
    ],
  },
  {
    heading: "Platform",
    icon: "platform",
    items: [
      { label: "Rules and limits", href: "/dashboard/super/rules", icon: "platform", perms: ["MANAGE_PLATFORM_RULES"] },
      { label: "Platform settings", href: "/dashboard/super/settings", perms: ["MANAGE_SETTINGS"] },
      { label: "System health", href: "/dashboard/super/system-health", perms: ["VIEW_SYSTEM_LOGS"] },
      { label: "Audit log", href: "/dashboard/super/audit", perms: ["VIEW_SYSTEM_LOGS"] },
    ],
  },
  {
    heading: "Communication",
    icon: "messages",
    items: [
      { label: "Messages", href: MSG.HUB, icon: "messages" },
      { label: "Broadcasts", href: MSG.BROADCASTS, icon: "broadcast", perms: ["SEND_ANNOUNCEMENTS"] },
      { label: "Support tickets", href: MSG.SUPPORT, icon: "support" },
    ],
  },
  { items: [{ label: "My settings", href: "/dashboard/admin/settings", icon: "settings" }] },
];

const EDITOR: NavGroup[] = [
  { items: [{ label: "Overview", href: "/dashboard/editor", icon: "overview", tab: "Home" }] },
  {
    heading: "Posts",
    icon: "posts",
    items: [
      { label: "All posts", href: "/dashboard/editor/blogs", icon: "posts", tab: "Posts" },
      { label: "Add a post", href: "/dashboard/editor/blog-editor" },
      { label: "Categories", href: "/dashboard/editor/categories" },
      { label: "Tags", href: "/dashboard/editor/tags" },
    ],
  },
  {
    heading: "Media",
    icon: "media",
    items: [
      { label: "Library", href: "/dashboard/editor/media", icon: "media", tab: "Media" },
      { label: "Upload media", href: "/dashboard/editor/media/new" },
    ],
  },
  {
    items: [
      { label: "Comments", href: "/dashboard/editor/comments", icon: "comments" },
      { label: "Messages", href: MSG.HUB, icon: "messages" },
      { label: "Support", href: MSG.SUPPORT, icon: "support" },
      { label: "Settings", href: "/dashboard/editor/settings", icon: "settings" },
    ],
  },
];

const AGENT: NavGroup[] = [
  {
    items: [
      { label: "Overview", href: "/dashboard/agent", icon: "overview", tab: "Home" },
      { label: "Inbox", href: MSG.HUB, icon: "inbox" },
      { label: "Support", href: MSG.SUPPORT, icon: "support" },
      { label: "Settings", href: "/dashboard/agent/settings", icon: "settings" },
    ],
  },
];

export const NAV: Record<Role, NavGroup[]> = { SUPER_ADMIN: CONSOLE, ADMIN: CONSOLE, LISTER: HOST, RENTER: CUSTOMER, EDITOR: EDITOR, AGENT: AGENT };

/** Phone tab bar: the role's four tabs (by href), the console's are Overview plus its first three allowed items. */
const TABS: Record<Exclude<Role, "SUPER_ADMIN" | "ADMIN">, string[]> = {
  RENTER: ["/dashboard/customer", "/dashboard/trips", "/dashboard/customer/saved", MSG.HUB],
  LISTER: ["/dashboard/lister", "/dashboard/lister/reservations", "/dashboard/lister/listings", MSG.HUB],
  EDITOR: ["/dashboard/editor", "/dashboard/editor/blogs", "/dashboard/editor/media", "/dashboard/editor/comments"],
  AGENT: ["/dashboard/agent", MSG.HUB, MSG.SUPPORT, "/dashboard/agent/settings"],
};

export type Access = { role: Role; bnbOn: boolean; perms: { all: boolean; list: string[] } | null };

export function allowed(item: { perms?: string[] }, a: Access): boolean {
  if (!item.perms) return true;
  const p = a.perms;
  if (p === null) return false; // permissions not loaded yet: fail closed
  if (p.all) return !item.perms.includes("SUPER_ADMIN_ONLY") || a.role === "SUPER_ADMIN";
  return item.perms.some((x) => p.list.includes(x));
}

/** The role's menu with the BnB switch and permissions applied; a group shows only with at least one item. */
export function visibleNav(a: Access): NavGroup[] {
  return (NAV[a.role] ?? [])
    .filter((g) => !g.bnb || a.bnbOn)
    .map((g) => ({ ...g, items: g.items.filter((i) => (!i.bnb || a.bnbOn) && allowed(i, a)) }))
    .filter((g) => g.items.length > 0);
}

export const flatNav = (groups: NavGroup[]): NavItem[] => groups.flatMap((g) => g.items);

/** The four phone tabs for the role (from what the user can see). */
export function phoneTabs(a: Access): NavItem[] {
  const items = flatNav(visibleNav(a));
  if (a.role === "SUPER_ADMIN" || a.role === "ADMIN") {
    const overview = items.find((i) => i.href === "/dashboard/super");
    const rest = items.filter((i) => i.href !== "/dashboard/super").slice(0, overview ? 3 : 4);
    return overview ? [overview, ...rest] : rest;
  }
  return TABS[a.role].map((h) => items.find((i) => i.href === h)).filter((i): i is NavItem => !!i);
}

/** The menu item a path belongs to: the exact match, else the longest href that prefixes the path. */
export function activeHref(items: NavItem[], pathname: string): string | null {
  const exact = items.find((i) => i.href === pathname);
  if (exact) return exact.href;
  const pre = items.filter((i) => pathname.startsWith(i.href + "/")).sort((x, y) => y.href.length - x.href.length)[0];
  return pre ? pre.href : null;
}
