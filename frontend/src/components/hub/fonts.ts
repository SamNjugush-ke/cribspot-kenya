// frontend/src/components/hub/fonts.ts — W7c (A-63): the hub's typefaces, self-hosted by next/font at build time.
// Bricolage Grotesque (display: the h1, the panel titles, headings in the hub menu) and Figtree (all other hub text).
// Hub only for now; the rest of the site moves to them in W8 (§18).
import { Bricolage_Grotesque, Figtree } from "next/font/google";

export const hubDisplay = Bricolage_Grotesque({ subsets: ["latin"], axes: ["opsz"], display: "swap", variable: "--font-hub-display" });
export const hubText = Figtree({ subsets: ["latin"], display: "swap", variable: "--font-hub-text" });
