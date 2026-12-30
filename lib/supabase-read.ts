// Pure-Supabase read path (Phase 3): hydration via the bootstrap() RPC
// instead of NestJS GET /bootstrap. Behind CAREPAWS_BACKEND=supabase;
// unset/anything else = NestJS (production default, zero behavior
// change). lib/remote.ts passes a refresh-ensured access token
// (lib/supabase-auth.ts); the cookie read below is the fallback for
// direct callers.
//
// No @supabase/supabase-js dependency: one server-side fetch to the
// PostgREST RPC endpoint is all the read path needs. The anon key is
// public by design — RLS + the RPC's capability checks protect data;
// the caller's Supabase Auth access token (httpOnly cookie, set by the
// Phase 5 login swap) identifies the profile. service_role NEVER here.
//
// SERVER-ONLY.

import { cookies } from 'next/headers';

export const SUPABASE_ACCESS_COOKIE = 'cp-supabase-access';

export type BackendFlag = 'nest' | 'supabase';

export function backendFlag(
  env: Record<string, string | undefined> = process.env,
): BackendFlag {
  return env.CAREPAWS_BACKEND === 'supabase' ? 'supabase' : 'nest';
}

export interface SupabaseReadConfig {
  url: string;
  anonKey: string;
}

export function supabaseReadConfig(
  env: Record<string, string | undefined> = process.env,
): SupabaseReadConfig | null {
  const url = env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, '');
  const anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) return null;
  return { url, anonKey };
}

export class SupabaseReadError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = 'SupabaseReadError';
  }
}

type FetchLike = (
  input: string,
  init: { method: string; headers: Record<string, string>; body: string },
) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

/**
 * Call public.bootstrap() over PostgREST. Throws SupabaseReadError on
 * missing config/token or a non-200 (caller decides fallback).
 */
export async function fetchSupabaseBootstrap<T>(deps?: {
  config?: SupabaseReadConfig | null;
  accessToken?: string | null;
  fetchImpl?: FetchLike;
}): Promise<T> {
  const config = deps?.config ?? supabaseReadConfig();
  if (!config) {
    throw new SupabaseReadError(
      0,
      'Supabase read path not configured (NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY).',
    );
  }
  let accessToken = deps?.accessToken;
  if (accessToken === undefined) {
    const jar = await cookies();
    accessToken = jar.get(SUPABASE_ACCESS_COOKIE)?.value ?? null;
  }
  if (!accessToken) {
    throw new SupabaseReadError(401, 'No Supabase session token.');
  }
  const doFetch = deps?.fetchImpl ?? (fetch as unknown as FetchLike);
  const res = await doFetch(`${config.url}/rest/v1/rpc/bootstrap`, {
    method: 'POST',
    headers: {
      apikey: config.anonKey,
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: '{}',
  });
  if (!res.ok) {
    throw new SupabaseReadError(
      res.status,
      `Supabase bootstrap failed (${res.status}).`,
    );
  }
  return (await res.json()) as T;
}
