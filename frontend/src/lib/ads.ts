// T-056 (D-29 → A-43, R-M14): AdSense only on content pages — never on sign-in, account,
// dashboard, listing-creation or payment pages. An allow-list, so new routes get no ads by default.
const CONTENT_PREFIXES = ["/rentals", "/blog", "/about", "/terms"];

export function adsAllowed(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const p = pathname.split("?")[0].replace(/\/+$/, "") || "/";
  // W5 CF-2 (A-52): the hub at "/" is navigation, not content, and must fit the screen: no ads there.
  if (p === "/") return false;
  return CONTENT_PREFIXES.some((prefix) => p === prefix || p.startsWith(`${prefix}/`));
}
