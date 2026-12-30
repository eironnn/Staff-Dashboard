# Supabase Auth configuration (Phase 2 — apply at live-apply time only)

Project: existing CarePaws project (Tokyo). Nothing here is applied yet.
Lester pastes secrets in the Supabase dashboard himself — never in chat.

## Auth settings

- Email/password provider: enabled. **Disable public sign-ups**
  (Authentication → Providers → Email → "Allow new users to sign up" OFF).
  Accounts are created only by the invite Edge Function / provisioning.
- Confirm email: OFF for invite flow (admin shares the one-time link;
  same UX as the NestJS invite). Invite/recovery links expire per
  Auth settings — set link expiry to 7 days to match current parity
  if the plan allows; otherwise document the actual value.
- Password policy: minimum 12 characters for Super Admin parity;
  require letters + digits at minimum.
- Sessions: default JWT expiry (1h) + refresh rotation. Frontend uses
  `@supabase/ssr` cookies; no-cookie → `/login` (unchanged behavior).

## Turnstile captcha

- Authentication → Settings → Bot and Abuse Protection → enable
  CAPTCHA, provider **Cloudflare Turnstile**.
- Site key: same public key already in Vercel
  (`NEXT_PUBLIC_TURNSTILE_SITE_KEY`). Secret key: Lester pastes the
  existing Turnstile secret into the Supabase dashboard field.
  (It stays in Render too until NestJS retires.)
- Frontend passes `captchaToken` on `signInWithPassword`; Auth verifies
  server-side and fails closed, same as today's NestJS check.
- Add the Supabase project domain to the Cloudflare widget hostnames
  if verification requires it; verify with a token-less sign-in attempt
  (must be rejected) before cutover.

## Rate limits / lockout parity

- NestJS today: 10 failed logins / 15 min per email+IP + 10/min throttle.
- Supabase Auth: built-in rate limits per IP for sign-in/token endpoints
  (configurable in Authentication → Rate Limits on paid plans; free tier
  defaults apply). Semantics differ slightly — documented in plan §10.
- Accept-invite equivalent (password set via invite link) is token-bound
  and single-use; no captcha, same as today.

## Keys

- `anon` key: frontend only, RLS decides everything.
- `service_role` key: Edge Function secrets + provisioning script env
  only. Never in the frontend, repo, or chat.

## Account provisioning (one-time, at live apply)

Script design (run by Lester/Muse with service_role in env, values
never printed): for Joanne (Admin), Doctor, Staff, Ana (INVITED
groomer), and Super Admin (email from Lester's Render env choice):

1. `auth.admin.generateLink({ type: 'invite', email })` per person —
   creates the Auth user, returns one-time set-password link.
2. `provision_profile(...)` with the person's role and
   `legacy_user_id` = existing `"User".id`, so appointments/audit/
   notifications keep pointing at the same identity.
3. Lester shares each link privately; each person sets a password;
   `activate_my_profile()` flips INVITED → ACTIVE (Ana stays INVITED
   until she accepts, matching today).
4. Super Admin profile is created ACTIVE only after Lester sets the
   password through his link; partial unique index prevents a second.
5. Verify: sign in as each role, check `can()` matrix + team directory,
   confirm NestJS login still works in parallel (rollback intact).

No bcrypt hash import: reset-link route chosen in plan §5/§11.

**Lester decision 2026-12-30:** Super Admin keeps the same email and
password as Render (`superadmin@example.com`; password only in Render
env, never in chat). He sets that same password himself via the
one-time reset/invite link, the Auth dashboard, or
`SUPER_ADMIN_PASSWORD` in his local shell when running
`scripts/provision-supabase-accounts.mjs --apply`. Same optional
env-password continuity for seed accounts (`SEED_*_PASSWORD`).
Also required at cutover: **require current password ON** in Auth
settings, or change-password loses NestJS parity. Full sequence:
docs/supabase-pure-phase6-cutover.md.
