// Friendly auth error messages for the login / accept-invite forms.
//
// Why this exists: signIn/acceptInvite are Server Actions. In a
// production build Next.js redacts any error THROWN from a Server
// Action before it reaches the browser (React error #441: "An error
// occurred in the Server Components render…"), so a form that prints
// err.message shows that raw minified text instead of "Email or
// password is incorrect." Expected auth failures are therefore
// RETURNED as { error } values from the actions, never thrown, and
// the forms sanitize anything unexpected through here as a backstop.

export type AuthActionResult = { error: string } | undefined;

const RAW_RUNTIME_ERROR =
  /minified react error|server components render|react\.dev\/errors|NEXT_REDIRECT|digest/i;

/** True for framework/runtime error text that must never reach the UI. */
export function isRawRuntimeError(message: string): boolean {
  return RAW_RUNTIME_ERROR.test(message);
}

function statusOf(err: unknown): number | null {
  if (
    err !== null &&
    typeof err === 'object' &&
    'status' in err &&
    typeof (err as { status: unknown }).status === 'number'
  ) {
    return (err as { status: number }).status;
  }
  return null;
}

/**
 * Map a failed login API call to a clean, user-facing message.
 * Backend messages are already generic/safe; status drives the copy
 * so nothing internal can leak even if the API wording changes.
 */
export function friendlyLoginError(err: unknown): string {
  const status = statusOf(err);
  if (status === 401) return 'Email or password is incorrect.';
  if (status === 403) {
    return 'Bot check failed. Please complete the verification and try again.';
  }
  if (status === 429) {
    return 'Too many sign-in attempts. Wait a minute and try again.';
  }
  if (status !== null) {
    return 'Sign-in failed. Please try again in a moment.';
  }
  // No status = the API could not be reached at all (network/fetch).
  return 'Could not reach the clinic server. Check your connection and try again.';
}

/** Map a failed accept-invite API call to a clean message. */
export function friendlyInviteError(err: unknown): string {
  const status = statusOf(err);
  if (status === 400 || status === 401 || status === 403 || status === 404) {
    return 'This invite link is invalid, expired, or already used. Ask your admin to resend it.';
  }
  if (status === 429) {
    return 'Too many attempts. Wait a minute and try again.';
  }
  if (status !== null) {
    return 'Could not accept the invite. Please try again in a moment.';
  }
  return 'Could not reach the clinic server. Check your connection and try again.';
}

/**
 * Backstop for the client forms: whatever was caught, only ever show
 * a short friendly sentence — never raw runtime/framework text.
 */
export function displayAuthError(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message && !isRawRuntimeError(err.message)) {
    // Client-side errors we raised ourselves are short and safe; keep
    // anything long/technical out of the UI.
    if (err.message.length <= 160 && !/https?:\/\//.test(err.message)) {
      return err.message;
    }
  }
  return fallback;
}
