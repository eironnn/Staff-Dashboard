import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  displayAuthError,
  friendlyInviteError,
  friendlyLoginError,
  isRawRuntimeError,
} from '@/lib/auth-errors';

// Regression: failed sign-in showed raw "Minified React error #441"
// under the Open workspace button. Next.js redacts errors THROWN from
// Server Actions in production, so signIn/acceptInvite must RETURN
// { error } values and the forms must never print err.message raw.

const apiError = (status: number, message = 'backend wording') =>
  Object.assign(new Error(message), { status });

describe('friendlyLoginError', () => {
  it('maps wrong credentials to a clean message', () => {
    expect(friendlyLoginError(apiError(401))).toBe(
      'Email or password is incorrect.',
    );
  });

  it('maps bot-check rejection to the verification message', () => {
    expect(friendlyLoginError(apiError(403))).toContain('Bot check failed');
  });

  it('maps throttling and server errors without leaking backend text', () => {
    expect(friendlyLoginError(apiError(429))).toContain('Too many');
    const server = friendlyLoginError(apiError(500, 'Prisma P1001 secret'));
    expect(server).not.toContain('Prisma');
    expect(server).toContain('try again');
  });

  it('maps unreachable API (no status) to a connection message', () => {
    expect(friendlyLoginError(new TypeError('fetch failed'))).toContain(
      'Could not reach the clinic server',
    );
  });
});

describe('friendlyInviteError', () => {
  it('maps bad/expired invite to the generic invite message', () => {
    for (const status of [400, 401, 403, 404]) {
      expect(friendlyInviteError(apiError(status))).toContain('invite link');
    }
  });
});

describe('displayAuthError backstop', () => {
  it('never shows the raw React #441 production text', () => {
    const raw = new Error(
      'Minified React error #441; visit https://react.dev/errors/441 for the full message',
    );
    expect(isRawRuntimeError(raw.message)).toBe(true);
    expect(displayAuthError(raw, 'Sign-in failed. Try again.')).toBe(
      'Sign-in failed. Try again.',
    );
  });

  it('never shows Server Components render redaction text', () => {
    const raw = new Error(
      'An error occurred in the Server Components render. The specific message is omitted in production builds',
    );
    expect(displayAuthError(raw, 'fallback')).toBe('fallback');
  });

  it('keeps short client-raised messages, drops long/URL ones', () => {
    expect(displayAuthError(new Error('Passwords do not match.'), 'fb')).toBe(
      'Passwords do not match.',
    );
    expect(
      displayAuthError(new Error(`see https://example.com/${'x'.repeat(200)}`), 'fb'),
    ).toBe('fb');
    expect(displayAuthError('nope', 'fb')).toBe('fb');
  });
});

describe('auth actions return errors instead of throwing', () => {
  const actions = readFileSync('lib/actions.ts', 'utf8');
  const loginForm = readFileSync('app/login/login-form.tsx', 'utf8');
  const inviteForm = readFileSync(
    'app/accept-invite/accept-invite-form.tsx',
    'utf8',
  );

  it('signIn/acceptInvite return { error } via the friendly mappers', () => {
    expect(actions).toContain('return { error: friendlyLoginError(err) }');
    expect(actions).toContain('return { error: friendlyInviteError(err) }');
    expect(actions).toContain('Promise<AuthActionResult>');
  });

  it('forms render the returned error and never raw err.message', () => {
    for (const form of [loginForm, inviteForm]) {
      expect(form).toContain('result?.error');
      expect(form).toContain('displayAuthError');
      expect(form).not.toContain('err.message');
    }
  });

  it('login form still resets Turnstile for retry on failure', () => {
    expect(loginForm).toContain('setTurnstileReset((n) => n + 1)');
    expect(loginForm).toContain('setTurnstileToken(null)');
  });
});
