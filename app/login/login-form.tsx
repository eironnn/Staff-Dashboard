'use client';

import { useState } from 'react';
import { signIn } from '@/lib/actions';

// Credential sign-in (Module 7). Posts to the signIn server action, which
// exchanges email+password for httpOnly token cookies against the API.
export function LoginForm() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await signIn(email.trim(), password);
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
            : 'Sign-in failed. Try again.',
        );
        setBusy(false);
      }
    }
  }

  return (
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
          placeholder="you@carepaws.test"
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
      {error ? (
        <p className="login-error" role="alert">
          {error}
        </p>
      ) : null}
      <button
        type="submit"
        disabled={busy}
        className="primary pressable"
        aria-label="Sign in"
      >
        {busy ? 'Signing in…' : 'Sign in'}
      </button>
    </form>
  );
}
