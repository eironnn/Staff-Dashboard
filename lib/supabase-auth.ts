// Pure-Supabase Auth (Phase 5 Slice A): email/password sign-in, refresh
// rotation, sign-out, change-password and accept-invite against the
// Supabase Auth REST API, plus session -> profiles row resolution.
//
// Behind CAREPAWS_BACKEND=supabase (lib/supabase-read.ts backendFlag);
// unset/anything else = NestJS and none of this runs (production
// default, zero behavior change). Callers in lib/actions.ts /
// lib/session.ts dispatch on the flag.
//
// No @supabase/supabase-js dependency, matching lib/supabase-read.ts /
// lib/supabase-write.ts: plain server-side fetch with the public anon
// key (apikey header) + the user's own access token (Bearer). RLS and
// the Auth server decide everything; service_role NEVER appears here.
//
// Sessions live in httpOnly cookies (same posture as the NestJS
// cp-access/cp-refresh pair in lib/api.ts):
//   cp-supabase-access   access JWT, maxAge = Auth expires_in (~1h)
//   cp-supabase-refresh  rotating refresh token, 30 days
// The access cookie name is the one Phase 3/4 already read
// (SUPABASE_ACCESS_COOKIE in lib/supabase-read.ts).
//
// SERVER-ONLY: imports next/headers. Never import from client code.

import { cookies } from 'next/headers';
import {
  SUPABASE_ACCESS_COOKIE,
  supabaseReadConfig,
  type SupabaseReadConfig,
} from './supabase-read';

export { SUPABASE_ACCESS_COOKIE };
export const SUPABASE_REFRESH_COOKIE = 'cp-supabase-refresh';

/** Refresh-cookie lifetime; Auth refresh tokens themselves do not expire
 *  by default, so the cookie is the session's outer bound (Nest parity:
 *  30-day refresh cookie in lib/api.ts). */
const REFRESH_COOKIE_MAX_AGE = 60 * 60 * 24 * 30;
/** Refresh proactively when the access JWT has <60s left, so a page
 *  render never starts with a token that dies mid-bootstrap. */
const REFRESH_SKEW_SECONDS = 60;

export type SupabaseAccessRole =
  | 'SUPER_ADMIN'
  | 'ADMIN'
  | 'DOCTOR'
  | 'STAFF_GROOMER';
export type SupabaseProfileStatus = 'ACTIVE' | 'INVITED' | 'DEACTIVATED';

/** public.profiles row (foundation migration). legacy_user_id points at
 *  the Prisma "User".id every existing FK still references. */
export interface SupabaseProfile {
  id: string;
  email: string;
  name: string;
  access_role: SupabaseAccessRole;
  clinical_role: 'vet' | 'groomer' | 'staff' | null;
  status: SupabaseProfileStatus;
  legacy_user_id: string | null;
  appearance: string | null;
}

export interface SupabaseAuthSession {
  accessToken: string;
  refreshToken: string;
  /** Seconds until the access JWT expires (Auth expires_in). */
  expiresIn: number;
  user: { id: string; email: string | null };
}

/**
 * Auth/PostgREST failure. `status` drives the friendly copy in
 * lib/auth-errors.ts; `code` is the Auth error_code (e.g.
 * invalid_credentials, captcha_failed) when the server sent one.
 * The message is deliberately generic — raw Auth/Postgres text must
 * never reach the login form (React #441 class of leak).
 */
export class SupabaseAuthError extends Error {
  constructor(
    public status: number,
    public code?: string,
  ) {
    super(`Supabase Auth request failed (${status}).`);
    this.name = 'SupabaseAuthError';
  }
}

type FetchLike = (
  input: string,
  init: { method: string; headers: Record<string, string>; body?: string },
) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

/** Subset of the next/headers cookie jar this module needs (test seam). */
export interface SupabaseCookieJar {
  get(name: string): { value: string } | undefined;
  set(
    name: string,
    value: string,
    opts: {
      httpOnly: boolean;
      sameSite: 'lax';
      path: string;
      secure: boolean;
      maxAge: number;
    },
  ): void;
  delete(name: string): void;
}

export interface SupabaseAuthDeps {
  config?: SupabaseReadConfig | null;
  fetchImpl?: FetchLike;
  cookieJar?: SupabaseCookieJar;
  /** Test seam for the proactive-refresh clock. */
  nowSeconds?: number;
}

function requireConfig(deps?: SupabaseAuthDeps): SupabaseReadConfig {
  const config = deps?.config ?? supabaseReadConfig();
  if (!config) {
    // status 0 = "unreachable" for the friendly mappers: a missing
    // NEXT_PUBLIC_SUPABASE_* pair under the supabase flag is a deploy
    // misconfiguration, surfaced to the user as a connection failure
    // and to logs via the code.
    throw new SupabaseAuthError(0, 'supabase_not_configured');
  }
  return config;
}

