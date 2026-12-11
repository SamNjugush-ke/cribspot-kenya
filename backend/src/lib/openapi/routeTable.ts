// backend/src/lib/openapi/routeTable.ts — the mounted route table of createApp() (T-039e).
// Walks Express 4's router stack. Mount paths are static strings in this codebase; their regexps
// are turned back into paths. Path parameters become OpenAPI style (`:id` → `{id}`).
import type { Express } from "express";

type Layer = {
  route?: { path: string | string[]; methods: Record<string, boolean> };
  name?: string;
  handle?: { stack?: Layer[] };
  regexp?: RegExp & { fast_slash?: boolean };
};

export type RouteEntry = { method: string; path: string };

function mountPath(layer: Layer): string {
  const re = layer.regexp;
  if (!re || re.fast_slash) return "";
  const src = re.source
    .replace(/^\^/, "")
    .replace(/\\\/\?\(\?=\\\/\|\$\)$/i, "")
    .replace(/\(\?=\\\/\|\$\)$/i, "")
    .replace(/\\\//g, "/")
    .replace(/\\\./g, ".")
    .replace(/\\-/g, "-");
  if (/[()[\]*+?|^$\\]/.test(src)) throw new Error(`routeTable: cannot read mount path from ${re.source}`);
  return src;
}

function walk(stack: Layer[], prefix: string, out: RouteEntry[]) {
  for (const layer of stack) {
    if (layer.route) {
      const paths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
      for (const p of paths) {
        for (const [m, on] of Object.entries(layer.route.methods)) {
          if (!on || m === "_all") continue;
          out.push({ method: m.toLowerCase(), path: toOpenApi(prefix + (p === "/" && prefix ? "" : p)) });
        }
      }
    } else if (layer.name === "router" && layer.handle?.stack) {
      walk(layer.handle.stack, prefix + mountPath(layer), out);
    }
  }
}

export function toOpenApi(path: string): string {
  return (path.replace(/\/+$/, "") || "/").replace(/:([A-Za-z0-9_]+)/g, "{$1}");
}

/** Every route registration, duplicates included (T-055: a second registration is unreachable). */
export function routeRegistrations(app: Express): RouteEntry[] {
  const out: RouteEntry[] = [];
  const router = (app as unknown as { _router?: { stack: Layer[] } })._router;
  if (router) walk(router.stack, "", out);
  return out;
}

/** Every (method, path) the app answers through its routers, de-duplicated and sorted. */
export function routeTable(app: Express): RouteEntry[] {
  const out = routeRegistrations(app);
  const seen = new Set<string>();
  return out
    .filter((r) => {
      const k = `${r.method} ${r.path}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .sort((a, b) => (a.path === b.path ? a.method.localeCompare(b.method) : a.path.localeCompare(b.path)));
}
