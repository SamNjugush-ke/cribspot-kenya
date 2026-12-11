// frontend/src/lib/super/api.ts
import { absolutizeUploads } from "@/lib/apiOrigin";
import { api as typedApi } from "@/lib/api/client";
import { API_BASE } from "@/lib/api";
import { getToken, getJwtPayload } from "./auth";

export type Permission = string;

/**
 * Safely joins a base URL and a path without double slashes.
 */
function joinUrl(base: string, path: string) {
  const b = (base || "").replace(/\/+$/, "");
  const p = (path || "").startsWith("/") ? path : `/${path}`;
  return `${b}${p}`;
}

/**
 * Normalizes accidental `/api/api` duplication.
 * This happens when API_BASE already ends with `/api` and callers pass paths starting with `/api/...`.
 */
function normalizeApiUrl(base: string, path: string) {
  let url = joinUrl(base, path);

  // Replace /api/api and keep trailing slash or query string intact
  url = url.replace(/\/api\/api(\/|\?)/g, "/api$1");
  // Also handle an exact ending /api/api (no trailing slash)
  url = url.replace(/\/api\/api$/g, "/api");

  return url;
}

/**
 * Super-admin UI fetch helper.
 * API_BASE already includes `/api` (standardized in @/lib/api)
 */
export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken();

  const headers = new Headers(init.headers || {});
  // Keep any existing content-type if caller set it (but default to JSON)
  if (!headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  if (token) headers.set("Authorization", `Bearer ${token}`);

  const url = normalizeApiUrl(API_BASE, path);

  const res = await fetch(url, {
    ...init,
    headers,
    cache: "no-store",
  });

  const json = absolutizeUploads(await res.json().catch(() => null)); // T-022b

  if (!res.ok) {
    throw new Error((json as any)?.message || "Request failed");
  }

  return json as T;
}

export async function fetchMyEffectivePermissions(): Promise<Permission[]> {
  const token = getToken();
  if (!token) return [];

  const payload = getJwtPayload(token);
  const userId = payload?.id || payload?.sub;
  const role = payload?.role;

  // SUPER_ADMIN bypass (server-side) — in UI we treat as “all access”
  if (role === "SUPER_ADMIN") return ["*"];

  if (!userId) return [];

  // The caller's own permissions (R-L17): GET /api/auth/me/permissions works for every signed-in
  // user, so non-admins no longer trigger a 403 on the admin-only endpoint.
  try {
    const { data } = await typedApi.GET("/api/auth/me/permissions");
    if (!data) return [];
    return data.all ? ["*"] : (data.permissions as Permission[]);
  } catch {
    return [];
  }
}