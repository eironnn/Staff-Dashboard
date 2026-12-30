# CarePaws pure Supabase — Phase 6 cutover checklist

Status: Phase 5 built + proven locally 2026-12-30; Phase 5 migration
**applied live 2026-12-30** at Lester approval and verified (8 rows in
`supabase_pure_migrations`, 22 rate-limit wrappers, anon denied, counts
unchanged, RLS 46/47 with only `_prisma_migrations` excluded, NestJS
health 200 / services 401 / login 200).
Phase 6 progress 2026-12-30: Auth config verified via Management API
(sign-ups disabled, Turnstile CAPTCHA on with secret set, both
`/accept-invite` redirect URLs, password min 12, Site URL
`https://carepaws-gules.vercel.app`, OTP 3600s/6 digits;
**require-current-password still OFF** — Lester to enable).
Invite Edge Function **deployed live** (`invite-staff` ACTIVE,
verify_jwt on, secrets `ALLOWED_ORIGINS` + `INVITE_REDIRECT_TO` set,
unauthenticated call 401). Provisioning **APPLIED 2026-12-30** at
Lester approval: 5 profiles (1 SUPER_ADMIN `superadmin@example.com`,
1 ADMIN Joanne, Doctor, Staff, Ana groomer — all INVITED, all linked
to legacy User rows, exactly-one intact, old Oct demo Auth users
untouched). One-time set-password links captured to a local
chmod-600 file only (never committed/chat); Lester sets his same
Render password via his link. A grants gap surfaced and was fixed
live first (`20261230060000_phase6_provisioning_grants.sql`, ledger
9 rows: service_role schema usage + SELECT `User`/profiles + INSERT
`AuditEntry`). NestJS health/login 200 after.
Remaining steps below are not done yet. Production still runs NestJS
(`CAREPAWS_BACKEND` unset).
Backup branch `backup/nestjs-live-2026-12-29` is the frozen way back.

## Lester manual steps (in order)

1. ~~Apply Phase 5 migration~~ **DONE 2026-12-30**:
   `supabase/migrations/20261230050000_phase5_security_parity.sql`
   (rate limiting, prefs-to-profiles, bootstrap profiles-primary),
   applied in one transaction and recorded in
   `public.supabase_pure_migrations`; NestJS verified unaffected,
   dual-write kept for rollback.
2. **Supabase Auth settings** — mostly **DONE 2026-12-30**, verified
   via Management API; only require-current-password still OFF:
   - Disable public sign-ups.
   - Enable Turnstile CAPTCHA, paste the existing Turnstile secret.
   - Password policy min 12; **require current password ON** (change-
     password parity); invite/recovery link expiry 7 days if plan allows.
   - Redirect URL allowlist: production `/accept-invite`.
   - Review Auth rate limits.
3. **Deploy invite Edge Function** — **DONE 2026-12-30** via
   Management API (`invite-staff` ACTIVE, verify_jwt on, secrets
   `ALLOWED_ORIGINS` + `INVITE_REDIRECT_TO` set, unauthenticated
   call 401). Still to do: verify with a throwaway account
   (link shape, ban/unban, rollback).
4. **Provision accounts** — **DONE 2026-12-30** (dry-run, then apply;
   5 INVITED profiles linked to legacy rows, links in local
   chmod-600 file only):
   `node scripts/provision-supabase-accounts.mjs` (dry-run, no writes),
   then `--apply --confirm=carepaws-live` with `SUPABASE_URL` +
   `SUPABASE_SERVICE_ROLE_KEY` in local env only.
   - Super Admin: `superadmin@example.com`, same password as Render —
     Lester sets it via `SUPER_ADMIN_PASSWORD` in his local shell at run
     time or via the one-time link/Auth dashboard. Never in chat.
   - Seed accounts: same optional env-password continuity, else links.
   - Share one-time links privately; treat stdout as secret.
5. **Vercel env**: `NEXT_PUBLIC_SUPABASE_URL`,
   `NEXT_PUBLIC_SUPABASE_ANON_KEY` (public by design). Do NOT set
   `CAREPAWS_BACKEND` yet. Deploy frontend (flag off = NestJS, verify).
6. **Pre-flip verification**: token-less Supabase sign-in rejected
   (Turnstile), each role signs in on a preview with flag on, `can()`
   matrix spot-checks, create appointment/order/triage, undo, invite
   accept, deactivate ban. NestJS login still works in parallel.
7. **Flip**: set `CAREPAWS_BACKEND=supabase` in Vercel production,
   redeploy, smoke test all roles + key flows, watch errors.
8. **Soak**: keep Render + NestJS running; keep-warm can retarget to
   Supabase REST health. Rollback = unset flag + redeploy (data is the
   same database; dual-write keeps legacy prefs current).
9. **Retire** (only after soak + Lester decision): stop Render service,
   archive `backend/` in repo for thesis record, update manuscript
   stack narrative, rotate any transition secrets.

## Known residuals at cutover

- Failed-attempt RPC rate limiting not counted (successful creation
  bounded 30/min, auth-adjacent 10/min); Auth rate limits cover login.
- RSC refresh rotation cannot persist cookies during render; Supabase
  reuse interval mitigates. Middleware refresh is a future hardening.
- GoTrue behaviors (recovery link supersession, ban durations) verified
  only at step 3 throwaway test — do not skip it.

## Step 2 preview deploy — done 2026-12-30

- Branch `feat/supabase-pure` pushed to GitHub as remote `5cf86d3`
  (single squashed commit on `feat/backend-phase-1` head `b14d05f`,
  tree verified identical to local HEAD `48fd3b6`).
- Vercel PREVIEW env, branch-scoped to `feat/supabase-pure` only:
  `CAREPAWS_BACKEND=supabase`, `NEXT_PUBLIC_SUPABASE_URL`,
  `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY`.
  Production has no `CAREPAWS_BACKEND` — still NestJS.
- Preview READY: https://carepaws-git-feat-supabase-pure-gm-60a5.vercel.app
  (deployment `dpl_HSZfE3QKXu1qF4sH6MVqhgZy4u9d`, redeployed after env
  set). Login 200 with Turnstile; client bundle has no `service_role`.
- Provisioning links originally pointed at the production domain as raw
  Supabase `action_link`s; swapping the host dropped the token
  ("Invite link incomplete", 2026-12-30). Fixed same day: preview
  `/accept-invite` added to the Auth redirect allowlist (production
  entries, sign-ups-off, and Turnstile CAPTCHA preserved), and fresh
  one-time `token_hash` + `type=recovery` links for all 5 accounts
  regenerated directly on the preview domain
  (`.local-tools/provision-links-preview.txt`, chmod 600, gitignored).
  Open as-is — no domain swap. Accept sets the password and flips the
  profile INVITED -> ACTIVE via `activate_my_profile()`.
- Next: Lester sets passwords via links, per-role verification on
  preview, then production flag flip (step 7).
