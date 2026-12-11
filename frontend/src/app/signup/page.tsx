'use client';

import { useMemo, useState } from 'react';
import api from '@/lib/api';
import { api as typedApi } from '@/lib/api/client';
import { useRouter } from 'next/navigation';
import { Eye, EyeOff } from 'lucide-react';
import { KENYAN_PHONE_HINT, normaliseKenyanMsisdn } from '@/lib/phone';

type Role = 'LISTER' | 'RENTER' | 'AGENT';

export default function SignupPage() {
  const router = useRouter();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [role, setRole] = useState<Role>('LISTER');

  // ✅ phone for all roles
  const [localPhone, setLocalPhone] = useState(''); // any Kenyan mobile form (W6c standard)

  // Agent extra fields
  const [location, setLocation] = useState('');
  const [dailyFee, setDailyFee] = useState('');
  const [whatsapp, setWhatsapp] = useState<'yes' | 'no'>('no');

  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // success UI state
  const [registered, setRegistered] = useState(false);
  const [mailSent, setMailSent] = useState<boolean | null>(null); // null until registered
  const [info, setInfo] = useState<string | null>(null);

  // password UX
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const normalizedFullPhone = useMemo(() => normaliseKenyanMsisdn(localPhone), [localPhone]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();

    // tight client-side validation (fast feedback)
    if (!name.trim()) {
      setError('Please enter your full name.');
      return;
    }
    if (!email.trim()) {
      setError('Please enter your email.');
      return;
    }
    if (!password) {
      setError('Please enter a password.');
      return;
    }
    if (password.length < 10) {
      setError('Password must be at least 10 characters.');
      return;
    }
    if (password !== confirm) {
      setError('Passwords do not match');
      return;
    }
    if (!normalizedFullPhone) {
      setError(KENYAN_PHONE_HINT);
      return;
    }

    setLoading(true);
    setError(null);
    setInfo(null);

    try {
      const payload: any = {
        name: name.trim(),
        email: email.trim(),
        password,
        role,
        phone: normalizedFullPhone, // ✅ digits-only E.164
      };

      if (role === 'AGENT') {
        payload.agentProfile = {
          location: location.trim(),
          dailyFee: dailyFee ? Number(dailyFee) : null,
          phone: normalizedFullPhone,
          whatsapp: whatsapp === 'yes',
        };
      }

      // Typed contract (T-039a): POST /api/auth/signup
      const { data, error } = await typedApi.POST('/api/auth/signup', { body: payload });

      if (!data) {
        setError((error as { message?: string } | undefined)?.message || 'Failed to create account');
        return;
      }

      // ✅ Only mark as registered after backend confirms success
      const sent = Boolean(data.mailSent);
      setRegistered(true);
      setMailSent(sent);

      if (sent) {
        setInfo(
          'Registration successful. Please check your email (including spam) to confirm your email address.'
        );
      } else {
        setInfo(
          'Registration successful, but the confirmation email was not sent. Please click “Resend email” below.'
        );
      }
    } catch (e: any) {
      setError(e?.response?.data?.message || e?.message || 'Failed');
    } finally {
      setLoading(false);
    }
  };

  const resend = async () => {
    setLoading(true);
    setError(null);
    setInfo(null);

    try {
      const r = await api.post('/api/auth/resend-verification', { email: email.trim() });

      if (!r.ok) {
        setMailSent(false);
        setError((r.data as any)?.message || r.error || 'Failed to resend email');
        // keep the "registered" page visible; just show error below
        return;
      }

      setMailSent(true);
      setInfo(
        (r.data as any)?.message ||
          'Verification email sent. Please check your inbox (and spam) and click the confirmation link.'
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="py-10 max-w-md mx-auto">
      <h1 className="text-2xl font-bold mb-4">Create account</h1>

      {registered ? (
        <div className="bg-white border rounded-xl p-4 space-y-3">
          <div
            className={`rounded-lg border px-3 py-2 text-sm ${
              mailSent
                ? 'border-green-200 bg-green-50 text-green-800'
                : 'border-amber-200 bg-amber-50 text-amber-900'
            }`}
          >
            {info ||
              (mailSent
                ? 'Registration successful. Please check your email (including spam) to confirm your email address.'
                : 'Registration successful, but the confirmation email was not sent. Please click “Resend email” below.')}
          </div>

          {mailSent ? (
            <p className="text-sm text-gray-700">
              Once you click the confirmation link sent to your email, you’ll be redirected back to sign in.
            </p>
          ) : (
            <p className="text-sm text-gray-700">
              No stress — your account is created. Click <span className="font-medium">Resend email</span> below to
              send the confirmation link.
            </p>
          )}

          <div className="flex gap-2">
            <button
              type="button"
              className="flex-1 rounded-lg px-3 py-2 bg-brand-blue text-white hover:bg-brand-red disabled:opacity-60"
              onClick={() => router.push('/login')}
              disabled={loading}
            >
              Go to login
            </button>

            <button
              type="button"
              className="flex-1 rounded-lg px-3 py-2 border border-brand-blue text-brand-blue hover:border-brand-red hover:text-brand-red disabled:opacity-60"
              onClick={resend}
              disabled={loading || !email.trim()}
              title={!email.trim() ? 'Enter your email first' : undefined}
            >
              {loading ? 'Sending…' : 'Resend email'}
            </button>
          </div>

          {error && <p className="text-sm text-red-600">{error}</p>}
        </div>
      ) : (
        <form onSubmit={submit} className="bg-white border rounded-xl p-4 space-y-3">
          <div className="space-y-1">
          <label htmlFor="su-name" className="text-sm font-medium">Full name *</label>
          <input
            id="su-name"
            autoComplete="name"
            className="w-full border rounded-lg px-3 py-2"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
          </div>

          <div className="space-y-1">
          <label htmlFor="su-email" className="text-sm font-medium">Email address *</label>
          <input
            id="su-email"
            autoComplete="email"
            className="w-full border rounded-lg px-3 py-2"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          </div>

          {/* ✅ Phone for all roles */}
          <div className="space-y-1">
            <label htmlFor="su-phone" className="text-sm font-medium">Phone number *</label>
            <div className="flex gap-2">
              <input
                id="su-phone"
                autoComplete="tel"
                aria-describedby="su-phone-help"
                className="flex-1 border rounded-lg px-3 py-2"
                placeholder="0712 345 678"
                value={localPhone}
                onChange={(e) => setLocalPhone(e.target.value)}
                inputMode="tel"
                required
              />
            </div>
            <p id="su-phone-help" className="text-xs text-gray-500">For example 0712 345 678, 0110 000 000 or +254 712 345 678.</p>
          </div>

          {/* ✅ Password with eye toggle */}
          <label htmlFor="su-password" className="block text-sm font-medium">Password * <span className="font-normal text-gray-500">(at least 10 characters)</span></label>
          <div className="relative">
            <input
              id="su-password"
              autoComplete="new-password"
              minLength={10}
              className="w-full border rounded-lg px-3 py-2 pr-10"
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
            <button
              type="button"
              onClick={() => setShowPassword((p) => !p)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 hover:text-brand-blue transition-colors p-1"
              aria-label={showPassword ? 'Hide password' : 'Show password'}
            >
              {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </div>

          {/* ✅ Confirm password with eye toggle */}
          <label htmlFor="su-confirm" className="block text-sm font-medium">Confirm password *</label>
          <div className="relative">
            <input
              id="su-confirm"
              autoComplete="new-password"
              className="w-full border rounded-lg px-3 py-2 pr-10"
              type={showConfirm ? 'text' : 'password'}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              required
            />
            <button
              type="button"
              onClick={() => setShowConfirm((p) => !p)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 hover:text-brand-blue transition-colors p-1"
              aria-label={showConfirm ? 'Hide the confirmed password' : 'Show the confirmed password'}
            >
              {showConfirm ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </div>

          <label htmlFor="su-role" className="block text-sm font-medium">I want to *</label>
          <select
            id="su-role"
            className="w-full border rounded-lg px-3 py-2"
            value={role}
            onChange={(e) => setRole(e.target.value as Role)}
          >
            <option value="LISTER">Lister / host (advertise a rental or a stay)</option>
            <option value="RENTER">Customer (find a rental or book a stay)</option>
          </select>

          {role === 'AGENT' && (
            <div className="space-y-2 pt-2 border-t">
              <input
                className="w-full border rounded-lg px-3 py-2"
                placeholder="Location"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                required
              />
              <input
                className="w-full border rounded-lg px-3 py-2"
                placeholder="Daily fee (KES)"
                value={dailyFee}
                onChange={(e) => setDailyFee(e.target.value)}
                inputMode="numeric"
              />
              <select
                className="w-full border rounded-lg px-3 py-2"
                value={whatsapp}
                onChange={(e) => setWhatsapp(e.target.value as any)}
              >
                <option value="no">WhatsApp? No</option>
                <option value="yes">WhatsApp? Yes</option>
              </select>
            </div>
          )}

          {error && <p className="text-sm text-red-700" role="alert">{error}</p>}

          <button
            type="submit"
            className="w-full rounded-lg px-3 py-2 bg-brand-blue text-white hover:bg-brand-blue/90 disabled:opacity-60"
            disabled={loading}
          >
            {loading ? 'Creating…' : 'Create account'}
          </button>
        </form>
      )}
    </section>
  );
}