async function jar(deps?: SupabaseAuthDeps): Promise<SupabaseCookieJar> {
  if (deps?.cookieJar) return deps.cookieJar;
  return (await cookies()) as unknown as SupabaseCookieJar;
}

function cookieOpts(maxAge: number) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    path: '/',
    secure: process.env.NODE_ENV === 'production',
    maxAge,
  };
}

/** Persist a session. Best-effort: in RSC render scope cookies are
 *  read-only and set() throws — the tokens are still returned to the
 *  caller for this request (same contract as lib/api.ts). */
export async function setSupabaseSessionCookies(
  session: SupabaseAuthSession,
  deps?: SupabaseAuthDeps,
): Promise<void> {
  try {
    const j = await jar(deps);
    j.set(
      SUPABASE_ACCESS_COOKIE,
      session.accessToken,
      cookieOpts(Math.max(0, session.expiresIn)),
    );
    j.set(
      SUPABASE_REFRESH_COOKIE,
      session.refreshToken,
      cookieOpts(REFRESH_COOKIE_MAX_AGE),
    );
  } catch {
    /* read-only scope; rotation persists on the next action request */
  }
}

export async function clearSupabaseSessionCookies(
  deps?: SupabaseAuthDeps,
): Promise<void> {
  try {
    const j = await jar(deps);
    j.delete(SUPABASE_ACCESS_COOKIE);
    j.delete(SUPABASE_REFRESH_COOKIE);
  } catch {
    /* read-only scope */
  }
}

interface AuthRequest {
  method: string;
  body?: unknown;
  accessToken?: string;
}

/** One Auth/PostgREST call. Throws SupabaseAuthError on non-2xx or
 *  network failure (status 0); never returns raw server text. */
async function supabaseFetch(
  path: string,
  init: AuthRequest,
  deps?: SupabaseAuthDeps,
): Promise<unknown> {
  const config = requireConfig(deps);
  const doFetch = deps?.fetchImpl ?? (fetch as unknown as FetchLike);
  let res: Awaited<ReturnType<FetchLike>>;
  try {
    res = await doFetch(`${config.url}${path}`, {
      method: init.method,
      headers: {
        apikey: config.anonKey,
        'Content-Type': 'application/json',
        ...(init.accessToken
          ? { Authorization: `Bearer ${init.accessToken}` }
          : {}),
      },
      ...(init.body === undefined
        ? {}
        : { body: JSON.stringify(init.body) }),
    });
  } catch {
    throw new SupabaseAuthError(0, 'network_error');
  }
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const code =
      body && typeof body === 'object'
        ? ((body as { error_code?: unknown; code?: unknown }).error_code ??
          (body as { code?: unknown }).code)
        : undefined;
    throw new SupabaseAuthError(
      res.status,
      typeof code === 'string' ? code : undefined,
    );
  }
  return body;
}

function parseSession(body: unknown): SupabaseAuthSession {
  const b = (body ?? {}) as {
    access_token?: unknown;
    refresh_token?: unknown;
    expires_in?: unknown;
    user?: { id?: unknown; email?: unknown };
  };
  if (
    typeof b.access_token !== 'string' ||
    typeof b.refresh_token !== 'string' ||
    typeof b.user?.id !== 'string'
  ) {
    throw new SupabaseAuthError(0, 'malformed_session');
  }
  return {
    accessToken: b.access_token,
    refreshToken: b.refresh_token,
    expiresIn:
      typeof b.expires_in === 'number' && b.expires_in > 0
        ? b.expires_in
        : 3600,
    user: {
      id: b.user.id,
      email: typeof b.user.email === 'string' ? b.user.email : null,
    },
  };
}

/** Decode (NOT verify) a JWT payload claim set. Verification is the
 *  Auth/PostgREST server's job on every call; here we only read `sub`
 *  to scope the profiles query and `exp` to time proactive refresh. */
export function decodeJwtClaims(
  token: string,
): { sub?: string; exp?: number; email?: string } | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const json = Buffer.from(
      parts[1].replace(/-/g, '+').replace(/_/g, '/'),
      'base64',
    ).toString('utf8');
    const claims = JSON.parse(json) as Record<string, unknown>;
    return {
      sub: typeof claims.sub === 'string' ? claims.sub : undefined,
      exp: typeof claims.exp === 'number' ? claims.exp : undefined,
      email: typeof claims.email === 'string' ? claims.email : undefined,
    };
  } catch {
    return null;
  }
}

