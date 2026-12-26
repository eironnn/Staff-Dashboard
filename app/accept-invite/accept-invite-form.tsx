'use client';

import { useState } from 'react';
import { acceptInvite } from '@/lib/actions';

// Accept-invite form. Posts token + chosen password to the acceptInvite
// server action, which exchanges them with the API and sets httpOnly
// token cookies (auto-login), then redirects home. An invalid, expired
// or already-used link surfaces the API's single generic error.
export function AcceptInviteForm({ token }: { token: string }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (password.length < 8) {
      setError('Use at least 8 characters.');
      return;
    }
    if (password !== confirm) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await acceptInvite(token, password);
    } catch (err) {
      // redirect() throws NEXT_REDIRECT to navigate — that is success.
      if (
        !(
          err instanceof Error &&
          'digest' in err &&
          typeof err.digest === 'string' &&
          err.digest.startsWith('NEXT_REDIRECT')
        )
      ) {
        setError(
          err instanceof Error
            ? err.message
            : 'Could not accept the invite. Try again.',
        );
        setBusy(false);
      }
    }
  }

  const inputStyle: React.CSSProperties = {
    background: 'var(--surface)',
    border: '1px solid var(--line)',
    borderRadius: 11,
    color: 'var(--ink)',
  };

  return (
    <form
      onSubmit={(e) => void submit(e)}
      className="flex flex-col gap-4"
      aria-label="Accept invite"
    >
      <div className="flex flex-col gap-1.5">
        <label className="text-[12px] font-[750]" htmlFor="accept-password">
          Choose a password
        </label>
        <input
          id="accept-password"
          type="password"
          autoComplete="new-password"
          required
          minLength={8}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="search-input t-body min-h-[44px] w-full px-3"
          style={inputStyle}
        />
        <p className="t-caption">At least 8 characters.</p>
      </div>
      <div className="flex flex-col gap-1.5">
        <label className="text-[12px] font-[750]" htmlFor="accept-confirm">
          Confirm password
        </label>
        <input
          id="accept-confirm"
          type="password"
          autoComplete="new-password"
          required
          minLength={8}
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          className="search-input t-body min-h-[44px] w-full px-3"
          style={inputStyle}
        />
      </div>
      {error ? (
        <p
          className="t-body text-center"
          role="alert"
          style={{ color: 'var(--destructive)' }}
        >
          {error}
        </p>
      ) : null}
      <button
        type="submit"
        disabled={busy}
        className="btn btn-primary pressable w-full"
        aria-label="Set password and join"
      >
        {busy ? 'Joining…' : 'Set password and join'}
      </button>
    </form>
  );
}
