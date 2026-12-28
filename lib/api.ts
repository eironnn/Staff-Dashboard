// Server-side client for the CarePaws NestJS API (Module 7).
// SERVER-ONLY: reads/writes httpOnly token cookies via next/headers.
// All calls happen server-side (RSC + server actions), so the browser
// never talks to the API directly and CORS does not apply to this path.

import { cookies } from 'next/headers';

export const ACCESS_COOKIE = 'cp-access';
export const REFRESH_COOKIE = 'cp-refresh';

export function apiBaseUrl(): string {
  return (
    process.env.CAREPAWS_API_URL ?? 'https://carepaws-api.onrender.com'
  ).replace(/\/$/, '');
}

/** True only in unit tests / explicit local seed dev. Never the default. */
export function seedMode(): boolean {
  return process.env.CAREPAWS_DATA_MODE === 'seed';
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface PublicUserDto {
  id: string;
  email: string;
  name: string;
  role: 'SUPER_ADMIN' | 'ADMIN' | 'DOCTOR' | 'STAFF_GROOMER';
  clinicalRole: string | null;
  status: string;
  initials: string | null;
  photoUrl: string | null;
}

interface AuthSessionDto {
  user: PublicUserDto;
  accessToken: string;
  refreshToken: string;
}

const COOKIE_OPTS = {
  httpOnly: true,
  sameSite: 'lax' as const,
  path: '/',
  secure: process.env.NODE_ENV === 'production',
};

async function setTokenCookies(session: AuthSessionDto): Promise<void> {
  try {
    const jar = await cookies();
    jar.set(ACCESS_COOKIE, session.accessToken, {
      ...COOKIE_OPTS,
      maxAge: 60 * 15,
    });
    jar.set(REFRESH_COOKIE, session.refreshToken, {
      ...COOKIE_OPTS,
      maxAge: 60 * 60 * 24 * 30,
    });
  } catch {
    // RSC render scope: cookies are read-only. The refreshed access token
    // is still used for this request; the next server action / route
    // handler persists the rotation. (Access cookie expiry == JWT expiry,
    // so a stale cookie is simply absent and refresh runs again.)
  }
}

export async function clearTokenCookies(): Promise<void> {
  try {
    const jar = await cookies();
    jar.delete(ACCESS_COOKIE);
    jar.delete(REFRESH_COOKIE);
  } catch {
    /* read-only scope */
  }
}

async function rawFetch(
  path: string,
  init: RequestInit,
  accessToken?: string,
): Promise<Response> {
  return fetch(`${apiBaseUrl()}/api/v1${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      ...init.headers,
    },
    cache: 'no-store',
  });
}

async function parseError(res: Response): Promise<ApiError> {
  let message = `Request failed (${res.status}).`;
  try {
    const body = (await res.json()) as { message?: string | string[] };
    if (Array.isArray(body.message)) message = body.message.join(' ');
    else if (body.message) message = body.message;
  } catch {
    /* non-JSON error body */
  }
  return new ApiError(res.status, message);
}

/** Exchange the refresh cookie for a fresh session (rotation). */
export async function refreshSession(): Promise<AuthSessionDto | null> {
  const jar = await cookies();
  const refreshToken = jar.get(REFRESH_COOKIE)?.value;
  if (!refreshToken) return null;
  const res = await rawFetch('/auth/refresh', {
    method: 'POST',
    body: JSON.stringify({ refreshToken }),
  });
  if (!res.ok) return null;
  const session = (await res.json()) as AuthSessionDto;
  await setTokenCookies(session);
  return session;
}

/** POST a credential exchange that returns a session; sets cookies. */
async function apiSessionPost(
  path: string,
  body: unknown,
): Promise<PublicUserDto> {
  const res = await rawFetch(path, {
    method: 'POST',
    body: JSON.stringify(body),
  });
  if (!res.ok) throw await parseError(res);
  const session = (await res.json()) as AuthSessionDto;
  await setTokenCookies(session);
  return session.user;
}

export async function apiLogin(
  email: string,
  password: string,
  turnstileToken?: string,
  remoteIp?: string,
): Promise<PublicUserDto> {
  return apiSessionPost('/auth/login', {
    email,
    password,
    // Omitted when Turnstile is not configured; the API rejects a
    // missing token only when TURNSTILE_SECRET_KEY is set there.
    ...(turnstileToken ? { turnstileToken } : {}),
    ...(remoteIp ? { remoteIp } : {}),
  });
}

/**
 * Accept a team invite: exchange the one-time token + chosen password
 * for a session (auto-login, same cookies as apiLogin). A bad/expired/
 * reused token throws ApiError with the backend's generic message.
 */
export async function apiAcceptInvite(
  token: string,
  password: string,
): Promise<PublicUserDto> {
  return apiSessionPost('/auth/accept-invite', { token, password });
}

export async function apiLogout(): Promise<void> {
  const jar = await cookies();
  const accessToken = jar.get(ACCESS_COOKIE)?.value;
  const refreshToken = jar.get(REFRESH_COOKIE)?.value;
  try {
    if (accessToken) {
      await rawFetch(
        '/auth/logout',
        { method: 'POST', body: JSON.stringify({ refreshToken }) },
        accessToken,
      );
    }
  } catch {
    /* best-effort server revocation; cookies cleared regardless */
  }
  await clearTokenCookies();
}

/**
 * Authenticated API call. On 401, rotates the refresh token once and
 * retries. Throws ApiError with the backend's message on failure.
 */
export async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const jar = await cookies();
  let accessToken = jar.get(ACCESS_COOKIE)?.value;
  if (!accessToken) {
    const session = await refreshSession();
    accessToken = session?.accessToken;
  }
  if (!accessToken) throw new ApiError(401, 'Session is no longer valid.');

  let res = await rawFetch(path, init, accessToken);
  if (res.status === 401) {
    const session = await refreshSession();
    if (session) res = await rawFetch(path, init, session.accessToken);
  }
  if (!res.ok) throw await parseError(res);
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export const apiGet = <T>(path: string) => apiFetch<T>(path);
export const apiPost = <T>(path: string, body?: unknown) =>
  apiFetch<T>(path, {
    method: 'POST',
    body: body === undefined ? undefined : JSON.stringify(body),
  });
export const apiPatch = <T>(path: string, body: unknown) =>
  apiFetch<T>(path, { method: 'PATCH', body: JSON.stringify(body) });
export const apiPut = <T>(path: string, body: unknown) =>
  apiFetch<T>(path, { method: 'PUT', body: JSON.stringify(body) });
export const apiDelete = <T>(path: string) =>
  apiFetch<T>(path, { method: 'DELETE' });
