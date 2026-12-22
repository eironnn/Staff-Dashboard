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

  const inputStyle: React.CSSProperties = {
    background: 'var(--chip-bg)',
    border: '1px solid var(--hairline)',
    borderRadius: 14,
    color: 'var(--ink)',
  };

  return (
    <form
      onSubmit={(e) => void submit(e)}
      className="glass flex flex-col gap-3 p-5"
      aria-label="Sign in"
    >
      <div className="flex flex-col gap-1.5">
        <label className="t-footnote" htmlFor="login-email">
          Email
        </label>
        <input
          id="login-email"
          type="email"
          autoComplete="username"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@carepaws.test"
          className="t-body min-h-[52px] w-full px-3 outline-none"
          style={inputStyle}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <label className="t-footnote" htmlFor="login-password">
          Password
        </label>
        <input
          id="login-password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="t-body min-h-[52px] w-full px-3 outline-none"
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
        className="btn btn-primary pressable min-h-[52px] w-full"
        aria-label="Sign in"
      >
        {busy ? 'Signing in…' : 'Sign in'}
      </button>
    </form>
  );
}
