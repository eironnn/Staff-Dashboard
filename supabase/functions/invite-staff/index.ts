// CarePaws invite-staff Edge Function (Phase 5 — NOT deployed yet).
//
// Parity with the NestJS invite/team flow:
//   * Caller JWT verified, then can('teamManage') checked in Postgres.
//   * Invites can NEVER grant ADMIN or SUPER_ADMIN (any spelling).
//   * One-time invite link + legacy accept token returned once to the
//     admin to copy/share; no email sent; only hashes are stored.
//   * Resend rotates both credentials; revoke deletes legacy + profile
//     + Auth user; deactivate flips status (RPC) and bans the Auth
//     user so refresh/sign-in die; reactivate unbans.
// The service_role key exists ONLY in this function's secrets
// (SUPABASE_SERVICE_ROLE_KEY is injected by the Supabase runtime).
// It must never reach the frontend bundle or chat.
//
// Optional secrets: ALLOWED_ORIGINS (comma-separated CORS allowlist),
// INVITE_REDIRECT_TO (where invite/recovery links land, e.g.
// https://<frontend>/accept-invite — must be in Auth redirect URLs).

import { createClient } from 'jsr:@supabase/supabase-js@2';
import { createHandler } from './handler.ts';

const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

const handler = createHandler({
  // Caller-scoped client: RLS + can() decide; no service_role here.
  createUserClient: (token) =>
    createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    }),
  // Service-role client: Auth admin API + provision_profile only,
  // after the caller has passed JWT + can('teamManage') above.
  createAdminClient: () =>
    createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    }),
  allowedOrigins: Deno.env.get('ALLOWED_ORIGINS'),
  inviteRedirectTo: Deno.env.get('INVITE_REDIRECT_TO'),
  // Code-only logs: no emails, tokens, links, or keys, ever.
  log: (code) => console.error(code),
});

Deno.serve(handler);