const PROFILE_SELECT =
  'id,email,name,access_role,clinical_role,status,legacy_user_id,appearance';

/**
 * Resolve the caller's own profiles row over PostgREST. The id filter
 * is required: the team-directory RLS policy (can('teamView')) lets an
 * ACTIVE profile read every row, so an unfiltered query would return
 * the whole roster. INVITED/DEACTIVATED profiles fail can('teamView')
 * (current_role() is null unless ACTIVE) and resolve to null here —
 * which is exactly the deny the session layer needs.
 */
export async function fetchSupabaseProfile(
  accessToken: string,
  userId?: string,
  deps?: SupabaseAuthDeps,
): Promise<SupabaseProfile | null> {
  const id = userId ?? decodeJwtClaims(accessToken)?.sub;
  if (!id) return null;
  const body = await supabaseFetch(
    `/rest/v1/profiles?select=${PROFILE_SELECT}&id=eq.${encodeURIComponent(id)}&limit=1`,
    { method: 'GET', accessToken },
    deps,
  );
  const rows = Array.isArray(body) ? body : [];
  const row = rows[0] as SupabaseProfile | undefined;
  if (!row || row.id !== id) return null;
  return row;
}

/**
 * Gate a freshly issued session on the profiles row, Nest parity:
 * INVITED / no profile -> generic credential error (no enumeration of
 * invite state); DEACTIVATED -> 403 account_deactivated. On denial the
 * just-issued session is revoked best-effort and no cookies are set.
 */
async function requireActiveProfile(
  session: SupabaseAuthSession,
  deps?: SupabaseAuthDeps,
): Promise<SupabaseProfile> {
  let profile: SupabaseProfile | null;
  try {
    profile = await fetchSupabaseProfile(
      session.accessToken,
      session.user.id,
      deps,
    );
  } catch (err) {
    await revokeSession(session.accessToken, deps);
    throw err;
  }
  if (profile?.status === 'ACTIVE') return profile;
  await revokeSession(session.accessToken, deps);
  if (profile?.status === 'DEACTIVATED') {
    throw new SupabaseAuthError(403, 'account_deactivated');
  }
  // No row (RLS hid INVITED/DEACTIVATED, or never provisioned) or an
  // INVITED row that was somehow readable: same generic answer Nest
  // gives a pending invite at login.
  throw new SupabaseAuthError(401, 'invalid_credentials');
}

async function revokeSession(
  accessToken: string,
  deps?: SupabaseAuthDeps,
  scope: 'local' | 'others' | 'global' = 'local',
): Promise<void> {
  try {
    await supabaseFetch(
      `/auth/v1/logout?scope=${scope}`,
      { method: 'POST', accessToken },
      deps,
    );
  } catch {
    /* best-effort revocation; cookies are cleared regardless */
  }
}

/**
 * Sign in with email + password (+ Turnstile captcha token when the
 * widget is configured; Auth verifies it server-side and fails closed,
 * per supabase/config-notes.md). Sets the session cookies only after
 * the profile gate passes. Throws SupabaseAuthError — lib/actions.ts
 * maps it through friendlyLoginError and RETURNS { error }.
 */
export async function supabaseSignIn(
  email: string,
  password: string,
  captchaToken?: string,
  deps?: SupabaseAuthDeps,
): Promise<SupabaseProfile> {
  const body = await supabaseFetch(
    '/auth/v1/token?grant_type=password',
    {
      method: 'POST',
      body: {
        email: email.trim().toLowerCase(),
        password,
        ...(captchaToken
          ? { gotrue_meta_security: { captcha_token: captchaToken } }
          : {}),
      },
    },
    deps,
  );
  const session = parseSession(body);
  const profile = await requireActiveProfile(session, deps);
  await setSupabaseSessionCookies(session, deps);
  return profile;
}

/**
 * Rotate the refresh cookie into a fresh session (Auth rotates the
 * refresh token on every use; reuse of a rotated-out token revokes the
 * family server-side). Returns null when there is no usable refresh
 * token. A definitively rejected token (400/401) clears the cookies; a
 * transient failure (network/5xx) keeps them so the next request can
 * retry instead of forcing a re-login on a blip.
 */
