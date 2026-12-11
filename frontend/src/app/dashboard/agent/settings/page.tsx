"use client";

// W4-B9 (U-17): the agent's own profile and password (replaces the old /dashboard/profile page).
import Guard from "@/components/auth/Guard";
import AccountSettings from "@/components/account/AccountSettings";

export default function AgentSettingsPage() {
  return (
    <Guard allowed={["AGENT"]}>
      <AccountSettings />
    </Guard>
  );
}
