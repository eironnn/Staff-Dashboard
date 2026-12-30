# CarePaws Edge Functions (Phase 5 — built locally, NOT deployed)

## invite-staff

Team invite lifecycle + session ban, the only place `service_role`
is used at runtime. Caller JWT is verified, then `can('teamManage')`
is checked in Postgres before anything else happens.

`POST /functions/v1/invite-staff` with `Authorization: Bearer <JWT>`:

| action | body | result |
| --- | --- | --- |
| `invite` (default) | `{name, email, accessRole, clinicalRole?}` | 201 `{id, profileId, legacyUserId, name, email, accessRole, role, clinicalRole, status:'INVITED', inviteLink, inviteToken, inviteExpiresAt}` |
| `resend` | `{id}` | 200 same invite shape; both credentials rotated |
| `revoke` | `{id}` | 200 `{ok:true, authCleanup:'done'\|'pending'\|'not-needed'}` |
| `deactivate` | `{id}` | 200 `{ok:true, status:'DEACTIVATED', sessionBan:'applied'\|'pending'\|'not-needed', member?}` |
| `reactivate` | `{id}` | 200 `{ok:true, status:'ACTIVE', sessionBan:'lifted'\|'pending'\|'not-needed', member?}` |

`id` is the legacy `"User".id` or the profile uuid. Errors are
`{error, code}` with generic messages (no DB/Auth internals).

Rules (NestJS parity):

- Invites can **never** grant ADMIN or SUPER_ADMIN — every spelling
  (`ADMIN`, `superAdmin`, `super-admin`, `Super Admin`, …) in either
  role field is refused before anything is created. Doctor =
  `vet`/`DOCTOR`, Staff & Groomer = `staffGroomer`/`STAFF_GROOMER`
  (+ `groomer` alias), clinical combos as in `resolveInviteRole`.
- Invite is dual-record during transition: `create_invite_record`
  mints the legacy INVITED row + SHA-256-hashed one-time token
  (7 days, audit + pending notification), `generateLink` creates the
  Supabase Auth user + one-time invite link, `provision_profile`
  links profile → legacy id. Plaintext token/link return exactly
  once, are never logged; only hashes are stored. Partial failure
  rolls back the Auth user and/or legacy row.
- Resend: fresh Auth link (`recovery` for an existing Auth user,
  `invite` + profile creation for a legacy-only invite like Ana
  pre-provisioning) and legacy token rotation — old links die.
- Revoke: RPC deletes legacy + profile (audit + notification
  retract), then the Auth user is deleted. `authCleanup:'pending'`
  still means access is dead (no profile ⇒ `can()` false).
- Deactivate: RPC flips legacy + profile status first (audit,
  notification, legacy refresh revoke; `can()` denies immediately),
  then Auth admin ban (`876000h`) kills sign-in/refresh. The issued
  JWT (≤1h) is denied by RLS/`can()` meanwhile. `sessionBan:'pending'`
  is retryable: calling deactivate again re-applies only the ban.
  Reactivate mirrors with unban (`ban_duration:'none'`).
- Super Admin can never be deactivated/reactivated/revoked here;
  the single Admin only by the Super Admin. INVITED members must be
  revoked/resent, not deactivated/reactivated.
- CORS: set `ALLOWED_ORIGINS` (comma-separated) to echo only listed
  origins; unset allows `*` (bearer-token auth, no cookies).
  `INVITE_REDIRECT_TO` sets where invite/recovery links land and
  must be in the Supabase Auth redirect URL allowlist.

## Account provisioning

`scripts/provision-supabase-accounts.mjs` — dry-run by default
(prints plan, zero network). `--apply --confirm=carepaws-live` with
`SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` in env creates Auth
users + profiles for Joanne (single ADMIN), Doctor, Staff, Ana
(INVITED groomer), Super Admin, linked to legacy `"User"` rows by
email, with exactly-one guards checked before any write.

**Super Admin password (Lester's decision):** same email/password as
Render — `superadmin@example.com`, password only in Render env,
never in chat. Lester sets that same password himself either via
`SUPER_ADMIN_PASSWORD` in his local shell at run time (read from
env, never printed) or through the one-time invite/reset link /
Supabase Auth dashboard. Same optional env-password path for seed
accounts (`SEED_ADMIN_PASSWORD` etc.); otherwise each person gets a
one-time link, profile INVITED until `activate_my_profile()` after
they set a password. Ana always stays INVITED via link.

## Manual steps for Lester (at deploy time, not done by this slice)

1. Supabase dashboard → Auth: disable public sign-ups, paste
   Turnstile secret, set password policy + link expiry, add the
   frontend accept-invite URL to redirect URLs (see
   `supabase/config-notes.md`).
2. Deploy: `supabase functions deploy invite-staff` and set secrets
   `ALLOWED_ORIGINS`, `INVITE_REDIRECT_TO` (service_role/anon/URL
   are injected by the runtime).
3. Run the provisioning script dry-run, review, then `--apply`
   with the service key + (optionally) `SUPER_ADMIN_PASSWORD` /
   seed passwords in his local env only. Share the printed
   one-time links privately; treat that stdout as secret.
4. Verify sign-in per role + `can()` matrix; confirm NestJS login
   still works in parallel (rollback intact).

## Tests

```
node --test supabase/functions/invite-staff/invite-staff.test.mjs \
            scripts/provision-supabase-accounts.test.mjs
```
