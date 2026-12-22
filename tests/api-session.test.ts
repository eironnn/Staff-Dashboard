// tests/api-session.test.ts — Module 7 real login/session client.
// No-cookie visitors must never resolve to Admin; login sets httpOnly
// cookies; a 401 rotates the refresh token once and retries.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const jar = new Map<string, { value: string; opts?: unknown }>();
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => jar.get(name),
    set: (name: string, value: string, opts?: unknown) =>
      jar.set(name, { value, opts }),
    delete: (name: string) => jar.delete(name),
  }),
}));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
}));

process.env.CAREPAWS_DATA_MODE = 'api';

import { apiAcceptInvite, apiGet, apiLogin, ApiError } from '@/lib/api';
import { getCurrentDemoUser, getSessionUser } from '@/lib/session';

const user = {
  id: 'u1', email: 'joanne@carepaws.test', name: 'Joanne Grace Z. Lauder',
  role: 'ADMIN', clinicalRole: null, status: 'ACTIVE', initials: 'JL',
  photoUrl: null,
};

function jsonRes(body: unknown, status = 200) {
  return {
    ok: status < 400,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as Response;
}

beforeEach(() => {
  jar.clear();
  vi.restoreAllMocks();
});

describe('unauthenticated session', () => {
  it('no cookies -> null session, never Admin', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonRes({}, 401)));
    expect(await getSessionUser()).toBeNull();
  });
  it('getCurrentDemoUser redirects to /login', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonRes({}, 401)));
    await expect(getCurrentDemoUser()).rejects.toThrow('NEXT_REDIRECT:/login');
  });
});

describe('login', () => {
  it('sets httpOnly access+refresh cookies', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonRes({ user, accessToken: 'acc', refreshToken: 'ref' }),
      ),
    );
    const dto = await apiLogin('joanne@carepaws.test', 'secret-pass');
    expect(dto.role).toBe('ADMIN');
    expect(jar.get('cp-access')?.value).toBe('acc');
    expect(jar.get('cp-refresh')?.value).toBe('ref');
    expect(
      (jar.get('cp-access')?.opts as { httpOnly: boolean }).httpOnly,
    ).toBe(true);
  });
  it('wrong password -> ApiError with backend message', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonRes({ message: 'Email or password is incorrect.' }, 401),
      ),
    );
    await expect(apiLogin('a@b.test', 'nope')).rejects.toMatchObject({
      status: 401,
      message: 'Email or password is incorrect.',
    } satisfies Partial<ApiError>);
    expect(jar.size).toBe(0);
  });
});

describe('accept invite', () => {
  it('posts token+password and sets httpOnly cookies (auto-login)', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      jsonRes({ user, accessToken: 'acc2', refreshToken: 'ref2' }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const dto = await apiAcceptInvite('fixture-token', 'new-password-1');
    expect(dto.id).toBe(user.id);
    expect(fetchMock.mock.calls[0][0]).toContain('/auth/accept-invite');
    expect(
      JSON.parse(
        (fetchMock.mock.calls[0][1] as RequestInit).body as string,
      ),
    ).toEqual({ token: 'fixture-token', password: 'new-password-1' });
    expect(jar.get('cp-access')?.value).toBe('acc2');
    expect(jar.get('cp-refresh')?.value).toBe('ref2');
    expect(
      (jar.get('cp-access')?.opts as { httpOnly: boolean }).httpOnly,
    ).toBe(true);
  });
  it('bad/expired token -> ApiError with generic backend message, no cookies', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonRes(
          {
            message:
              'This invite link is invalid or has expired. Ask your admin to resend it.',
          },
          401,
        ),
      ),
    );
    await expect(
      apiAcceptInvite('stale-token', 'new-password-1'),
    ).rejects.toMatchObject({ status: 401 });
    expect(jar.size).toBe(0);
  });
});

describe('refresh rotation', () => {
  it('401 -> refresh -> retry succeeds and cookies rotate', async () => {
    jar.set('cp-access', { value: 'old-acc' });
    jar.set('cp-refresh', { value: 'old-ref' });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonRes({ message: 'Unauthorized' }, 401))
      .mockResolvedValueOnce(
        jsonRes({ user, accessToken: 'new-acc', refreshToken: 'new-ref' }),
      )
      .mockResolvedValueOnce(jsonRes(user));
    vi.stubGlobal('fetch', fetchMock);
    const me = await apiGet('/auth/me');
    expect(me).toEqual(user);
    expect(jar.get('cp-access')?.value).toBe('new-acc');
    expect(jar.get('cp-refresh')?.value).toBe('new-ref');
    expect(fetchMock.mock.calls[1][0]).toContain('/auth/refresh');
  });
});
