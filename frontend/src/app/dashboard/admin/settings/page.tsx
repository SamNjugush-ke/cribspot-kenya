"use client";

// T-054 (R-L13): the admin's own profile and password. Platform settings live in the Super Admin area.
import Guard from "@/components/auth/Guard";
import AccountSettings from "@/components/account/AccountSettings";

export default function AdminSettingsPage() {
  return (
    <Guard allowed={["ADMIN", "SUPER_ADMIN"]}>
      <AccountSettings />
    </Guard>
  );
}
