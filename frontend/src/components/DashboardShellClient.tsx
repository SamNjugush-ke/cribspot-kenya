"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import Sidebar, { DashTabs } from "@/components/Sidebar";
import { hubDisplay, hubText } from "@/components/hub/fonts";
import type { Role } from "@/types/user";
import { SocketProvider } from "@/contexts/SocketProvider";
import DashboardHeader from "@/components/dashboard/DashboardHeader";
import { PermissionsProvider } from "@/components/super/PermissionsProvider";

function safeJsonParse<T>(s: string): T | null {
  try {
    return JSON.parse(s) as T;
  } catch {
    return null;
  }
}

function decodeJwtPayload(token: string): Record<string, any> | null {
  try {
    const parts = token.split(".");
    if (parts.length < 2) return null;
    const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const json = atob(padded);
    return safeJsonParse<Record<string, any>>(json);
  } catch {
    return null;
  }
}

function normalizeRole(role: any): Role | null {
  const r = String(role || "").toUpperCase();
  const allowed: Role[] = ["SUPER_ADMIN", "ADMIN", "LISTER", "RENTER", "AGENT", "EDITOR"];
  return (allowed as string[]).includes(r) ? (r as Role) : null;
}

export default function DashboardShellClient({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();

  const [role, setRole] = useState<Role | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const token = typeof window !== "undefined" ? localStorage.getItem("rk_token") : null;

    if (!token) {
      setRole(null);
      setReady(true);
      const next = encodeURIComponent(pathname || "/dashboard");
      router.replace(`/login?next=${next}`);
      return;
    }

    const payload = decodeJwtPayload(token);
    const r = normalizeRole(payload?.role);

    if (!r) {
      setRole(null);
      setReady(true);
      const next = encodeURIComponent(pathname || "/dashboard");
      router.replace(`/login?next=${next}`);
      return;
    }

    setRole(r);
    setReady(true);
  }, [router, pathname]);

  if (!ready) {
    return (
      <div className="min-h-screen bg-[#F6F8FB]">
        <div className="h-14 border-b bg-white" />
        <div className="mx-auto max-w-7xl p-4 md:p-6">
          <div className="h-6 w-48 rounded bg-white/70" />
          <div className="mt-6 h-64 rounded-xl2 bg-white/70" />
        </div>
      </div>
    );
  }

  if (!role) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F6F8FB] text-sm text-[#4A5160]">
        Redirecting…
      </div>
    );
  }

  return (
    <PermissionsProvider>
      <SocketProvider>
        {/* W7e (A-65): the approved dashboard shell — sidebar ≥ 1024 px, top bar, bottom tabs below 1024 px. */}
        <div className={`dash-root min-h-screen lg:flex ${hubDisplay.variable} ${hubText.variable}`}>
          <Sidebar role={role} />
          <div className="flex min-w-0 flex-1 flex-col">
            <DashboardHeader role={role} />
            <main id="main" tabIndex={-1} className="dash-main mx-auto w-full max-w-[1240px] flex-1 px-4 py-5 outline-none lg:px-7 lg:py-7">
              {children}
            </main>
          </div>
          <DashTabs role={role} />
        </div>
      </SocketProvider>
    </PermissionsProvider>
  );
}