"use client";
// frontend/src/components/dashboard/DashboardHeader.tsx — the dashboard top bar (W7e, A-65; approved design
// docs/design/dashboards/): page search with a Ctrl K command palette over the menu items the user can see (in
// the console it also jumps to a booking code, resolved by GET /api/admin/reservations?code=), the notifications
// bell with the unread dot, and the user menu (My settings, Switch to public site, Sign out). Below 1024 px it also
// shows the logo (the sidebar is hidden there). Impersonation keeps its banner and "Revert" (W2a).
import Link from "next/link";
import Image from "next/image";
import { useEffect, useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Bell, ChevronDown, ExternalLink, LogOut, Search, Settings, Shield, Undo2, UserRound } from "lucide-react";
import type { Role } from "@/components/dashboard/nav";
import { apiGet } from "@/lib/api";
import { roleName, settingsFor } from "@/lib/routes";
import { useSessionUser } from "@/lib/session";
import { NotificationsAPI } from "@/components/messages/api";
import { useDashNav } from "@/components/Sidebar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

const AUTH_EVENT = "rk:auth";
const USER_KEY = "rk_user";
const IMPERSONATION_KEYS = ["rk_token_impersonator", "rk_impersonated_user", "rk_impersonator_user", "rk_impersonator_token", "rk_impersonating"];