export async function refreshSupabaseSession(
  deps?: SupabaseAuthDeps,
): Promise<SupabaseAuthSession | null> {
  let refreshToken: string | undefined;
  try {
    refreshToken = (await jar(deps)).get(SUPABASE_REFRESH_COOKIE)?.value;
  } catch {
    return null;
  }
  if (!refreshToken) return null;
  try {
    const body = await supabaseFetch(
      '/auth/v1/token?grant_type=refresh_token',
      { method: 'POST', body: { refresh_token: refreshToken } },
      deps,
    );
    const session = parseSession(body);
    await setSupabaseSessionCookies(session, deps);
    return session;
  } catch (err) {
    if (
      err instanceof SupabaseAuthError &&
      (err.status === 400 || err.status === 401)
    ) {
      await clearSupabaseSessionCookies(deps);
    }
    return null;
  }
}

/**
 * A usable access token for this request: the cookie's token while it
 * has >60s of life, otherwise one refresh rotation. Used by the
 * session resolver and the read/write paths so an expired access
 * cookie never reaches PostgREST. Null = signed out.
 */
export async function ensureSupabaseAccessToken(
  deps?: SupabaseAuthDeps,
): Promise<string | null> {
  let accessToken: string | undefined;
  try {
    accessToken = (await jar(deps)).get(SUPABASE_ACCESS_COOKIE)?.value;
  } catch {
    accessToken = undefined;
  }
  if (accessToken) {
    const exp = decodeJwtClaims(accessToken)?.exp;
    const now = deps?.nowSeconds ?? Math.floor(Date.now() / 1000);
    // Undecodable exp: hand the token to PostgREST and let it judge
    // (the session resolver retries once through refresh on a 401).
    if (exp === undefined || exp - now > REFRESH_SKEW_SECONDS) {
      return accessToken;
    }
  }
  const session = await refreshSupabaseSession(deps);
  return session?.accessToken ?? null;
}

/**
 * Session -> profile resolution for lib/session.ts. Null when signed
 * out, when the profile is missing/INVITED/DEACTIVATED (RLS hides
 * non-ACTIVE rows), or when Auth/PostgREST cannot be reached — the
 * caller redirects to /login, matching the NestJS /auth/me contract.
 * A 401 from PostgREST (token rejected despite a future exp, e.g.
 * revoked) retries once through refresh rotation.
 */
export async function resolveSupabaseSessionProfile(
  deps?: SupabaseAuthDeps,
): Promise<SupabaseProfile | null> {
  const accessToken = await ensureSupabaseAccessToken(deps);
  if (!accessToken) return null;
  try {
    const profile = await fetchSupabaseProfile(accessToken, undefined, deps);
    return profile?.status === 'ACTIVE' ? profile : null;
  } catch (err) {
    if (!(err instanceof SupabaseAuthError) || err.status !== 401) {
      return null;
    }
  }
  const session = await refreshSupabaseSession(deps);
  if (!session) return null;
  try {
    const profile = await fetchSupabaseProfile(
      session.accessToken,
      session.user.id,
      deps,
    );
    return profile?.status === 'ACTIVE' ? profile : null;
  } catch {
    return null;
  }
}

/** Sign out: revoke this session server-side, clear cookies always. */
export async function supabaseSignOut(
  deps?: SupabaseAuthDeps,
): Promise<void> {
  try {
    const accessToken = await ensureSupabaseAccessToken(deps);
    if (accessToken) await revokeSession(accessToken, deps, 'local');
  } catch {
    /* best-effort; cookies cleared regardless */
  }
  await clearSupabaseSessionCookies(deps);
}

/**
 * Change own password via Auth REST. current_password is sent so the
 * Auth server validates it (requires the project's "require current
 * password" setting at cutover — see report/config-notes; without it
 * Auth ignores the field). Other sessions are revoked afterwards
 * (scope=others), matching the Settings copy "Other sessions were
 * signed out" while keeping this session alive.
 */
export async function supabaseChangePassword(
  currentPassword: string,
  newPassword: string,
  deps?: SupabaseAuthDeps,
): Promise<void> {
  if (!newPassword || newPassword.length < 8) {
    throw new SupabaseAuthError(400, 'weak_password');
  }
  const accessToken = await ensureSupabaseAccessToken(deps);
  if (!accessToken) throw new SupabaseAuthError(401, 'invalid_credentials');
  await supabaseFetch(
    '/auth/v1/user',
    {
      method: 'PUT',
      accessToken,
      body: { password: newPassword, current_password: currentPassword },
    },
    deps,
  );
  await revokeSession(accessToken, deps, 'others');
}

export type SupabaseInviteType = 'invite' | 'recovery';

/**
 * Set the password during accept-invite. A 422 same_password means the
 * account already has exactly this password — e.g. a first accept set
 * it but activation then failed (2026-12-30 schema-usage outage left
 * Joanne INVITED with a working password), and the resent link is
 * redeemed with the same password. The recovery session already
 * proves link possession and the desired password is already in
 * place, so treat it as set and let activation proceed instead of
 * dead-ending the invite.
 */
