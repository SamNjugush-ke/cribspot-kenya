// frontend/src/components/dashboard/agentProfile.ts — W7e (A-65): an agent's profile completeness, derived on the
// client from the fields GET /api/agents/me/profile already returns (no new endpoint). Pure; unit-tested.
export type AgentProfile = { name?: string | null; location?: string | null; dailyFee?: number | null; phone?: string | null; whatsapp?: string | null; bio?: string | null; status?: "PENDING" | "APPROVED" | "REJECTED" | string | null };

export const AGENT_FIELDS: { key: keyof AgentProfile; label: string }[] = [
  { key: "name", label: "Display name" },
  { key: "phone", label: "Phone" },
  { key: "location", label: "Where you work" },
  { key: "dailyFee", label: "Daily fee" },
  { key: "whatsapp", label: "WhatsApp" },
  { key: "bio", label: "About you" },
];

const filled = (v: unknown) => (typeof v === "number" ? Number.isFinite(v) && v >= 0 : typeof v === "string" ? v.trim().length > 0 : false);

/** Percentage of the profile fields filled in (0 with no profile), and the labels still missing. */
export function profileCompleteness(p: AgentProfile | null | undefined): { percent: number; missing: string[] } {
  if (!p) return { percent: 0, missing: AGENT_FIELDS.map((f) => f.label) };
  const missing = AGENT_FIELDS.filter((f) => !filled(p[f.key])).map((f) => f.label);
  return { percent: Math.round(((AGENT_FIELDS.length - missing.length) / AGENT_FIELDS.length) * 100), missing };
}

/** The profile status in words, for the overview. */
export function agentStatusWords(p: AgentProfile | null | undefined): { label: string; tone: "green" | "amber" | "red" | "grey"; text: string } {
  if (!p) return { label: "No profile yet", tone: "grey", text: "Add your agent profile so CribSpot can review it." };
  if (p.status === "APPROVED") return { label: "Approved", tone: "green", text: "Your profile is listed on CribSpot." };
  if (p.status === "REJECTED") return { label: "Not approved", tone: "red", text: "Your profile was not approved. Update it, or contact support." };
  return { label: "Waiting for review", tone: "amber", text: "CribSpot reviews new agent profiles before they are listed." };
}
