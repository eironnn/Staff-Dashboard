// Phase 5 Slice A: Supabase Auth frontend login (lib/supabase-auth.ts).
// All network + cookies are mocked through the deps seam — nothing
// here talks to a live Supabase project. Flag-off (NestJS) parity is
// asserted at the source level at the bottom.
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  ensureSupabaseAccessToken,
  refreshSupabaseSession,
  resolveSupabaseSessionProfile,
  supabaseAcceptInvite,
  supabaseAcceptInviteSession,
  supabaseChangePassword,
  supabaseSignIn,
  supabaseSignOut,
  SupabaseAuthError,
  type SupabaseCookieJar,
  type SupabaseProfile,
} from '../lib/supabase-auth';
import {
  friendlyChangePasswordError,
  friendlyInviteError,
  friendlyLoginError,
} from '../lib/auth-errors';
import { demoUserForDto, dtoForProfile } from '../lib/session';

const config = { url: 'https://x.supabase.co', anonKey: 'anon-key' };
const USER_ID = '11111111-2222-3333-4444-555555555555';

const profile: SupabaseProfile = {
  id: USER_ID,
  email: 'joanne@carepaws.test',
  name: 'Joanne Grace Z. Lauder',
  access_role: 'ADMIN',
  clinical_role: null,
  status: 'ACTIVE',
  legacy_user_id: 'legacy-admin-1',
  appearance: null,
};

