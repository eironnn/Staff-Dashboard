-- CarePaws pure-Supabase foundation (Phase 1 proof — NOT applied live).
-- Profiles linked to Supabase Auth, role helpers, capability check,
-- deny-by-default RLS baseline. See docs/supabase-pure-plan.md.
--
-- Design rules:
--   * anon gets NOTHING. Every table: RLS enabled, no anon policies.
--   * authenticated gets only what a policy explicitly grants.
--   * Business-rule writes go through SECURITY DEFINER RPC functions
--     with pinned search_path; direct table writes stay narrow.
--   * service_role bypasses RLS and must NEVER reach the frontend.

begin;

-- ---------------------------------------------------------------------------
-- Enums (mirror Prisma AccessRole / ClinicalRole)
-- ---------------------------------------------------------------------------
create type public.access_role as enum (
  'SUPER_ADMIN', 'ADMIN', 'DOCTOR', 'STAFF_GROOMER'
);

create type public.clinical_role as enum ('vet', 'groomer', 'staff');

create type public.profile_status as enum ('ACTIVE', 'INVITED', 'DEACTIVATED');

-- ---------------------------------------------------------------------------
-- Profiles: one row per Supabase Auth user. Replaces Prisma "User".
-- Passwords, sessions, refresh rotation, lockout: Supabase Auth owns them.
-- ---------------------------------------------------------------------------
create table public.profiles (
  id            uuid primary key references auth.users (id) on delete cascade,
  email         text not null unique,
  name          text not null,
  access_role   public.access_role not null,
  clinical_role public.clinical_role,
  status        public.profile_status not null default 'INVITED',
  appearance    text check (appearance in ('light', 'dark', 'system')),
  -- Same-database transition: existing Prisma rows reference "User".id
  -- (cuid text). RPCs translate auth.uid() -> profile -> legacy_user_id,
  -- so no existing foreign keys change and NestJS keeps working.
  legacy_user_id text unique,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- Exactly-one invariants, enforced by the database itself (stronger than
-- the NestJS service checks they replace): partial unique indexes make a
-- second ACTIVE/INVITED Admin or Super Admin impossible to insert.
create unique index profiles_one_admin
  on public.profiles ((access_role))
  where access_role = 'ADMIN' and status <> 'DEACTIVATED';

create unique index profiles_one_super_admin
  on public.profiles ((access_role))
  where access_role = 'SUPER_ADMIN' and status <> 'DEACTIVATED';

-- ---------------------------------------------------------------------------
-- Permission overrides (roles editor). Sparse: absent row = matrix default.
-- Only DOCTOR / STAFF_GROOMER consult overrides; ADMIN / SUPER_ADMIN fixed.
-- ---------------------------------------------------------------------------
create table public.permission_overrides (
  capability text not null,
  role       public.access_role not null
             check (role in ('DOCTOR', 'STAFF_GROOMER')),
  allowed    boolean not null,
  updated_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  primary key (capability, role)
);

-- ---------------------------------------------------------------------------
-- Role helpers. SECURITY DEFINER + pinned search_path so RLS policies can
-- read profiles without recursive-RLS loops. STABLE for planner caching.
-- ---------------------------------------------------------------------------
create or replace function public.current_profile()
returns public.profiles
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select p.* from public.profiles p where p.id = auth.uid()
$$;

create or replace function public.current_role()
returns public.access_role
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select p.access_role from public.profiles p
  where p.id = auth.uid() and p.status = 'ACTIVE'
$$;

create or replace function public.is_super_admin()
returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$ select public.current_role() = 'SUPER_ADMIN' $$;

create or replace function public.is_admin_or_super()
returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$ select public.current_role() in ('ADMIN', 'SUPER_ADMIN') $$;

-- ---------------------------------------------------------------------------
-- Capability check: mirrors lib/access.ts PERMISSION_MATRIX (28 cells)
-- + permission_overrides for DOCTOR / STAFF_GROOMER only.
-- Every RLS policy and RPC guard calls public.can('capability').
-- ---------------------------------------------------------------------------
create or replace function public.can(cap text)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  r public.access_role := public.current_role();
  base boolean;
  override boolean;
begin
  if r is null then
    return false; -- no profile / not ACTIVE / anon: deny
  end if;
  if r = 'SUPER_ADMIN' then
    return true; -- full capabilities, overrides never apply
  end if;

  base := case cap
    -- everyone
    when 'overview'          then true
    when 'myWork'            then true
    when 'notifications'     then true
    when 'bookings'          then true
    when 'schedule'          then true
    when 'checkin'           then true
    when 'patients'          then true
    when 'clients'           then true
    when 'inbox'             then true
    when 'ordersAdvance'     then true
    when 'inventoryManage'   then true
    when 'reminders'         then true
    when 'announcements'     then true
    when 'teamView'          then true
    when 'settingsSelf'      then true
    -- admin + doctor
    when 'patientsMedicalEdit' then r in ('ADMIN', 'DOCTOR')
    when 'triageConfirm'       then r in ('ADMIN', 'DOCTOR')
    when 'triageOverride'      then r in ('ADMIN', 'DOCTOR')
    when 'billing'             then r in ('ADMIN', 'DOCTOR')
    when 'inventorySignoff'    then r in ('ADMIN', 'DOCTOR')
    when 'analytics'           then r in ('ADMIN', 'DOCTOR')
    -- admin only (locked cells)
    when 'ordersCancelRefund'  then r = 'ADMIN'
    when 'availabilityOthers'  then r = 'ADMIN'
    when 'teamManage'          then r = 'ADMIN'
    when 'rolesEditor'         then r = 'ADMIN'
    when 'auditLog'            then r = 'ADMIN'
    when 'settingsClinic'      then r = 'ADMIN'
    -- clinical staff only (admin is not clinical staff)
    when 'availabilityOwn'     then r in ('DOCTOR', 'STAFF_GROOMER')
    else false -- unknown capability: deny
  end;

  if r in ('DOCTOR', 'STAFF_GROOMER') then
    select o.allowed into override
    from public.permission_overrides o
    where o.capability = cap and o.role = r;
    if override is not null then
      return override;
    end if;
  end if;

  return base;
end;
$$;

-- ---------------------------------------------------------------------------
-- RLS baseline: deny by default.
-- profiles: staff can see the team directory (teamView); only Admin/Super
-- may manage; nobody may modify the Super Admin row except via the
-- protected RPCs in later migrations; a user may update only own
-- appearance/name through a narrow policy + column grants.
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.permission_overrides enable row level security;

revoke all on public.profiles from anon, authenticated;
revoke all on public.permission_overrides from anon, authenticated;
grant select on public.profiles to authenticated;
grant update (name, appearance) on public.profiles to authenticated;
grant select on public.permission_overrides to authenticated;

create policy profiles_select_team
  on public.profiles for select to authenticated
  using (public.can('teamView'));

create policy profiles_update_self
  on public.profiles for update to authenticated
  using (id = auth.uid() and public.current_role() is not null)
  with check (id = auth.uid());

-- No insert/delete policies: profile creation happens only through the
-- invite Edge Function (service_role) + auth trigger; deactivation is an
-- RPC that flips status, never a delete.

create policy permission_overrides_select
  on public.permission_overrides for select to authenticated
  using (public.current_role() is not null);

-- Writes to permission_overrides only via set_permission_override() RPC
-- (rolesEditor capability) in a later migration. No direct policies.

commit;
