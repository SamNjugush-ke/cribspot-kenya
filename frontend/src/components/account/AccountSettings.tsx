'use client';

// Account settings for listers and customers (T-042, T-043): every control here does what it says.
// Profile → PATCH /api/users/:id; password → POST /api/users/me/password;
// deactivation (D-39) → POST /api/users/me/deactivate.
import { PageHeader } from '@/components/dashboard/blocks';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, CardTitle, CardContent, CardDescription } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { apiPatch, apiPost } from '@/lib/api';
import { getCurrentUser } from '@/lib/api/client';
import { phoneFieldError } from '@/lib/phone';

type Status = { kind: 'ok' | 'error'; text: string } | null;
const settingsCard = 'scroll-mt-24 rounded-[18px] border-[#E8EBF0] shadow-none';

function StatusLine({ status }: { status: Status }) {
  if (!status) return null;
  return (
    <p role={status.kind === 'error' ? 'alert' : 'status'} className={`text-sm ${status.kind === 'error' ? 'text-red-700' : 'text-green-800'}`}>
      {status.text}
    </p>
  );
}

/** U-17 / W6c: the shared phone standard (lib/phone.ts), checked before saving. */
function phoneError(raw: string): string | null {
  return raw.trim() ? phoneFieldError(raw) : null;
}

const messageOf = (res: { data?: unknown; error?: string }, fallback: string) =>
  (res.data as { message?: string } | null)?.message || res.error || fallback;

