"use client";

// W4-B9 (U-17, U-29): the editor's own profile and password; every control here does what it says.
import Guard from "@/components/auth/Guard";
import AccountSettings from "@/components/account/AccountSettings";

export default function EditorSettingsPage() {
  return (
    <Guard allowed={["EDITOR"]}>
      <AccountSettings />
    </Guard>
  );
}
