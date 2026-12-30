# Phase 2 pre-apply checklist (APPLIED LIVE 2026-12-29 ~21:40 +08)

Phase 2 is built and proven locally (137/137 RLS proof tests on real
Postgres via PGlite, applying the actual Prisma migrations first).
Applied live 2026-12-29 at Lester's approval. Bypass verification:
postgres owns all tables, rolbypassrls=true, FORCE RLS off everywhere.
All 3 migrations applied in transactions, tracked in
public.supabase_pure_migrations. Verified after: 46 public tables,
45 with RLS on (_prisma_migrations excluded), 44 policies, can()
present, exactly-one indexes present, anon permission-denied,
row counts unchanged (User 5, Client 6, Pet 6, Appointment 18),
NestJS health 200 / services 401 / login 200.

## 1. Verify Prisma/NestJS bypasses RLS (read-only, Management API)

Enabling RLS is safe for the live NestJS API only if the role in
Render's `DATABASE_URL` owns the tables or has BYPASSRLS, and no table
has FORCE ROW LEVEL SECURITY. Run read-only:

```sql
select rolname, rolbypassrls, rolsuper from pg_roles
 where rolname in ('postgres','authenticator','service_role','anon','authenticated');

select c.relname, c.relrowsecurity, c.relforcerowsecurity,
       pg_get_userbyid(c.relowner) as owner
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relkind = 'r'
 order by c.relname;

select count(*) from public."User"; -- sanity: live rows present
```

Pass criteria: table owner is the role Prisma connects as (expected
`postgres`, which also has BYPASSRLS on Supabase), `relforcerowsecurity`
false everywhere. If the owner differs, STOP — do not apply until the
connection role is understood.

## 2. Order of operations (when Lester approves live apply)

1. Confirm backup branch `backup/nestjs-live-2026-12-29` still points at
   the live NestJS version; confirm live login + health 200.
2. Run §1 checks. Record output.
3. Apply migrations in order, one transaction each, via Management API:
   `20261230000000_foundation_profiles_rls.sql`,
   `20261230010000_phase2_rls_existing_tables.sql`,
   `20261230020000_phase2_provisioning.sql`.
4. Immediately verify NestJS still works: health 200, Admin login,
   one page load with data (bootstrap). If broken → rollback §3.
5. Auth dashboard config per `supabase/config-notes.md` (disable public
   sign-ups, Turnstile captcha secret pasted by Lester, password policy).
6. Deploy invite Edge Function with service_role secret set in
   function secrets only.
7. Provision accounts (Joanne/Doctor/Staff/Ana/Super Admin) per
   config-notes; each person sets password via one-time link.
8. Verify per role: sign in, `can()` spot checks, staff cannot read
   TriageCase/Invoice via PostgREST, anon reads nothing.
9. Leave frontend on NestJS. Cutover is Phase 6, not now.

## 3. Rollback SQL (removes Phase 2 objects, restores pre-Phase-2 state)

```sql
begin;
-- policies + RLS off on existing tables (grants to anon/authenticated
-- were revoked by Phase 2; NestJS owner role never needed them)
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public'
  loop
    execute format('alter table public.%I disable row level security', t);
  end loop;
end $$;
drop policy if exists rls_select_clinicnotification on public."ClinicNotification";
drop policy if exists rls_update_clinicnotification_read on public."ClinicNotification";
drop policy if exists rls_select_leaverequest on public."LeaveRequest";
-- (remaining rls_select_* policies drop with their tables' RLS disable
--  only if dropped explicitly; run the generator in the repo history
--  or drop by pattern:)
do $$
declare p record;
begin
  for p in select policyname, tablename from pg_policies
            where schemaname = 'public' and policyname like 'rls_%'
  loop
    execute format('drop policy if exists %I on public.%I',
                   p.policyname, p.tablename);
  end loop;
end $$;
drop function if exists public.provision_profile(uuid,text,text,public.access_role,public.clinical_role,public.profile_status,text);
drop function if exists public.activate_my_profile();
drop function if exists public.set_permission_override(text,public.access_role,boolean);
drop function if exists public.current_legacy_user_id();
drop function if exists public.legacy_id_for_profile(uuid);
drop function if exists public.can(text);
drop function if exists public.is_admin_or_super();
drop function if exists public.is_super_admin();
drop function if exists public.current_role();
drop function if exists public.current_profile();
drop table if exists public.permission_overrides;
drop table if exists public.profiles;
drop type if exists public.profile_status;
drop type if exists public.clinical_role;
drop type if exists public.access_role;
commit;
```

Note: Auth users created during provisioning remain in `auth.users`
(harmless; delete via dashboard if abandoning the rewrite). Existing
Prisma tables/data are never touched by Phase 2 or its rollback.

## 4. Lester must confirm before live apply

- [x] Approve applying Phase 2 migrations to the live (same) database. (2026-12-29)
- [ ] Super Admin: activate on NestJS now (Render env) or create only in
      Supabase Auth during provisioning? (Plan recommends NestJS now.)
- [ ] Password reset links for the 4–5 accounts (vs bcrypt import).
- [ ] Turnstile secret pasted into Supabase Auth captcha settings by
      Lester himself.
- [ ] Timing: apply during a quiet window; NestJS verification right
      after; rollback SQL above ready.
