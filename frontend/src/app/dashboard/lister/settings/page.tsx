'use client';

import AccountSettings from '@/components/account/AccountSettings';

export default function ListerSettingsPage() {
  return (
    <AccountSettings deactivateNote="Your published listings are unpublished (the allowances they use are not returned) and you can no longer sign in. Only CribSpot support can reactivate the account." />
  );
}
