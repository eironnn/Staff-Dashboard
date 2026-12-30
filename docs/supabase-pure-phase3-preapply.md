# Phase 3 live-apply checklist — bootstrap() read path

Status: **APPLIED LIVE 2026-12-29** at Lester's approval.
Pre-checks: Phase 2 present (profiles, can(), 3 tracking rows),
bootstrap absent, counts User 5 / Client 6 / Pet 6 / Appointment 18.
Applied in one transaction, recorded as 4th row in
`public.supabase_pure_migrations`. Verified after: all 4 functions
exist; `has_function_privilege` anon=false, authenticated=true
(anon role call denied 42501); counts unchanged; NestJS health 200,
`/services` 401, frontend login 200. Frontend flag remains unset.
Migration: `supabase/migrations/20261230030000_phase3_bootstrap.sql`
Proof: `node supabase/tests/phase3-bootstrap.test.mjs` → 69/69
(needs `npm install --no-save @electric-sql/pglite` first).

## What it adds (additive only)

- `public.bootstrap()` — one-request hydration aggregate, exact
  NestJS `GET /bootstrap` shape (34 keys) and capability gating.
- `public.pet_record(text)`, `public.thread_detail(text)`,
  `public.staff_availability(text)` — former fan-out endpoints.
- Internal helpers `_pet_record_json`, `_thread_json`, `_batch_json`,
  `_manila_today` (revoked from anon/authenticated).
- No table changes, no data changes, RLS policies unchanged.
  NestJS/Prisma (table owner, bypasses RLS) unaffected.

## Before applying

1. Phase 2 already live (RLS on 45 tables, verified 2026-12-29). ✅
2. Read-only sanity via Management API SQL endpoint:
   - `select proname from pg_proc where pronamespace='public'::regnamespace and proname in ('bootstrap','can','current_role');`
     → `can`/`current_role` present, `bootstrap` absent.
   - Row counts snapshot (User/Client/Pet/Appointment) for after-compare.
3. Lester approves applying to the same live DB.

## Apply

Same route as Phase 2: Management API
`POST https://api.supabase.com/v1/projects/lxhwaeehwvwwadsvfblg/database/query`
with the migration SQL in one transaction (file already wraps
`begin; … commit;`). Record in `public.supabase_pure_migrations`
(name `20261230030000_phase3_bootstrap`) like Phase 2.

## Verify after

- Functions exist; `bootstrap` execute granted to `authenticated`,
  revoked from `anon`/`public`:
  `select has_function_privilege('anon','public.bootstrap()','execute'), has_function_privilege('authenticated','public.bootstrap()','execute');`
  → `false, true`.
- Anon call denied; a provisioned profile's call returns the 34 keys
  with role-appropriate emptiness (staff: triage/invoices `[]`).
- Row counts unchanged. NestJS health 200, `/services` 401,
  frontend login 200.
- Frontend flag stays **unset** (NestJS reads) until Supabase Auth
  login exists (Phase 5) — `CAREPAWS_BACKEND=supabase` before then
  falls back to NestJS with a server warning, by design.

## Rollback

```sql
begin;
drop function if exists public.bootstrap();
drop function if exists public.pet_record(text);
drop function if exists public.thread_detail(text);
drop function if exists public.staff_availability(text);
drop function if exists public._thread_json(public."Thread", boolean);
drop function if exists public._pet_record_json(text);
drop function if exists public._batch_json(public."ProductBatch");
drop function if exists public._manila_today();
delete from public.supabase_pure_migrations
 where name = '20261230030000_phase3_bootstrap';
commit;
```

## Known parity notes

- NestJS payload has **34 keys** (plan/task said 35 collections —
  counted from `BootstrapService.bootstrap()` return object).
- `permissions.overrides` reads the Phase 2 `permission_overrides`
  table; NestJS read `ClinicSettings.permissionOverrides` JSON.
  Same output shape; Phase 4/5 must keep one source of truth
  (roles-editor write RPC already targets the table).
- Notification prefs + profile still read the legacy `User` row
  (transition store); profiles table takes over at login swap.
- Timestamps serialize as `+00:00` ISO (Postgres jsonb) vs NestJS
  `Z` — frontend mappers parse both.
