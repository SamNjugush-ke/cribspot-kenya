'use client';

import Guard from '@/components/auth/Guard';
import AccountSettings from '@/components/account/AccountSettings';

export default function RenterSettingsPage() {
  return (
    <Guard allowed={['RENTER']}>
      <AccountSettings deactivateNote="You can no longer sign in and your saved listings and messages are kept but unavailable. Only CribSpot support can reactivate the account." />
    </Guard>
  );
}
