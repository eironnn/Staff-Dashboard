// Phase 3 pure-Supabase read adapter: flag, config, RPC call shape.
// Default (flag unset) must stay NestJS — production behavior unchanged.
import { describe, expect, it, vi } from 'vitest';
import {
  backendFlag,
  fetchSupabaseBootstrap,
  supabaseReadConfig,
  SupabaseReadError,
} from '../lib/supabase-read';

describe('backendFlag', () => {
  it('defaults to nest when unset or unknown', () => {
    expect(backendFlag({})).toBe('nest');
    expect(backendFlag({ CAREPAWS_BACKEND: 'nest' })).toBe('nest');
    expect(backendFlag({ CAREPAWS_BACKEND: 'anything' })).toBe('nest');
  });
  it('supabase only when explicitly set', () => {
    expect(backendFlag({ CAREPAWS_BACKEND: 'supabase' })).toBe('supabase');
  });
});

describe('supabaseReadConfig', () => {
  it('null without url or anon key', () => {
    expect(supabaseReadConfig({})).toBeNull();
    expect(
      supabaseReadConfig({ NEXT_PUBLIC_SUPABASE_URL: 'https://x.supabase.co' }),
    ).toBeNull();
  });
  it('strips trailing slash', () => {
    expect(
      supabaseReadConfig({
        NEXT_PUBLIC_SUPABASE_URL: 'https://x.supabase.co/',
        NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-key',
      }),
    ).toEqual({ url: 'https://x.supabase.co', anonKey: 'anon-key' });
  });
});

describe('fetchSupabaseBootstrap', () => {
  const config = { url: 'https://x.supabase.co', anonKey: 'anon-key' };

  it('posts to the bootstrap RPC with anon key + bearer token', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ staff: [], pets: [] }),
    }));
    const out = await fetchSupabaseBootstrap({
      config,
      accessToken: 'user-jwt',
      fetchImpl,
    });
    expect(out).toEqual({ staff: [], pets: [] });
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://x.supabase.co/rest/v1/rpc/bootstrap',
      {
        method: 'POST',
        headers: {
          apikey: 'anon-key',
          Authorization: 'Bearer user-jwt',
          'Content-Type': 'application/json',
        },
        body: '{}',
      },
    );
  });

  it('throws without config', async () => {
    await expect(
      fetchSupabaseBootstrap({ config: null, accessToken: 't' }),
    ).rejects.toBeInstanceOf(SupabaseReadError);
  });

  it('throws 401 without a session token', async () => {
    await expect(
      fetchSupabaseBootstrap({ config, accessToken: null }),
    ).rejects.toMatchObject({ status: 401 });
  });

  it('throws with status on RPC failure (403 deactivated/no profile)', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: false,
      status: 403,
      json: async () => ({}),
    }));
    await expect(
      fetchSupabaseBootstrap({ config, accessToken: 't', fetchImpl }),
    ).rejects.toMatchObject({ status: 403 });
  });
});
