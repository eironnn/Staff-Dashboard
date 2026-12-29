'use client';

import { useState } from 'react';
import { signIn } from '@/lib/actions';
import { displayAuthError } from '@/lib/auth-errors';
import { TurnstileWidget } from './turnstile-widget';

// Cloudflare Turnstile site key (public). Unset = no widget rendered
// (local dev); the API likewise skips verification until its
// TURNSTILE_SECRET_KEY is set. Both keys on = bot check enforced.
const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;

// Credential sign-in (Module 7). Posts to the signIn server action, which
// exchanges email+password for httpOnly token cookies against the API.
export function LoginForm() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileReset, setTurnstileReset] = useState(0);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      // Expected failures come back as { error } values — thrown Server
      // Action errors are redacted in production (React error #441).
      const result = await signIn(
        email.trim(),
        password,
        turnstileToken ?? undefined,
      );
      if (result?.error) {
        setError(result.error);
        setBusy(false);
        // Turnstile tokens are single-use — mint a fresh one for retry.
        setTurnstileToken(null);
        setTurnstileReset((n) => n + 1);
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
        setError(displayAuthError(err, 'Sign-in failed. Try again.'));
        setBusy(false);
        // Turnstile tokens are single-use — mint a fresh one for retry.
        setTurnstileToken(null);
        setTurnstileReset((n) => n + 1);
      }
    }
  }

  return (
    <>
    <form
      onSubmit={(e) => void submit(e)}
      className="login-form"
      aria-label="Sign in"
    >
      <label className="field" htmlFor="login-email">
        Email
        <input
          id="login-email"
          type="email"
          autoComplete="username"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="control"
        />
      </label>
      <label className="field" htmlFor="login-password">
        Password
        <input
          id="login-password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="control"
        />
      </label>
      {TURNSTILE_SITE_KEY ? (
        <TurnstileWidget
          siteKey={TURNSTILE_SITE_KEY}
          resetSignal={turnstileReset}
          onToken={setTurnstileToken}
          onError={() =>
            setError(
              'Bot verification could not load. Check your connection and refresh the page.',
            )
          }
        />
      ) : null}
      <button
        type="submit"
        disabled={busy || (!!TURNSTILE_SITE_KEY && !turnstileToken)}
        className="primary pressable"
        aria-label="Sign in"
      >
        {busy ? 'Signing in…' : 'Open workspace'}
      </button>
    </form>
    {/* HTML order: form, then .login-error (min-height 18 reserved),
        then .login-hint in the page. */}
    <p className="login-error" role="alert" aria-live="polite">
      {error}
    </p>
    </>
  );
}