function makeJwt(sub: string, expSeconds: number): string {
  const b64 = (o: unknown) =>
    Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${b64({ alg: 'HS256' })}.${b64({ sub, exp: expSeconds })}.sig`;
}

const now = Math.floor(Date.now() / 1000);
const accessJwt = makeJwt(USER_ID, now + 3600);

function sessionBody(over: Record<string, unknown> = {}) {
  return {
    access_token: accessJwt,
    refresh_token: 'refresh-1',
    expires_in: 3600,
    token_type: 'bearer',
    user: { id: USER_ID, email: profile.email },
    ...over,
  };
}

type JarEntry = { value: string; opts?: Record<string, unknown> };
function makeJar(seed: Record<string, string> = {}) {
  const map = new Map<string, JarEntry>(
    Object.entries(seed).map(([k, v]) => [k, { value: v }]),
  );
  const jar: SupabaseCookieJar = {
    get: (name) => map.get(name),
    set: (name, value, opts) => {
      map.set(name, { value, opts: opts as Record<string, unknown> });
    },
    delete: (name) => {
      map.delete(name);
    },
  };
  return { jar, map };
}

function res(body: unknown, status = 200) {
  return { ok: status < 400, status, json: async () => body };
}

type Handler = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string },
) => Promise<ReturnType<typeof res>>;

/** Fetch mock routing by URL substring; records every call. */
function makeFetch(routes: [string, Handler][]) {
  const calls: { url: string; init: Parameters<Handler>[1] }[] = [];
  const fetchImpl = vi.fn(async (url: string, init: Parameters<Handler>[1]) => {
    calls.push({ url, init });
    for (const [needle, handler] of routes) {
      if (url.includes(needle)) return handler(url, init);
    }
    throw new Error(`unrouted fetch: ${url}`);
  });
  return { fetchImpl, calls };
}

const profileRoute =
  (rows: unknown): [string, Handler] =>
  ['/rest/v1/profiles', async () => res(rows)];

describe('supabaseSignIn', () => {
  it('password grant + captcha, profile gate, httpOnly cookies', async () => {
    const { jar, map } = makeJar();
    const { fetchImpl, calls } = makeFetch([
      ['/auth/v1/token?grant_type=password', async () => res(sessionBody())],
      profileRoute([profile]),
    ]);
    const out = await supabaseSignIn(
      '  Joanne@CarePaws.test ',
      'correct horse',
      'turnstile-token',
      { config, fetchImpl, cookieJar: jar },
    );
    expect(out).toEqual(profile);
    const grant = calls[0];
    expect(grant.url).toBe(
      'https://x.supabase.co/auth/v1/token?grant_type=password',
    );
    expect(grant.init.headers.apikey).toBe('anon-key');
    expect(JSON.parse(grant.init.body!)).toEqual({
      email: 'joanne@carepaws.test',
      password: 'correct horse',
      gotrue_meta_security: { captcha_token: 'turnstile-token' },
    });
    // Profile lookup is scoped to own id (teamView RLS returns roster).
    expect(calls[1].url).toContain(`id=eq.${USER_ID}`);
    expect(calls[1].init.headers.Authorization).toBe(`Bearer ${accessJwt}`);
    const access = map.get('cp-supabase-access');
    const refresh = map.get('cp-supabase-refresh');
    expect(access?.value).toBe(accessJwt);
    expect(refresh?.value).toBe('refresh-1');
    expect(access?.opts).toMatchObject({
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 3600,
    });
    expect(refresh?.opts).toMatchObject({
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 60 * 60 * 24 * 30,
    });
  });

  it('omits captcha block when no Turnstile token (local dev)', async () => {
    const { jar } = makeJar();
    const { fetchImpl, calls } = makeFetch([
      ['grant_type=password', async () => res(sessionBody())],
      profileRoute([profile]),
    ]);
    await supabaseSignIn('a@b.test', 'pw', undefined, {
      config,
      fetchImpl,
      cookieJar: jar,
    });
    expect(JSON.parse(calls[0].init.body!)).not.toHaveProperty(
      'gotrue_meta_security',
    );
  });

  it('wrong credentials -> invalid_credentials, friendly copy, no cookies', async () => {
    const { jar, map } = makeJar();
    const { fetchImpl, calls } = makeFetch([
      [
        'grant_type=password',
        async () =>
          res(
            { code: 400, error_code: 'invalid_credentials', msg: 'raw' },
            400,
          ),
      ],
    ]);
    const err = await supabaseSignIn('a@b.test', 'nope', undefined, {
      config,
      fetchImpl,
      cookieJar: jar,
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SupabaseAuthError);
    expect(friendlyLoginError(err)).toBe('Email or password is incorrect.');
    expect((err as Error).message).not.toContain('raw');
    expect(map.size).toBe(0);
    expect(calls).toHaveLength(1);
  });

  it('captcha failure -> bot-check copy (Auth 400, NestJS was 403)', async () => {
    const { jar } = makeJar();
    const { fetchImpl } = makeFetch([
      [
        'grant_type=password',
        async () => res({ error_code: 'captcha_failed' }, 400),
      ],
    ]);
    const err = await supabaseSignIn('a@b.test', 'pw', 'bad-token', {
      config,
      fetchImpl,
      cookieJar: jar,
    }).catch((e: unknown) => e);
    expect(friendlyLoginError(err)).toContain('Bot check failed');
  });

  it('rate limit and unreachable map to parity copy', async () => {
    const { jar } = makeJar();
    const limited = makeFetch([
      [
        'grant_type=password',
        async () => res({ error_code: 'over_request_rate_limit' }, 429),
      ],
    ]);
    const err429 = await supabaseSignIn('a@b.test', 'pw', undefined, {
      config,
      fetchImpl: limited.fetchImpl,
      cookieJar: jar,
    }).catch((e: unknown) => e);
    expect(friendlyLoginError(err429)).toContain('Too many sign-in attempts');

    const down = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    const errDown = await supabaseSignIn('a@b.test', 'pw', undefined, {
      config,
      fetchImpl: down,
      cookieJar: jar,
    }).catch((e: unknown) => e);
    expect(friendlyLoginError(errDown)).toContain(
      'Could not reach the clinic server',
    );
  });

  it('deactivated profile -> 403, session revoked, no cookies', async () => {
    const { jar, map } = makeJar();
    const { fetchImpl, calls } = makeFetch([
      ['grant_type=password', async () => res(sessionBody())],
      profileRoute([{ ...profile, status: 'DEACTIVATED' }]),
      ['/auth/v1/logout', async () => res({}, 204)],
    ]);
    const err = await supabaseSignIn('a@b.test', 'pw', undefined, {
      config,
      fetchImpl,
      cookieJar: jar,
    }).catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 403, code: 'account_deactivated' });
    expect(friendlyLoginError(err)).toContain('deactivated');
    expect(calls.some((c) => c.url.includes('/auth/v1/logout'))).toBe(true);
    expect(map.size).toBe(0);
  });

  it('no profile row (INVITED hidden by RLS / unprovisioned) -> generic 401', async () => {
    const { jar, map } = makeJar();
    const { fetchImpl } = makeFetch([
      ['grant_type=password', async () => res(sessionBody())],
      profileRoute([]),
      ['/auth/v1/logout', async () => res({}, 204)],
    ]);
    const err = await supabaseSignIn('a@b.test', 'pw', undefined, {
      config,
      fetchImpl,
      cookieJar: jar,
    }).catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 401, code: 'invalid_credentials' });
    expect(friendlyLoginError(err)).toBe('Email or password is incorrect.');
    expect(map.size).toBe(0);
  });
});

describe('refresh rotation', () => {
  it('expired access cookie -> one refresh grant, cookies rotate', async () => {
    const expired = makeJwt(USER_ID, now - 10);
    const { jar, map } = makeJar({
      'cp-supabase-access': expired,
      'cp-supabase-refresh': 'refresh-old',
    });
    const { fetchImpl, calls } = makeFetch([
      [
        'grant_type=refresh_token',
        async () =>
          res(sessionBody({ refresh_token: 'refresh-new' })),
      ],
    ]);
    const token = await ensureSupabaseAccessToken({
      config,
      fetchImpl,
      cookieJar: jar,
      nowSeconds: now,
    });
    expect(token).toBe(accessJwt);
    expect(JSON.parse(calls[0].init.body!)).toEqual({
      refresh_token: 'refresh-old',
    });
    expect(map.get('cp-supabase-refresh')?.value).toBe('refresh-new');
    expect(map.get('cp-supabase-access')?.value).toBe(accessJwt);
  });

  it('fresh access cookie -> no network call', async () => {
    const { jar } = makeJar({
      'cp-supabase-access': accessJwt,
      'cp-supabase-refresh': 'refresh-1',
    });
    const fetchImpl = vi.fn(async () => {
      throw new Error('must not fetch');
    });
    await expect(
      ensureSupabaseAccessToken({
        config,
        fetchImpl,
        cookieJar: jar,
        nowSeconds: now,
      }),
    ).resolves.toBe(accessJwt);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('rejected refresh (400) clears cookies; transient 500 keeps them', async () => {
    const rejected = makeJar({ 'cp-supabase-refresh': 'stale' });
    const bad = makeFetch([
      [
        'grant_type=refresh_token',
        async () => res({ error_code: 'refresh_token_not_found' }, 400),
      ],
    ]);
    await expect(
      refreshSupabaseSession({
        config,
        fetchImpl: bad.fetchImpl,
        cookieJar: rejected.jar,
      }),
    ).resolves.toBeNull();
    expect(rejected.map.size).toBe(0);

    const transient = makeJar({ 'cp-supabase-refresh': 'keep-me' });
    const down = makeFetch([
      ['grant_type=refresh_token', async () => res({}, 500)],
    ]);
    await expect(
      refreshSupabaseSession({
        config,
        fetchImpl: down.fetchImpl,
        cookieJar: transient.jar,
      }),
    ).resolves.toBeNull();
    expect(transient.map.get('cp-supabase-refresh')?.value).toBe('keep-me');
  });
});

describe('session -> profile resolution', () => {
  it('ACTIVE profile resolves; missing/deactivated denied', async () => {
    const { jar } = makeJar({ 'cp-supabase-access': accessJwt });
    const active = makeFetch([profileRoute([profile])]);
    await expect(
      resolveSupabaseSessionProfile({
        config,
        fetchImpl: active.fetchImpl,
        cookieJar: jar,
        nowSeconds: now,
      }),
    ).resolves.toEqual(profile);

    const missing = makeFetch([profileRoute([])]);
    await expect(
      resolveSupabaseSessionProfile({
        config,
        fetchImpl: missing.fetchImpl,
        cookieJar: jar,
        nowSeconds: now,
      }),
    ).resolves.toBeNull();

    const deactivated = makeFetch([
      profileRoute([{ ...profile, status: 'DEACTIVATED' }]),
    ]);
    await expect(
      resolveSupabaseSessionProfile({
        config,
        fetchImpl: deactivated.fetchImpl,
        cookieJar: jar,
        nowSeconds: now,
      }),
    ).resolves.toBeNull();
  });

  it('401 from PostgREST retries once through refresh', async () => {
    const { jar, map } = makeJar({
      'cp-supabase-access': accessJwt,
      'cp-supabase-refresh': 'refresh-old',
    });
    let profileCalls = 0;
    const { fetchImpl } = makeFetch([
      [
        '/rest/v1/profiles',
        async () => {
          profileCalls += 1;
          return profileCalls === 1 ? res({}, 401) : res([profile]);
        },
      ],
      [
        'grant_type=refresh_token',
        async () => res(sessionBody({ refresh_token: 'refresh-new' })),
      ],
    ]);
    await expect(
      resolveSupabaseSessionProfile({
        config,
        fetchImpl,
        cookieJar: jar,
        nowSeconds: now,
      }),
    ).resolves.toEqual(profile);
    expect(map.get('cp-supabase-refresh')?.value).toBe('refresh-new');
  });

  it('no cookies -> null, never a default account', async () => {
    const { jar } = makeJar();
    const fetchImpl = vi.fn(async () => res([]));
    await expect(
      resolveSupabaseSessionProfile({ config, fetchImpl, cookieJar: jar }),
    ).resolves.toBeNull();
  });

  it('dtoForProfile maps legacy id + clinical role; admin has no staffId', () => {
    const dto = dtoForProfile(profile);
    expect(dto).toMatchObject({
      id: 'legacy-admin-1',
      role: 'ADMIN',
      status: 'ACTIVE',
      clinicalRole: null,
    });
    expect(demoUserForDto(dto)).toMatchObject({
      role: 'admin',
      staffId: null,
    });
    const groomer = dtoForProfile({
      ...profile,
      access_role: 'STAFF_GROOMER',
      clinical_role: 'groomer',
      legacy_user_id: 'legacy-groomer-1',
    });
    expect(groomer.clinicalRole).toBe('GROOMER');
    expect(demoUserForDto(groomer)).toMatchObject({
      role: 'staffGroomer',
      staffId: 'legacy-groomer-1',
    });
  });
});

describe('signOut / changePassword', () => {
  it('signOut revokes (scope=local) and clears cookies', async () => {
    const { jar, map } = makeJar({
      'cp-supabase-access': accessJwt,
      'cp-supabase-refresh': 'refresh-1',
    });
    const { fetchImpl, calls } = makeFetch([
      ['/auth/v1/logout?scope=local', async () => res({}, 204)],
    ]);
    await supabaseSignOut({
      config,
      fetchImpl,
      cookieJar: jar,
      nowSeconds: now,
    });
    expect(calls[0].init.headers.Authorization).toBe(`Bearer ${accessJwt}`);
    expect(map.size).toBe(0);
  });

  it('signOut clears cookies even when revoke fails', async () => {
    const { jar, map } = makeJar({
      'cp-supabase-access': accessJwt,
      'cp-supabase-refresh': 'refresh-1',
    });
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    await supabaseSignOut({
      config,
      fetchImpl,
      cookieJar: jar,
      nowSeconds: now,
    });
    expect(map.size).toBe(0);
  });

  it('changePassword PUTs password+current_password, revokes others', async () => {
    const { jar } = makeJar({ 'cp-supabase-access': accessJwt });
    const { fetchImpl, calls } = makeFetch([
      ['/auth/v1/user', async () => res({ id: USER_ID })],
      ['/auth/v1/logout?scope=others', async () => res({}, 204)],
    ]);
    await supabaseChangePassword('old-password', 'new-password-1', {
      config,
      fetchImpl,
      cookieJar: jar,
      nowSeconds: now,
    });
    expect(calls[0].init.method).toBe('PUT');
    expect(JSON.parse(calls[0].init.body!)).toEqual({
      password: 'new-password-1',
      current_password: 'old-password',
    });
    expect(calls[1].url).toContain('scope=others');
  });

  it('changePassword rejects short password before any network call', async () => {
    const { jar } = makeJar({ 'cp-supabase-access': accessJwt });
    const fetchImpl = vi.fn(async () => res({}));
    const err = await supabaseChangePassword('old', 'short', {
      config,
      fetchImpl,
      cookieJar: jar,
    }).catch((e: unknown) => e);
    expect(friendlyChangePasswordError(err)).toContain('too weak');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('friendlyChangePasswordError maps Auth codes, never raw text', () => {
    const mk = (status: number, code: string) =>
      new SupabaseAuthError(status, code);
    expect(
      friendlyChangePasswordError(mk(400, 'current_password_invalid')),
    ).toBe('Current password is incorrect.');
    expect(
      friendlyChangePasswordError(mk(400, 'reauthentication_needed')),
    ).toContain('sign in again');
    expect(friendlyChangePasswordError(mk(0, 'network_error'))).toContain(
      'Could not reach',
    );
  });
});

describe('supabaseAcceptInvite', () => {
  it('verify token_hash -> set password -> activate -> cookies', async () => {
    const { jar, map } = makeJar();
    const { fetchImpl, calls } = makeFetch([
      ['/auth/v1/verify', async () => res(sessionBody())],
      ['/auth/v1/user', async () => res({ id: USER_ID })],
      ['/rest/v1/rpc/activate_my_profile', async () => res(null, 204)],
      profileRoute([profile]),
    ]);
    const out = await supabaseAcceptInvite(
      'token-hash-abc',
      'chosen-password-1',
      'invite',
      { config, fetchImpl, cookieJar: jar },
    );
    expect(out).toEqual(profile);
    expect(JSON.parse(calls[0].init.body!)).toEqual({
      type: 'invite',
      token_hash: 'token-hash-abc',
    });
    expect(calls[1].init.method).toBe('PUT');
    expect(JSON.parse(calls[1].init.body!)).toEqual({
      password: 'chosen-password-1',
    });
    expect(calls[2].url).toContain('/rest/v1/rpc/activate_my_profile');
    expect(map.get('cp-supabase-access')?.value).toBe(accessJwt);
    expect(map.get('cp-supabase-refresh')?.value).toBe('refresh-1');
  });

  it('recovery links (provisioned accounts) use type=recovery', async () => {
    const { jar } = makeJar();
    const { fetchImpl, calls } = makeFetch([
      ['/auth/v1/verify', async () => res(sessionBody())],
      ['/auth/v1/user', async () => res({ id: USER_ID })],
      ['/rest/v1/rpc/activate_my_profile', async () => res(null, 204)],
      profileRoute([profile]),
    ]);
    await supabaseAcceptInvite('hash', 'chosen-password-1', 'recovery', {
      config,
      fetchImpl,
      cookieJar: jar,
    });
    expect(JSON.parse(calls[0].init.body!)).toMatchObject({
      type: 'recovery',
    });
  });

  it('same_password (already set, activation pending) still activates', async () => {
    // Joanne 2026-12-31: password set on an earlier accept whose
    // activation failed; resent link redeemed with the same password
    // got 422 same_password and dead-ended before activate.
    const { jar, map } = makeJar();
    const { fetchImpl, calls } = makeFetch([
      ['/auth/v1/verify', async () => res(sessionBody())],
      [
        '/auth/v1/user',
        async () => res({ error_code: 'same_password' }, 422),
      ],
      ['/rest/v1/rpc/activate_my_profile', async () => res(null, 204)],
      profileRoute([profile]),
    ]);
    const out = await supabaseAcceptInvite(
      'hash',
      'chosen-password-1',
      'recovery',
      { config, fetchImpl, cookieJar: jar },
    );
    expect(out).toEqual(profile);
    expect(
      calls.some((c) => c.url.includes('/rest/v1/rpc/activate_my_profile')),
    ).toBe(true);
    expect(calls.some((c) => c.url.includes('/auth/v1/logout'))).toBe(false);
    expect(map.get('cp-supabase-access')?.value).toBe(accessJwt);
  });

  it('expired/spent token -> generic invite copy, no cookies', async () => {
    const { jar, map } = makeJar();
    const { fetchImpl } = makeFetch([
      [
        '/auth/v1/verify',
        async () => res({ error_code: 'otp_expired' }, 403),
      ],
    ]);
    const err = await supabaseAcceptInvite('stale', 'chosen-password-1', 'invite', {
      config,
      fetchImpl,
      cookieJar: jar,
    }).catch((e: unknown) => e);
    expect(friendlyInviteError(err)).toContain('invite link is invalid');
    expect(map.size).toBe(0);
  });

  it('42501 after verify maps to server-setup copy, not invalid link', () => {
    const err = new SupabaseAuthError(403, '42501');
    expect(friendlyInviteError(err)).toContain('could not finish');
    expect(friendlyInviteError(err)).not.toContain('invalid, expired');
  });

  it('weak password is rejected before the token is consumed', async () => {
    const { jar } = makeJar();
    const fetchImpl = vi.fn(async () => res(sessionBody()));
    const err = await supabaseAcceptInvite('hash', 'short', 'invite', {
      config,
      fetchImpl,
      cookieJar: jar,
    }).catch((e: unknown) => e);
    expect(friendlyInviteError(err)).toContain('too weak');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('password-set failure revokes the interim session, no cookies', async () => {
    const { jar, map } = makeJar();
    const { fetchImpl, calls } = makeFetch([
      ['/auth/v1/verify', async () => res(sessionBody())],
      [
        '/auth/v1/user',
        async () => res({ error_code: 'weak_password' }, 422),
      ],
      ['/auth/v1/logout', async () => res({}, 204)],
    ]);
    const err = await supabaseAcceptInvite(
      'hash',
      'pwned-password-1',
      'invite',
      { config, fetchImpl, cookieJar: jar },
    ).catch((e: unknown) => e);
    expect(friendlyInviteError(err)).toContain('new invite link');
    expect(calls.some((c) => c.url.includes('/auth/v1/logout'))).toBe(true);
    expect(map.size).toBe(0);
  });
});

describe('supabaseAcceptInviteSession (action_link fragment)', () => {
  it('set password -> activate -> refresh rotation proof -> cookies', async () => {
    const { jar, map } = makeJar();
    const { fetchImpl, calls } = makeFetch([
      ['/auth/v1/user', async () => res({ id: USER_ID })],
      ['/rest/v1/rpc/activate_my_profile', async () => res(null, 204)],
      [
        'grant_type=refresh_token',
        async () => res(sessionBody({ refresh_token: 'refresh-rotated' })),
      ],
      profileRoute([profile]),
    ]);
    const out = await supabaseAcceptInviteSession(
      accessJwt,
      'refresh-from-fragment',
      'chosen-password-1',
      { config, fetchImpl, cookieJar: jar },
    );
    expect(out).toEqual(profile);
    expect(JSON.parse(calls[2].init.body!)).toEqual({
      refresh_token: 'refresh-from-fragment',
    });
    // Cookied pair is the rotated one, never the fragment pair.
    expect(map.get('cp-supabase-refresh')?.value).toBe('refresh-rotated');
  });

  it('unpaired/dead refresh token -> generic invite error, no cookies', async () => {
    const { jar, map } = makeJar();
    const { fetchImpl } = makeFetch([
      ['/auth/v1/user', async () => res({ id: USER_ID })],
      ['/rest/v1/rpc/activate_my_profile', async () => res(null, 204)],
      [
        'grant_type=refresh_token',
        async () => res({ error_code: 'refresh_token_not_found' }, 400),
      ],
    ]);
    const err = await supabaseAcceptInviteSession(
      accessJwt,
      'dead-refresh',
      'chosen-password-1',
      { config, fetchImpl, cookieJar: jar },
    ).catch((e: unknown) => e);
    expect(friendlyInviteError(err)).toContain('invite link is invalid');
    expect(map.size).toBe(0);
  });
});

describe('flag-off parity (source assertions)', () => {
  const actions = readFileSync('lib/actions.ts', 'utf8');
  const session = readFileSync('lib/session.ts', 'utf8');
  const auth = readFileSync('lib/supabase-auth.ts', 'utf8');
  const envExample = readFileSync('.env.example', 'utf8');

  it('auth actions dispatch on the flag, NestJS path untouched', () => {
    expect(actions).toContain("backendFlag() === 'supabase'");
    expect(actions).toContain(
      'await apiLogin(email, password, turnstileToken, remoteIp)',
    );
    expect(actions).toContain('await apiAcceptInvite(token, password)');
    expect(actions).toContain('await apiLogout()');
    expect(actions).toContain("apiPost('/auth/change-password'");
    // Errors still RETURNED, never thrown (React #441 regression).
    expect(actions).toContain('return { error: friendlyLoginError(err) }');
    expect(actions).toContain('return { error: friendlyInviteError(err) }');
  });

  it('session keeps /auth/me for nest, profiles row for supabase', () => {
    expect(session).toContain("apiGet<PublicUserDto>('/auth/me')");
    expect(session).toContain('resolveSupabaseSessionProfile()');
  });

  it('no service_role credential anywhere in the frontend auth path', () => {
    expect(auth).not.toMatch(/SERVICE_ROLE|service_role_key/);
    expect(envExample).toContain('NEXT_PUBLIC_SUPABASE_URL=');
    expect(envExample).toContain('NEXT_PUBLIC_SUPABASE_ANON_KEY=');
    expect(envExample).not.toMatch(/SUPABASE_SERVICE_ROLE\w*=/);
  });
});
