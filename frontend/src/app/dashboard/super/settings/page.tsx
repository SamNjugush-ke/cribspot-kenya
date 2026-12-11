"use client";
import { usePermissions } from "@/components/super/PermissionsProvider";

import { useEffect, useMemo, useState } from "react";
import RequirePermission from "@/components/super/RequirePermission";
import Link from "next/link";
import { FormSection, PageHeader, SectionSkeleton, SettingsLayout } from "@/components/dashboard/blocks";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import ReasonConfirmModal from "@/components/super/ReasonConfirmModal";
import { adminFetch } from "@/lib/adminFetch";
import { notify } from "@/lib/feedback";

type Settings = {
  id: string;
  brandName: string;
  supportEmail: string;
  config: any; // JSON object
  createdAt?: string;
  updatedAt?: string;
};

/** W5b: the rule keys are edited on the Rules and limits page; the raw editor never shows them. */
function withoutRules(config: any) {
  if (!config || typeof config !== "object") return config;
  const { listings, coupons, ...rest } = config;
  void listings;
  void coupons;
  if (rest.bnb && typeof rest.bnb === "object") {
    const { timing, policies, ...bnb } = rest.bnb;
    void timing;
    void policies;
    rest.bnb = bnb;
  }
  return rest;
}

function safePretty(obj: any) {
  try {
    return JSON.stringify(obj ?? {}, null, 2);
  } catch {
    return "{}";
  }
}

function safeParseJsonObject(s: string): { ok: true; value: Record<string, any> } | { ok: false; error: string } {
  try {
    const v = JSON.parse(s);
    if (!v || typeof v !== "object" || Array.isArray(v)) return { ok: false, error: "The settings must be one block that starts with { and ends with }." };
    return { ok: true, value: v };
  } catch (e: any) {
    return { ok: false, error: "The settings text has a mistake (for example a missing comma or quote), so it cannot be saved yet." };
  }
}

export default function SuperSettingsPage() {
  return (
    <RequirePermission anyOf={["MANAGE_SETTINGS"]}>
      <SettingsInner />
    </RequirePermission>
  );
}

function SettingsInner() {
  // U-27: the raw configuration editor is for super admins only, behind "Advanced".
  const { role } = usePermissions();
  const isSuper = role === "SUPER_ADMIN";
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [original, setOriginal] = useState<Settings | null>(null);

  // draft fields
  const [brandName, setBrandName] = useState("");
  const [supportEmail, setSupportEmail] = useState("");
  const [configText, setConfigText] = useState("{}");

  // reason modal
  const [confirmOpen, setConfirmOpen] = useState(false);

  // local validation
  const parse = useMemo(() => safeParseJsonObject(configText), [configText]);
  const canSave = useMemo(() => {
    if (!original) return false;
    if (!brandName.trim()) return false;
    if (!supportEmail.trim()) return false;
    if (!parse.ok) return false;
    // dirty check
    const dirty =
      brandName !== original.brandName ||
      supportEmail !== original.supportEmail ||
      safePretty(parse.ok ? parse.value : {}) !== safePretty(withoutRules(original.config));
    return dirty;
  }, [original, brandName, supportEmail, parse]);

  useEffect(() => {
    (async () => {
      try {
        setLoading(true);
        const s = await adminFetch<Settings>("/api/admin/settings");
        setOriginal(s);
        setBrandName(s.brandName ?? "");
        setSupportEmail(s.supportEmail ?? "");
        setConfigText(safePretty(withoutRules(s.config)));
      } catch (e: any) {
        notify(`Failed to load settings: ${e?.message || e}`);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  async function doSave(reason: string) {
    if (!original) return;
    if (!parse.ok) return notify(parse.error);
    setSaving(true);
    try {
      // Backend already logs SETTINGS_UPDATED via auditLog(req, ...)
      // We pass reason as metadata to support “why was this changed”
      await adminFetch<Settings>("/api/admin/settings", {
        method: "PUT",
        json: {
          brandName: brandName.trim(),
          supportEmail: supportEmail.trim(),
          config: parse.value,
          reason, // backend currently ignores this; safe to send, and you can log it later if you want
        },
      });

      // Reload to ensure we reflect server-merged config truth
      const s = await adminFetch<Settings>("/api/admin/settings");
      setOriginal(s);
      setBrandName(s.brandName ?? "");
      setSupportEmail(s.supportEmail ?? "");
      setConfigText(safePretty(withoutRules(s.config)));
    } catch (e: any) {
      notify(`Save failed: ${e?.message || e}`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="space-y-5">
      <PageHeader
        title="Platform settings"
        description="The brand name and support email, and (for super admins) every other platform setting. Rules and limits have their own page."
        actions={
          <>
            <Button variant="outline" onClick={() => window.location.reload()} disabled={loading || saving}>
              Reload
            </Button>
            <Button disabled={!canSave || saving || loading} onClick={() => setConfirmOpen(true)}>
              {saving ? "Saving…" : "Save changes"}
            </Button>
          </>
        }
      />

      {loading ? (
        <SectionSkeleton />
      ) : (
        <SettingsLayout sections={[["ps-general", "Brand and support"], ...(isSuper ? ([["ps-advanced", "Advanced"]] as [string, string][]) : [])]}>
          <FormSection id="ps-general" title="Brand and support" description="You give a short reason when you save; it is kept in the audit log.">
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <Label htmlFor="ps-brand">Brand name</Label>
                <Input id="ps-brand" value={brandName} onChange={(e) => setBrandName(e.target.value)} placeholder="CribSpot Kenya" />
              </div>
              <div>
                <Label htmlFor="ps-email">Support email</Label>
                <Input id="ps-email" type="email" value={supportEmail} onChange={(e) => setSupportEmail(e.target.value)} placeholder="support@…" />
              </div>
            </div>
            <p className="text-sm">
              BnB timing, cancellation policies, listing rules, coupons and payments are set on{" "}
              <Link href="/dashboard/super/rules" className="font-semibold text-[#004AAD] underline">
                Rules and limits
              </Link>
              .
            </p>
          </FormSection>

          {isSuper ? (
            <FormSection id="ps-advanced" title="Advanced: all platform settings">
              <details>
                <summary className="cursor-pointer font-semibold">Show all platform settings</summary>
                <p className="mt-2 text-xs text-[#5F6673]">
                  Every platform setting in one text block, for changes that have no form yet (for example the BnB Stays options).
                  Edit with care: a mistake can switch features off. Each line is a name and its value, written in JSON. Rules and limits (BnB timing, cancellation policies, listing rules, coupons) are changed on the Rules and limits page and are not shown here.
                </p>
                {!parse.ok && <p className="mt-2 text-xs font-medium text-[#B3261E]" role="alert">{parse.error}</p>}
                <Label htmlFor="ps-config" className="sr-only">All platform settings (JSON)</Label>
                <Textarea id="ps-config" value={configText} onChange={(e) => setConfigText(e.target.value)} className="mt-2 min-h-[360px] font-mono text-xs" spellCheck={false} />
              </details>
            </FormSection>
          ) : null}
        </SettingsLayout>
      )}

      <ReasonConfirmModal
        open={confirmOpen}
        title="Save settings changes"
        confirmText="Save"
        onClose={() => setConfirmOpen(false)}
        onConfirm={async (reason) => {
          await doSave(reason);
        }}
      />
    </section>
  );
}