export default function AccountSettings({ deactivateNote }: { deactivateNote?: string }) {
  const router = useRouter();
  const [userId, setUserId] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [profileStatus, setProfileStatus] = useState<Status>(null);
  const [savingProfile, setSavingProfile] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordStatus, setPasswordStatus] = useState<Status>(null);
  const [savingPassword, setSavingPassword] = useState(false);

  const [deactivateOpen, setDeactivateOpen] = useState(false);
  const [deactivatePassword, setDeactivatePassword] = useState('');
  const [deactivateStatus, setDeactivateStatus] = useState<Status>(null);
  const [deactivating, setDeactivating] = useState(false);

  useEffect(() => {
    getCurrentUser().then((u) => {
      if (!u) return;
      setUserId(u.id);
      setEmail(u.email);
      setName(u.name ?? '');
      setPhone(u.phone ?? '');
    });
  }, []);

  const [phoneErr, setPhoneErr] = useState<string | null>(null);
  const [nameErr, setNameErr] = useState<string | null>(null);

  async function saveProfile() {
    if (!userId) return;
    setProfileStatus(null);
    const nErr = name.trim() ? null : 'Enter your name.';
    const pErr = phoneError(phone);
    setNameErr(nErr);
    setPhoneErr(pErr);
    if (nErr || pErr) return;
    setSavingProfile(true);
    const res = await apiPatch(`/users/${userId}`, { name: name.trim(), ...(phone.trim() ? { phone: phone.trim() } : {}) });
    setSavingProfile(false);
    if (res.ok) return setProfileStatus({ kind: 'ok', text: 'Profile saved.' });
    const msg = messageOf(res, 'Your profile could not be saved.');
    if (/phone/i.test(msg)) setPhoneErr(msg);
    else setProfileStatus({ kind: 'error', text: msg });
  }

  async function changePassword() {
    setPasswordStatus(null);
    if (newPassword.length < 10) return setPasswordStatus({ kind: 'error', text: 'The new password needs at least 10 characters.' });
    if (newPassword !== confirmPassword) return setPasswordStatus({ kind: 'error', text: 'The new passwords do not match.' });
    setSavingPassword(true);
    const res = await apiPost<{ token?: string }>('/users/me/password', { currentPassword, newPassword });
    setSavingPassword(false);
    if (!res.ok) return setPasswordStatus({ kind: 'error', text: messageOf(res, 'Your password could not be changed.') });
    // Other sessions end (T-031); this one continues with the fresh token.
    const token = (res.data as { token?: string } | null)?.token;
    if (token) {
      try {
        localStorage.setItem('rk_token', token);
      } catch {
        /* storage unavailable: the next request will ask to sign in again */
      }
    }
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setPasswordStatus({ kind: 'ok', text: 'Password changed. You have been signed out on your other devices.' });
  }

  async function deactivate() {
    setDeactivating(true);
    setDeactivateStatus(null);
    const res = await apiPost('/users/me/deactivate', { password: deactivatePassword });
    setDeactivating(false);
    if (!res.ok) return setDeactivateStatus({ kind: 'error', text: messageOf(res, 'Your account could not be deactivated.') });
    try {
      localStorage.removeItem('rk_token');
      localStorage.removeItem('rk_user');
    } catch {
      /* nothing to clear */
    }
    router.replace('/');
  }

  return (
    <section>
      {/* W7e/W7f (A-65): the Settings archetype — section navigation on the left, cards on the right. */}
      <PageHeader title="Settings" description="Your profile, password and account." />
      <div className="grid gap-6 lg:grid-cols-[200px_minmax(0,1fr)]">
        <nav aria-label="Settings sections" className="lg:sticky lg:top-20 lg:self-start">
          <ul className="flex flex-wrap gap-1 lg:flex-col">
            {[['profile', 'Profile'], ['password', 'Password'], ...(deactivateNote ? [['deactivate', 'Deactivate account']] : [])].map(([id, label]) => (
              <li key={id}>
                <a href={`#${id}`} className="dash-focus block rounded-[10px] px-3 py-2 text-sm font-semibold text-[#1E1E1E] hover:bg-white">
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="flex min-w-0 max-w-3xl flex-col gap-5">

      <Card id="profile" className={settingsCard}>
        <CardHeader>
          <CardTitle>Profile</CardTitle>
          <CardDescription>{email ? `Signed in as ${email}` : 'Your name and phone number.'}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="settings-name">Full name *</Label>
            <Input id="settings-name" required value={name} onChange={(e) => { setName(e.target.value); setNameErr(null); }} autoComplete="name" aria-invalid={!!nameErr} aria-describedby={nameErr ? 'settings-name-err' : undefined} />
            {nameErr ? <p id="settings-name-err" className="text-sm text-red-700">{nameErr}</p> : null}
          </div>
          <div className="space-y-1">
            <Label htmlFor="settings-phone">Phone number</Label>
            <Input id="settings-phone" type="tel" value={phone} onChange={(e) => { setPhone(e.target.value); setPhoneErr(null); }} onBlur={() => setPhoneErr(phoneError(phone))} placeholder="0712 345 678" autoComplete="tel" aria-invalid={!!phoneErr} aria-describedby="settings-phone-help" />
            <p id="settings-phone-help" className={`text-sm ${phoneErr ? 'text-red-700' : 'text-muted-foreground'}`}>{phoneErr || 'Hosts and guests use it to reach you about bookings.'}</p>
          </div>
          <StatusLine status={profileStatus} />
          <Button onClick={saveProfile} disabled={!userId || savingProfile} className="bg-brand-blue text-white">
            {savingProfile ? 'Saving…' : 'Save profile'}
          </Button>
        </CardContent>
      </Card>

      <Card id="password" className={settingsCard}>
        <CardHeader>
          <CardTitle>Password</CardTitle>
          <CardDescription>Changing it signs you out on your other devices.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="settings-current">Current password</Label>
            <Input id="settings-current" type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} autoComplete="current-password" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="settings-new">New password (at least 10 characters)</Label>
            <Input id="settings-new" type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} autoComplete="new-password" minLength={10} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="settings-confirm">Confirm new password</Label>
            <Input id="settings-confirm" type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} autoComplete="new-password" />
          </div>
          <StatusLine status={passwordStatus} />
          <Button onClick={changePassword} disabled={savingPassword || !currentPassword || !newPassword} className="bg-brand-blue text-white">
            {savingPassword ? 'Changing…' : 'Change password'}
          </Button>
        </CardContent>
      </Card>

      {deactivateNote && (
      <Card id="deactivate" className={settingsCard}>
        <CardHeader>
          <CardTitle>Deactivate account</CardTitle>
          <CardDescription>
            {deactivateNote}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="destructive" onClick={() => setDeactivateOpen(true)}>
            Deactivate account
          </Button>
        </CardContent>
      </Card>
      )}

      <Dialog open={deactivateOpen} onOpenChange={(v) => !deactivating && setDeactivateOpen(v)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Deactivate your account?</DialogTitle>
            <DialogDescription>
              {deactivateNote} You will be signed out everywhere.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="deactivate-password">Enter your password to confirm</Label>
            <Input id="deactivate-password" type="password" value={deactivatePassword} onChange={(e) => setDeactivatePassword(e.target.value)} autoComplete="current-password" />
          </div>
          <StatusLine status={deactivateStatus} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDeactivateOpen(false)} disabled={deactivating}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={deactivate} disabled={deactivating || !deactivatePassword}>
              {deactivating ? 'Deactivating…' : 'Deactivate account'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
        </div>
      </div>
    </section>
  );
}
