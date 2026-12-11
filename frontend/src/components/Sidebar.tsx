"use client";
// frontend/src/components/Sidebar.tsx — the dashboard navigation (W7e, A-65; approved design
// docs/design/dashboards/). Menus per role come from components/dashboard/nav.ts (labels, BnB switch, console
// permissions — unchanged logic). ≥ 1024 px: a 248 px sidebar (navy for the console, white for every other role)
// with group headings, the active item marked aria-current="page", and the signed-in user at the bottom.
// < 1024 px: a bottom tab bar (four role tabs plus More, which opens the full menu in a Sheet).
import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useState, type ComponentType } from "react";
import {
  BarChart3,
  BedDouble,
  Bell,
  BellRing,
  Bookmark,
  Building2,
  CalendarDays,
  FileText,
  HeadsetIcon,
  Home,
  ImageIcon,
  InboxIcon,
  Landmark,
  LayoutDashboard,
  Lock,
  MessageSquare,
  MonitorCog,
  MoreHorizontal,
  PenSquare,
  Scale,
  Settings,
  Tv,
  User,
  Users,
  Wallet,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { roleName } from "@/lib/routes";
import { apiGet } from "@/lib/api";
import { useBnbEnabled } from "@/lib/hostStays";
import { useSessionUser } from "@/lib/session";
import { useSocket } from "@/contexts/SocketProvider";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { MSG, activeHref, flatNav, phoneTabs, visibleNav, type NavGroup, type NavIcon, type NavItem, type Role } from "@/components/dashboard/nav";

const ICONS: Record<NavIcon, ComponentType<{ className?: string }>> = {
  overview: LayoutDashboard, trips: CalendarDays, saved: Bookmark, messages: MessageSquare, bell: Bell, alerts: BellRing,
  support: HeadsetIcon, settings: Settings, rentals: Home, stays: BedDouble, money: Wallet, you: User, users: Users, lock: Lock,
  listing: Building2, calendar: CalendarDays, scale: Scale, finance: Landmark, content: FileText, insights: BarChart3,
  platform: MonitorCog, broadcast: Tv, posts: PenSquare, media: ImageIcon, comments: MessageSquare, inbox: InboxIcon,
};

/** The signed-in staff member's effective permissions (GET /auth/me/permissions, from the database). */
function useMyPermissions(role: Role) {
  const [p, setP] = useState<{ all: boolean; list: string[] } | null>(null);
  useEffect(() => {
    if (role !== "ADMIN" && role !== "SUPER_ADMIN") return;
    apiGet<{ all: boolean; permissions: string[] }>("/auth/me/permissions").then((r) =>
      setP(r.ok && r.data ? { all: !!r.data.all || role === "SUPER_ADMIN", list: r.data.permissions ?? [] } : { all: false, list: [] })
    );
  }, [role]);
  return p;
}

/** The role's visible menu, its phone tabs and the active item (shared by the sidebar, the tabs and the palette). */
export function useDashNav(role: Role) {
  const pathname = usePathname() || "";
  const bnbOn = useBnbEnabled() === true;
  const perms = useMyPermissions(role);
  return useMemo(() => {
    const access = { role, bnbOn, perms };
    const groups = visibleNav(access);
    const items = flatNav(groups);
    return { groups, items, tabs: phoneTabs(access), active: activeHref(items, pathname), perms };
  }, [role, bnbOn, perms, pathname]);
}

const isConsole = (role: Role) => role === "SUPER_ADMIN" || role === "ADMIN";

function initials(name?: string | null, email?: string | null) {
  const parts = (name || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length) return ((parts[0][0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase();
  return (email?.[0] || "U").toUpperCase();
}

function NavList({ groups, active, dark, unread, onNavigate }: { groups: NavGroup[]; active: string | null; dark: boolean; unread: number; onNavigate?: () => void }) {
  return (
    <div className="flex flex-col gap-px">
      {groups.map((g, gi) => (
        <div key={g.heading ?? `g${gi}`} className="flex flex-col gap-px">
          {g.heading ? <span className={cn("px-3 pb-1 pt-3 text-xs font-bold", dark ? "text-[#9FB3CF]" : "text-[#5F6673]")}>{g.heading}</span> : null}
          {g.items.map((it) => {
            const on = active === it.href;
            const Icon = it.icon ? ICONS[it.icon] : null;
            const showUnread = it.href === MSG.HUB && unread > 0;
            return (
              <Link
                key={it.href + it.label}
                href={it.href}
                onClick={onNavigate}
                aria-current={on ? "page" : undefined}
                className={cn(
                  "dash-focus flex items-center gap-2.5 rounded-[10px] px-3 py-2 text-sm",
                  dark
                    ? on
                      ? "bg-white/[.14] font-bold text-white"
                      : "font-medium text-white hover:bg-white/[.08]"
                    : on
                      ? "bg-[#EAF3FE] font-bold text-[#004AAD]"
                      : "font-medium text-[#1E1E1E] hover:bg-[#F4F6F9]"
                )}
              >
                {Icon ? <Icon className="h-4 w-4 shrink-0" aria-hidden /> : <span className="w-4 shrink-0" aria-hidden />}
                <span className="min-w-0 flex-1 truncate">{it.label}</span>
                {showUnread ? (
                  <span className="rounded-full bg-[#EAF3FE] px-2 py-px text-xs font-bold text-[#004AAD]" data-testid="unread-badge">
                    {unread}
                    <span className="sr-only"> unread</span>
                  </span>
                ) : null}
              </Link>
            );
          })}
        </div>
      ))}
    </div>
  );
}

/** Desktop sidebar (≥ 1024 px). */
export default function Sidebar({ role }: { role: Role }) {
  const { groups, active } = useDashNav(role);
  const { unread } = useSocket();
  const user = useSessionUser();
  const dark = isConsole(role);
  return (
    <aside className={cn("sticky top-0 hidden h-screen w-[248px] shrink-0 flex-col px-3 py-[18px] lg:flex", dark ? "bg-[#00214F] text-white" : "border-r border-[#E8EBF0] bg-white")}>
      <Link href="/" className="dash-focus mb-2 flex items-center rounded-md px-2 pb-3 pt-1" aria-label="CribSpot Kenya home">
        <Image src="/logo.svg" alt="" width={108} height={36} className={cn("h-9 w-auto", dark && "brightness-0 invert")} />
      </Link>
      <nav aria-label="Dashboard" className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
        <NavList groups={groups} active={active} dark={dark} unread={unread} />
      </nav>
      <div className={cn("mt-3 flex items-center gap-2.5 border-t px-2 pt-3", dark ? "border-white/15" : "border-[#E8EBF0]")}>
        <span className="grid h-[34px] w-[34px] flex-none place-items-center rounded-full bg-[#EAF3FE] text-xs font-extrabold text-[#004AAD]" aria-hidden>
          {initials(user?.name, user?.email)}
        </span>
        <span className="flex min-w-0 flex-col">
          <strong className={cn("truncate text-[13px]", dark ? "text-white" : "text-[#1E1E1E]")}>{user?.name || user?.email || "Signed in"}</strong>
          <span className={cn("text-xs", dark ? "text-[#9FB3CF]" : "text-[#5F6673]")}>{roleName(role)}</span>
        </span>
      </div>
    </aside>
  );
}

/** Phone and tablet (< 1024 px): four role tabs plus More (the full menu in a Sheet). */
export function DashTabs({ role }: { role: Role }) {
  const { groups, tabs, active } = useDashNav(role);
  const { unread } = useSocket();
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  useEffect(() => setOpen(false), [pathname]);
  const tabActive = (t: NavItem) => active === t.href;
  const moreActive = !!active && !tabs.some(tabActive);
  return (
    <nav aria-label="Dashboard" className="dash-tabs fixed inset-x-0 bottom-0 z-40 flex border-t border-[#E8EBF0] bg-white px-1 pt-2 lg:hidden">
      {tabs.map((t) => {
        const Icon = t.icon ? ICONS[t.icon] : LayoutDashboard;
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={tabActive(t) ? "page" : undefined}
            className={cn("dash-focus relative flex min-w-0 flex-1 flex-col items-center gap-[3px] rounded-lg py-1 text-[11px] font-semibold", tabActive(t) ? "text-[#004AAD]" : "text-[#4A5160]")}
          >
            <Icon className="h-5 w-5" aria-hidden />
            <span className="max-w-full truncate px-1">{t.tab ?? t.label}</span>
            {t.href === MSG.HUB && unread > 0 ? <span className="absolute right-[calc(50%-18px)] top-0 h-2 w-2 rounded-full bg-[#D62828]" aria-label={`${unread} unread`} /> : null}
          </Link>
        );
      })}
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild>
          <button type="button" className={cn("dash-focus flex min-w-0 flex-1 flex-col items-center gap-[3px] rounded-lg py-1 text-[11px] font-semibold", moreActive ? "text-[#004AAD]" : "text-[#4A5160]")} aria-label="More: the full menu">
            <MoreHorizontal className="h-5 w-5" aria-hidden />
            More
          </button>
        </SheetTrigger>
        <SheetContent side="right" className="dash-font flex w-[86%] max-w-xs flex-col overflow-y-auto p-4">
          <SheetTitle className="dash-display px-2 text-xl text-[#00214F]">Menu</SheetTitle>
          <nav aria-label="Full menu" className="mt-2">
            <NavList groups={groups} active={active} dark={false} unread={unread} onNavigate={() => setOpen(false)} />
          </nav>
        </SheetContent>
      </Sheet>
    </nav>
  );
}
