// frontend/src/lib/api/client.ts — the typed API client (T-012, E-1).
// Types come from the backend's OpenAPI document via `npm run api:types`
// (src/lib/api/schema.gen.ts); TypeScript fails wherever the UI disagrees with
// the contract. New and changed endpoints are called through this client only (SC-8).
import createClient, { type Middleware } from "openapi-fetch";
import type { components, paths } from "./schema.gen";
import { API_ORIGIN } from "../apiOrigin";

/**
 * API origin without the "/api" suffix (the OpenAPI paths already start with /api):
 * the configured origin, or "" in local single-origin mode (src/lib/apiOrigin.ts).
 */
export { API_ORIGIN };

/** Adds `Authorization: Bearer <rk_token>` in the browser when the user is signed in (SC-9 key name). */
const authMiddleware: Middleware = {
  onRequest({ request }) {
    if (typeof window !== "undefined" && !request.headers.has("Authorization")) {
      const token = window.localStorage.getItem("rk_token");
      if (token) request.headers.set("Authorization", `Bearer ${token}`);
    }
    return request;
  },
};

export const api = createClient<paths>({ baseUrl: API_ORIGIN });
api.use(authMiddleware);

export type AuthUser = components["schemas"]["AuthUser"];
export type ApiHealth = components["schemas"]["ApiHealthResponse"];

/** The signed-in user's profile (GET /api/auth/me), or null when signed out or refused. */
export async function getCurrentUser(): Promise<AuthUser | null> {
  const { data } = await api.GET("/api/auth/me");
  return data?.user ?? null;
}

/** API liveness (GET /api/health); returns false when the API is unreachable. */
export async function isApiHealthy(): Promise<boolean> {
  try {
    const { data } = await api.GET("/api/health");
    return data?.ok === true;
  } catch {
    return false;
  }
}

export type ListerLeads = components["schemas"]["ListerLeads"];
export type ContactChannel = "phone" | "email";

/** Masked lister contact (T-033, §16.8): reveals one detail of a PUBLISHED listing. */
export async function revealListerContact(
  propertyId: string,
  channel: ContactChannel
): Promise<{ ok: true; value: string } | { ok: false; code: string; message: string }> {
  try {
    const { data, error } = await api.POST("/api/properties/{id}/contact-reveal", {
      params: { path: { id: propertyId } },
      body: { channel },
    });
    if (data) return { ok: true, value: data.value };
    return { ok: false, code: error?.error?.code ?? "UNKNOWN", message: error?.error?.message ?? "Please try again." };
  } catch {
    return { ok: false, code: "NETWORK", message: "Please check your connection and try again." };
  }
}

/** CF-3 (A-54): the host's phone on a BnB stay page (recorded as a lead; rate-limited). */
export async function revealStayHostPhone(stayId: string): Promise<{ ok: true; value: string } | { ok: false; code: string; message: string }> {
  try {
    const { data, error } = await api.POST("/api/stays/{id}/contact-reveal", { params: { path: { id: stayId } }, body: { channel: "phone" } });
    if (data) return { ok: true, value: data.value };
    return { ok: false, code: error?.error?.code ?? "UNKNOWN", message: error?.error?.message ?? "Please try again." };
  } catch {
    return { ok: false, code: "NETWORK", message: "Please check your connection and try again." };
  }
}

/** The signed-in lister's lead counts (contact reveals on their listings), or null. */
export async function getMyLeads(): Promise<ListerLeads | null> {
  try {
    const { data } = await api.GET("/api/properties/mine/contact-reveals");
    return data ?? null;
  } catch {
    return null;
  }
}

export type MyAllowances = components["schemas"]["MyAllowances"];

/** The signed-in lister's allowances per package (T-035, §16.6), or null. */
export async function getMyAllowances(): Promise<MyAllowances | null> {
  try {
    const { data } = await api.GET("/api/me/allowances");
    return data ?? null;
  } catch {
    return null;
  }
}
