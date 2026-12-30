-- CarePaws Phase 2: account provisioning (service_role only).
-- Called by the invite Edge Function / provisioning script after creating
-- the Supabase Auth user. Never callable by anon/authenticated.
-- NOT applied live in this phase.

begin;

create or replace function public.provision_profile(
  p_auth_id uuid,
  p_email text,
  p_name text,
  p_access_role public.access_role,
  p_clinical_role public.clinical_role,
  p_status public.profile_status,
  p_legacy_user_id text
)
returns public.profiles
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  result public.profiles;
begin
  if p_email is null or position('@' in p_email) = 0 then
    raise exception 'invalid email' using errcode = '22023';
  end if;
  -- Exactly-one Admin / at-most-one Super Admin: partial unique indexes
  -- on profiles raise unique_violation here; no service check to bypass.
  insert into public.profiles
    (id, email, name, access_role, clinical_role, status, legacy_user_id)
  values
    (p_auth_id, lower(p_email), p_name, p_access_role, p_clinical_role,
     p_status, p_legacy_user_id)
  on conflict (id) do update
    set email = excluded.email,
        name = excluded.name,
        legacy_user_id = coalesce(excluded.legacy_user_id,
                                  public.profiles.legacy_user_id),
        updated_at = now()
  returning * into result;
  return result;
end $$;

revoke all on function public.provision_profile(
  uuid, text, text, public.access_role, public.clinical_role,
  public.profile_status, text) from public, anon, authenticated;
grant execute on function public.provision_profile(
  uuid, text, text, public.access_role, public.clinical_role,
  public.profile_status, text) to service_role;

-- Activate an invited profile after the user sets their password via the
-- invite/recovery session. Self only; role columns are not touched.
create or replace function public.activate_my_profile()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.profiles
     set status = 'ACTIVE', updated_at = now()
   where id = auth.uid() and status = 'INVITED';
end $$;

revoke all on function public.activate_my_profile() from public, anon;
grant execute on function public.activate_my_profile() to authenticated;

commit;
