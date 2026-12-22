'use client';

import { useState } from 'react';
import { Avatar, Icon } from '@/components/ui';
import { signInAs } from '@/lib/actions';
import type { AccessRole } from '@/lib/access';

export interface AccountOption {
  role: AccessRole;
  name: string;
  detail: string;
  initials: string;
  gradient: string;
  /** Phase L: HD portrait; absent/failed → gradient+initials tile. */
  photoUrl?: string;
}

// Account chooser cards. Selecting one runs the demo sign-in server action,
// which sets the role cookie and navigates to /. Avatar tiles are
// photos (Phase L); the gradient+initials tile is the fallback.
export function AccountCards({ accounts }: { accounts: AccountOption[] }) {
  const [busy, setBusy] = useState<AccessRole | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function choose(role: AccessRole) {
    setBusy(role);
    setError(null);
    try {
      await signInAs(role);
    } catch (e) {
      // redirect() throws NEXT_REDIRECT to navigate — that is the success path.
      if (!(e instanceof Error && 'digest' in e && typeof e.digest === 'string' && e.digest.startsWith('NEXT_REDIRECT'))) {
        setError(e instanceof Error ? e.message : 'Sign-in failed. Try again.');
        setBusy(null);
      }
    }
  }

  return (
    <div className="flex flex-col gap-3" role="group" aria-label="Choose an account">
      {accounts.map((a) => (
        <button
          key={a.role}
          type="button"
          disabled={busy !== null}
          onClick={() => void choose(a.role)}
          aria-label={`Sign in as ${a.name}, ${a.detail}`}
          className="glass pressable flex min-h-[76px] w-full items-center gap-4 p-4 text-left"
        >
          <Avatar
            src={a.photoUrl}
            name={a.name}
            initials={a.initials}
            size={56}
            radius={18}
            gradient={a.gradient}
            decorative
          />
          <span className="min-w-0 flex-1">
            <span className="t-headline block truncate">{a.name}</span>
            <span className="t-footnote block truncate">{a.detail}</span>
          </span>
          {busy === a.role ? (
            <span className="t-footnote shrink-0" aria-live="polite">
              Signing in…
            </span>
          ) : (
            <Icon name="chevronRight" size={22} className="shrink-0" />
          )}
        </button>
      ))}
      {error ? (
        <p className="t-body pt-1 text-center" role="alert" style={{ color: 'var(--destructive)' }}>
          {error}
        </p>
      ) : null}
    </div>
  );
}
