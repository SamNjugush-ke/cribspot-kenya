// W5 CF-5 / W7i: an inbox panel fills the visible height below its top edge; follows resizes and the on-screen keyboard.
"use client";

import { useLayoutEffect, type RefObject } from "react";

export function useFillHeight(ref: RefObject<HTMLElement>, min = 360) {
  useLayoutEffect(() => {
    const fit = () => {
      const el = ref.current;
      if (!el) return;
      const vh = window.visualViewport?.height ?? window.innerHeight;
      const top = el.getBoundingClientRect().top + window.scrollY;
      const main = el.closest("main");
      const below = main ? parseFloat(getComputedStyle(main).paddingBottom) || 0 : 16;
      el.style.height = `${Math.max(min, Math.floor(vh - top - below))}px`;
    };
    fit();
    window.addEventListener("resize", fit);
    window.visualViewport?.addEventListener("resize", fit);
    return () => {
      window.removeEventListener("resize", fit);
      window.visualViewport?.removeEventListener("resize", fit);
    };
  }, [ref, min]);
}