function notifyAuthChanged() {
  window.dispatchEvent(new Event(AUTH_EVENT));
}
function clearAllAuth() {
  for (const k of ["rk_token", USER_KEY, ...IMPERSONATION_KEYS, "rk_last_activity", "rk_last_me_check"]) localStorage.removeItem(k);
}
function safeJson<T>(raw: string | null): T | null {
  try {
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
const CODE = /^CS-[A-Z0-9]{6}$/i;

export default function DashboardHeader({ role }: { role: Role }) {
  const router = useRouter();
  const pathname = usePathname();
  const user = useSessionUser();
  const { groups, perms } = useDashNav(role);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [codeMsg, setCodeMsg] = useState<string | null>(null);
  const [unread, setUnread] = useState(0);
  const [impersonating, setImpersonating] = useState<{ email?: string; role?: string; original?: string } | null>(null);

  // Ctrl K / ⌘K opens the palette.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // The unread dot: the existing count, read on load and every minute.
  useEffect(() => {
    let live = true;
    const read = () => NotificationsAPI.unreadCount().then((n) => live && setUnread(Number(n) || 0)).catch(() => undefined);
    read();
    const t = setInterval(read, 60_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);

  useEffect(() => {
    if (!localStorage.getItem("rk_token_impersonator")) return setImpersonating(null);
    const who = safeJson<{ email?: string; role?: string }>(localStorage.getItem("rk_impersonated_user"));
    const orig = safeJson<{ email?: string }>(localStorage.getItem("rk_impersonator_user"));
    setImpersonating({ email: who?.email, role: who?.role, original: orig?.email });
  }, [pathname]);

  const canJumpToCode = (role === "SUPER_ADMIN" || role === "ADMIN") && !!perms && (perms.all || perms.list.includes("VIEW_ALL_RESERVATIONS"));
  const looksLikeCode = canJumpToCode && CODE.test(query.trim());

  const go = (href: string) => {
    setOpen(false);
    setQuery("");
    router.push(href);
  };
  const jumpToCode = async () => {
    setCodeMsg(null);
    const code = query.trim().toUpperCase();
    const r = await apiGet<{ items?: { id: string }[] }>("/admin/reservations", { params: { code } });
    const id = r.ok ? r.data?.items?.[0]?.id : undefined;
    if (id) go(`/dashboard/super/bnb/reservations/${id}`);
    else setCodeMsg(`No booking with the code ${code}.`);
  };

  const signOut = () => {
    clearAllAuth();
    notifyAuthChanged();
    router.replace("/login");
  };
  const revert = () => {
    const original = localStorage.getItem("rk_token_impersonator");
    if (!original) return;
    localStorage.setItem("rk_token", original);
    for (const k of IMPERSONATION_KEYS) localStorage.removeItem(k);
    localStorage.removeItem(USER_KEY);
    notifyAuthChanged();
    window.location.href = "/dashboard/super";
  };

  const name = user?.name?.trim() || user?.email || "Account";
  const palette = useMemo(() => groups.map((g, i) => ({ heading: g.heading ?? (i === 0 ? "Go to" : "More"), items: g.items })), [groups]);

  return (
    <>
      {impersonating ? (
        <div className="flex flex-col gap-3 border-b border-red-200 bg-red-50 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-start gap-2 text-sm text-red-800">
            <Shield className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span className="min-w-0 truncate">
              <strong>Impersonating</strong> {impersonating.email || name}
              {impersonating.role ? ` (${roleName(impersonating.role)})` : ""}
              {impersonating.original ? ` · Original: ${impersonating.original}` : ""}
            </span>
          </div>
          <Button size="sm" className="self-start bg-red-700 text-white hover:bg-red-800 sm:self-auto" onClick={revert}>
            <Undo2 className="h-4 w-4" aria-hidden /> Revert
          </Button>
        </div>
      ) : null}
      <header className="sticky top-0 z-30 flex h-[62px] items-center gap-3 border-b border-[#E8EBF0] bg-white px-4 lg:px-7">
        <Link href="/" className="dash-focus flex shrink-0 items-center rounded-md lg:hidden" aria-label="CribSpot Kenya home">
          <Image src="/logo.svg" alt="" width={96} height={32} className="h-8 w-auto" />
        </Link>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="dash-focus hidden max-w-[480px] flex-1 items-center gap-2.5 rounded-[10px] bg-[#F4F6F9] px-3 py-[9px] text-left text-sm text-[#4A5160] md:flex"
        >
          <Search className="h-4 w-4" aria-hidden />
          <span className="flex-1">{role === "SUPER_ADMIN" || role === "ADMIN" ? "Go to a page or a booking code" : "Go to a page"}</span>
          <kbd className="rounded-md border border-[#D7DCE3] px-1.5 text-xs font-sans">Ctrl K</kbd>
        </button>
        <span className="flex-1" />
        <Button type="button" variant="outline" size="icon" className="h-10 w-10 rounded-[10px] md:hidden" onClick={() => setOpen(true)} aria-label="Search the menu">
          <Search className="h-[18px] w-[18px]" aria-hidden />
        </Button>
        <Link
          href="/dashboard/notifications"
          className="dash-focus relative grid h-10 w-10 place-items-center rounded-[10px] border border-[#E2E5EA] bg-white"
          aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
        >
          <Bell className="h-[18px] w-[18px]" aria-hidden />
          {unread ? <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-[#D62828]" aria-hidden /> : null}
        </Link>
        <DropdownMenu>
          <DropdownMenuTrigger className="dash-focus flex items-center gap-2 rounded-full border border-[#E2E5EA] py-1 pl-1 pr-2 text-sm" aria-label={`${name}, account menu`}>
            <span className="grid h-8 w-8 place-items-center rounded-full bg-[#EAF3FE] text-[#004AAD]" aria-hidden>
              <UserRound className="h-4 w-4" />
            </span>
            <span className="hidden max-w-[9rem] truncate sm:inline">{name}</span>
            <ChevronDown className="h-4 w-4 text-[#5F6673]" aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuLabel className="font-normal">
              <div className="truncate text-sm font-semibold">{name}</div>
              <div className="text-xs text-[#5F6673]">{roleName(role)}</div>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => router.push(settingsFor(role))}>
              <Settings className="mr-2 h-4 w-4" aria-hidden /> My settings
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => router.push("/")}>
              <ExternalLink className="mr-2 h-4 w-4" aria-hidden /> Switch to public site
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={signOut}>
              <LogOut className="mr-2 h-4 w-4" aria-hidden /> Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>

      <Dialog
        open={open}
        onOpenChange={(v) => {
          setOpen(v);
          if (!v) setCodeMsg(null);
        }}
      >
        <DialogContent className="overflow-hidden p-0">
          <DialogTitle className="sr-only">Go to a page</DialogTitle>
          <Command>
            <CommandInput value={query} onValueChange={setQuery} placeholder={canJumpToCode ? "Type a page name or a booking code (CS-…)" : "Type a page name"} />
            <CommandList>
              <CommandEmpty>{codeMsg ?? "No page with that name."}</CommandEmpty>
              {looksLikeCode ? (
                <CommandGroup heading="Booking">
                  <CommandItem value={`booking ${query}`} onSelect={jumpToCode}>
                    Open booking {query.trim().toUpperCase()}
                  </CommandItem>
                </CommandGroup>
              ) : null}
              {palette.map((g) => (
                <CommandGroup key={g.heading} heading={g.heading}>
                  {g.items.map((it) => (
                    <CommandItem key={it.href + it.label} value={`${g.heading} ${it.label}`} onSelect={() => go(it.href)}>
                      {it.label}
                    </CommandItem>
                  ))}
                </CommandGroup>
              ))}
            </CommandList>
          </Command>
          {codeMsg ? (
            <p role="status" className="border-t px-4 py-2 text-sm text-[#B3261E]">
              {codeMsg}
            </p>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
