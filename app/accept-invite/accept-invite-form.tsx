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

  return (
    <form
      onSubmit={(e) => void submit(e)}
      className="login-form"
      aria-label="Accept invite"
    >
      <label className="field" htmlFor="accept-password">
        Choose a password
        <input
          id="accept-password"
          type="password"
          autoComplete="new-password"
          required
          minLength={8}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="control"
        />
        <span className="t-caption">At least 8 characters.</span>
      </label>
      <label className="field" htmlFor="accept-confirm">
        Confirm password
        <input
          id="accept-confirm"
          type="password"
          autoComplete="new-password"
          required
          minLength={8}
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          className="control"
        />
      </label>
      {error ? (
        <p className="login-error" role="alert">
          {error}
        </p>
      ) : null}
      <button
        type="submit"
        disabled={busy}
        className="primary pressable"
        aria-label="Set password and join"
      >
        {busy ? 'Joining…' : 'Set password and join'}
      </button>
    </form>
  );
}