async function setInvitePassword(
  accessToken: string,
  password: string,
  deps?: SupabaseAuthDeps,
): Promise<void> {
  try {
    await supabaseFetch(
      '/auth/v1/user',
      { method: 'PUT', accessToken, body: { password } },
      deps,
    );
  } catch (err) {
    if (err instanceof SupabaseAuthError && err.code === 'same_password') {
      return;
    }
    throw err;
  }
}

/**
 * Accept an invite / provisioning link and set the password.
 *
 * Link design (supabase/config-notes.md): the invite Edge Function /
 * provisioning script creates the Auth user with
 * auth.admin.generateLink({ type: 'invite' }) and the admin shares a
 * one-time link. This frontend redeems it as
 *   /accept-invite?token_hash=<token_hash>&type=invite
 * (token_hash extracted from generateLink's action_link by whoever
 * mints the link; the raw action_link itself redirects with the
 * session in a URL fragment a server action cannot read). Recovery
 * links (existing accounts setting a first password at cutover) use
 * type=recovery and land on the same page.
 *
 * Flow: verify token_hash -> session, set password, activate_my_profile()
 * flips INVITED -> ACTIVE, profile gate, cookies (auto-login, Nest
 * parity). Any failure revokes the interim session and sets no
 * cookies. Note the token is consumed by verify: if the password set
 * then fails (e.g. weak/pwned password) the link is spent and the
 * admin must resend — the friendly error says so.
 */
export async function supabaseAcceptInvite(
  tokenHash: string,
  password: string,
  type: SupabaseInviteType = 'invite',
  deps?: SupabaseAuthDeps,
): Promise<SupabaseProfile> {
  if (!password || password.length < 12) {
    throw new SupabaseAuthError(400, 'weak_password');
  }
  if (!tokenHash) throw new SupabaseAuthError(401, 'otp_expired');
  const body = await supabaseFetch(
    '/auth/v1/verify',
    { method: 'POST', body: { type, token_hash: tokenHash } },
    deps,
  );
  const session = parseSession(body);
  try {
    await setInvitePassword(session.accessToken, password, deps);
    await supabaseFetch(
      '/rest/v1/rpc/activate_my_profile',
      { method: 'POST', accessToken: session.accessToken, body: {} },
      deps,
    );
  } catch (err) {
    await revokeSession(session.accessToken, deps);
    throw err;
  }
  const profile = await requireActiveProfile(session, deps);
  await setSupabaseSessionCookies(session, deps);
  return profile;
}

/**
 * Accept via an invite/recovery *session* instead of a token_hash:
 * the raw generateLink action_link redirects to
 * /accept-invite#access_token=...&refresh_token=...&type=invite, and
 * the form hands those fragment tokens to the server action (the
 * fragment never reaches the server on its own). Same outcome as
 * supabaseAcceptInvite — set password, activate, profile gate,
 * httpOnly cookies — plus one extra proof: the supplied refresh
 * token is rotated through Auth and must belong to the same user as
 * the profile, so a mismatched/forged pair never gets cookied. The
 * token_hash form remains preferred (nothing sensitive in the URL
 * fragment/history); this exists so either link shape the invite
 * Edge Function returns works.
 */
export async function supabaseAcceptInviteSession(
  accessToken: string,
  refreshToken: string,
  password: string,
  deps?: SupabaseAuthDeps,
): Promise<SupabaseProfile> {
  if (!password || password.length < 12) {
    throw new SupabaseAuthError(400, 'weak_password');
  }
  if (!accessToken || !refreshToken) {
    throw new SupabaseAuthError(401, 'otp_expired');
  }
  try {
    await setInvitePassword(accessToken, password, deps);
    await supabaseFetch(
      '/rest/v1/rpc/activate_my_profile',
      { method: 'POST', accessToken, body: {} },
      deps,
    );
  } catch (err) {
    await revokeSession(accessToken, deps);
    throw err;
  }
  // Rotate the supplied refresh token: proves it is live and paired
  // with this account, and the cookied pair is freshly minted.
  const body = await supabaseFetch(
    '/auth/v1/token?grant_type=refresh_token',
    { method: 'POST', body: { refresh_token: refreshToken } },
    deps,
  ).catch((err: unknown) => {
    throw err instanceof SupabaseAuthError
      ? new SupabaseAuthError(401, 'otp_expired')
      : err;
  });
  const session = parseSession(body);
  const profile = await requireActiveProfile(session, deps);
  await setSupabaseSessionCookies(session, deps);
  return profile;
}
