// backend/src/lib/html/sanitize.ts — blog HTML sanitising (T-034, R-H4).
// Blog HTML is rendered with dangerouslySetInnerHTML on public pages while the session token lives
// in localStorage, so every HTML string the API stores or returns passes this allow-list.
import sanitizeHtml from "sanitize-html";

/** Link schemes allowed in blog content. */
export const SAFE_LINK_SCHEMES = ["http", "https", "mailto"] as const;

const OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [
    "p", "br", "hr", "strong", "b", "em", "i", "u", "s", "del", "mark", "sub", "sup", "small",
    "h1", "h2", "h3", "h4", "h5", "h6",
    "ul", "ol", "li", "blockquote", "pre", "code",
    "a", "img", "figure", "figcaption",
    "table", "thead", "tbody", "tfoot", "tr", "th", "td", "caption",
    "span", "div",
  ],
  allowedAttributes: {
    a: ["href", "title", "target", "rel"],
    img: ["src", "alt", "title", "width", "height"],
    th: ["colspan", "rowspan", "scope"],
    td: ["colspan", "rowspan"],
    ol: ["start"],
  },
  allowedSchemes: [...SAFE_LINK_SCHEMES],
  allowedSchemesByTag: { img: ["http", "https"] },
  allowedSchemesAppliedToAttributes: ["href", "src"],
  allowProtocolRelative: false,
  disallowedTagsMode: "discard",
  transformTags: {
    // External links never get access to window.opener.
    a: (tagName, attribs) => ({
      tagName,
      attribs: { ...attribs, ...(attribs.target ? { target: "_blank" } : {}), rel: "noopener noreferrer" },
    }),
  },
};

/** Allow-listed blog HTML: no scripts, event handlers, styles, iframes or javascript:/data: URLs. */
export function sanitizeBlogHtml(html: string | null | undefined): string | null {
  if (html === null || html === undefined) return html ?? null;
  return sanitizeHtml(String(html), OPTIONS);
}

/** Escapes text for HTML element content and attribute values. */
export function escapeHtml(text: unknown): string {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** The URL if its scheme is http, https or mailto (or it is a site-relative path), else null. */
export function safeLinkUrl(href: unknown): string | null {
  const s = String(href ?? "").trim();
  if (!s) return null;
  if (s.startsWith("/") && !s.startsWith("//")) return s;
  const m = /^([a-z][a-z0-9+.-]*):/i.exec(s);
  if (!m) return null;
  return (SAFE_LINK_SCHEMES as readonly string[]).includes(m[1].toLowerCase()) ? s : null;
}
