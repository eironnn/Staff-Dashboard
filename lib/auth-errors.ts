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

function codeOf(err: unknown): string | null {
  if (
    err !== null &&
    typeof err === 'object' &&
    'code' in err &&
    typeof (err as { code: unknown }).code === 'string'
  ) {
    return (err as { code: string }).code;
  }
  return null;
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
  // Supabase Auth error codes first: its status codes differ from
  // NestJS (captcha failure is 400 captcha_failed there, 403 here;
  // bad credentials are 400 invalid_credentials there, 401 here), so
  // code-driven copy keeps both backends worded identically.
  const code = codeOf(err);
  if (code === 'captcha_failed') {
    return 'Bot check failed. Please complete the verification and try again.';
  }
  if (code === 'invalid_credentials' || code === 'email_not_confirmed') {
    return 'Email or password is incorrect.';
  }
  if (code === 'account_deactivated' || code === 'user_banned') {
    return 'Account is deactivated. Contact your admin.';
  }
  if (code === 'over_request_rate_limit') {
    return 'Too many sign-in attempts. Wait a minute and try again.';
  }
  const status = statusOf(err);
  if (status === 401) return 'Email or password is incorrect.';
  if (status === 403) {
    return 'Bot check failed. Please complete the verification and try again.';
  }
  if (status === 429) {
    return 'Too many sign-in attempts. Wait a minute and try again.';
  }
  if (status !== null && status !== 0) {
    return 'Sign-in failed. Please try again in a moment.';
  }
  // No status (or SupabaseAuthError status 0) = unreachable / unconfigured.
  return 'Could not reach the clinic server. Check your connection and try again.';
}

/** Map a failed accept-invite API call to a clean message. */
export function friendlyInviteError(err: unknown): string {
  // Supabase Auth codes: a spent/expired token_hash is otp_expired; a
  // rejected password is weak_password (the token is already consumed
  // by then, so the copy must send them back to the admin).
  const code = codeOf(err);
  if (code === 'weak_password') {
    return 'That password is too weak. Ask your admin for a new invite link, then use a longer password with letters and digits.';
  }
  if (code === 'otp_expired' || code === 'invalid_credentials') {
    return 'This invite link is invalid, expired, or already used. Ask your admin to resend it.';
  }
  if (code === 'same_password') {
    // Normally swallowed by setInvitePassword (password already set,
    // activation proceeds); backstop copy if it ever surfaces.
    return 'That is already your password. Try signing in, or ask your admin for a new invite link.';
  }
  if (code === 'over_request_rate_limit') {
    return 'Too many attempts. Wait a minute and try again.';
  }
  if (code === '42501') {
    // PostgREST permission-denied AFTER the token verified (e.g. a
    // missing schema/table grant): the link was fine, the server is
    // misconfigured — never tell the user their link is invalid.
    return 'The clinic server could not finish setting up your account. Please tell your admin — your link may need to be resent after they check the server.';
  }
  const status = statusOf(err);
  if (status === 400 || status === 401 || status === 403 || status === 404) {
    return 'This invite link is invalid, expired, or already used. Ask your admin to resend it.';
  }
  if (status === 429) {
    return 'Too many attempts. Wait a minute and try again.';
  }
  if (status !== null && status !== 0) {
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

/**
 * Map a failed change-password call (Settings) to a clean message.
 * Covers both backends: NestJS returns its own safe wording with a
 * status; Supabase Auth returns error codes. Never raw server text.
 */
export function friendlyChangePasswordError(err: unknown): string {
  const code = codeOf(err);
  if (
    code === 'current_password_invalid' ||
    code === 'invalid_credentials'
  ) {
    return 'Current password is incorrect.';
  }
  if (code === 'weak_password') {
    return 'That password is too weak. Use a longer password with letters and digits.';
  }
  if (code === 'reauthentication_needed') {
    return 'Please sign in again, then change your password.';
  }
  if (code === 'over_request_rate_limit') {
    return 'Too many attempts. Wait a minute and try again.';
  }
  const status = statusOf(err);
  if (status === 400) return 'Current password is incorrect.';
  if (status === 401) return 'Session is no longer valid. Sign in again.';
  if (status === 429) {
    return 'Too many attempts. Wait a minute and try again.';
  }
  if (status !== null && status !== 0) {
    return 'Could not change password. Please try again.';
  }
  return 'Could not reach the clinic server. Check your connection and try again.';
}
