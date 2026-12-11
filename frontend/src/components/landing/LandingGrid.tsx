// frontend/src/components/landing/LandingGrid.tsx — W7d (A-64): the owner's grid rule (7 Dec 2026). At ≥ 1280 px a
// card section uses `max` columns (5 for cards, 9 for unit types); with fewer items than a row the cards stretch to
// fill it (repeat(n, 1fr)), so rows end flush with no empty slots. Narrower: 4 / 3 / 2 columns; phones: a snap
// scroller (one row), two columns for `phone="two"` (county tiles) or one column for `phone="stack"` (text steps). CSS: globals.css "Landing pages".
import type { CSSProperties, ReactNode } from "react";

export function LandingGrid({ count, max = 5, phone = "scroll", label, as = "ul", children }: { count: number; max?: number; phone?: "scroll" | "two" | "stack"; label?: string; as?: "ul" | "ol" | "div"; children: ReactNode }) {
  const c = (n: number) => Math.max(1, Math.min(count, n));
  const style = { "--c2": c(2), "--c3": c(3), "--c4": c(4), "--c5": c(max) } as CSSProperties;
  const Tag = as;
  return (
    <Tag className="lp-grid" data-phone={phone} style={style} aria-label={label}>
      {children}
    </Tag>
  );
}
