'use client';

import { useEffect, useState } from 'react';
import { acceptInvite, acceptInviteWithSession } from '@/lib/actions';
import { displayAuthError } from '@/lib/auth-errors';

// Accept-invite form. Posts token + chosen password to the acceptInvite
// server action, which exchanges them with the API and sets httpOnly
// token cookies (auto-login), then redirects home. An invalid, expired
// or already-used link surfaces the API's single generic error.
export function AcceptInviteForm({
  token,
  inviteType,
}: {
  token: string;
  inviteType?: 'invite' | 'recovery';
}) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Supabase action_link redirects land with the session in the URL
  // fragment. Capture it once, then scrub it from the address bar /
  // history so the tokens do not linger there.
  const [fragmentSession, setFragmentSession] = useState<{
    accessToken: string;
    refreshToken: string;
  } | null>(null);
  useEffect(() => {
    if (!window.location.hash) return;
    const params = new URLSearchParams(window.location.hash.slice(1));
    const accessToken = params.get('access_token');
    const refreshToken = params.get('refresh_token');
    if (accessToken && refreshToken) {
      setFragmentSession({ accessToken, refreshToken });
      window.history.replaceState(
        null,
        '',
        window.location.pathname + window.location.search,
      );
    }
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (password.length < 12) {
      setError('Use at least 12 characters with uppercase, lowercase, a digit and a symbol.');
      return;
    }
    if (password !== confirm) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      // Expected failures come back as { error } values — thrown Server
      // Action errors are redacted in production (React error #441).
      const result = fragmentSession
        ? await acceptInviteWithSession(
            fragmentSession.accessToken,
            fragmentSession.refreshToken,
            password,
          )
        : await acceptInvite(token, password, inviteType);
      if (result?.error) {
        setError(result.error);
        setBusy(false);
      }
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
          displayAuthError(err, 'Could not accept the invite. Try again.'),
        );
        setBusy(false);
      }
    }
  }

  return (
    <>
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
          minLength={12}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="control"
        />
        <span style={{ fontSize: 10 }}>At least 12 characters, with uppercase, lowercase, a digit and a symbol.</span>
      </label>
      <label className="field" htmlFor="accept-confirm">
        Confirm password
        <input
          id="accept-confirm"
          type="password"
          autoComplete="new-password"
          required
          minLength={12}
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          className="control"
        />
      </label>
      <button
        type="submit"
        disabled={busy}
        className="primary pressable"
        aria-label="Set password and join"
      >
        {busy ? 'Joining…' : 'Set password and join'}
      </button>
    </form>
    <p className="login-error" role="alert" aria-live="polite">
      {error}
    </p>
    </>
  );
}
