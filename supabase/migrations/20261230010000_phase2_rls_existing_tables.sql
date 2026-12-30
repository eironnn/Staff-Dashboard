-- CarePaws Phase 2: identity bridge + RLS enablement on existing tables.
-- Additive only. NOT applied live in this phase. NestJS/Prisma connects as
-- table owner and bypasses RLS (no FORCE RLS) — verify before live apply
-- (docs/supabase-pure-phase2-preapply.md).
-- Writes: NO direct insert/update/delete policies on existing tables.
-- All writes go through SECURITY DEFINER RPCs (Phase 4) or NestJS during
-- transition. Select policies mirror docs/supabase-pure-plan.md section 4.

begin;

-- Identity bridge helpers -------------------------------------------------
create or replace function public.current_legacy_user_id()
returns text language sql stable security definer
set search_path = public, pg_temp
as $$ select p.legacy_user_id from public.profiles p
      where p.id = auth.uid() and p.status = 'ACTIVE' $$;

create or replace function public.legacy_id_for_profile(pid uuid)
returns text language sql stable security definer
set search_path = public, pg_temp
as $$ select p.legacy_user_id from public.profiles p where p.id = pid $$;

-- Roles-editor write path (only direct-write RPC in Phase 2) ---------------
create or replace function public.set_permission_override(
  cap text, target_role public.access_role, allowed_value boolean)
returns void language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  if not public.can('rolesEditor') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if target_role not in ('DOCTOR','STAFF_GROOMER') then
    raise exception 'overrides apply to DOCTOR/STAFF_GROOMER only' using errcode='22023';
  end if;
  if cap in ('teamManage','rolesEditor','auditLog','settingsClinic','availabilityOthers') then
    raise exception 'admin-only capability is locked' using errcode='22023';
  end if;
  if target_role = 'STAFF_GROOMER' and cap in
     ('triageConfirm','triageOverride','patientsMedicalEdit','inventorySignoff') then
    raise exception 'clinical-authority capability is locked for staff' using errcode='22023';
  end if;
  if allowed_value is null then
    delete from public.permission_overrides
     where capability = cap and role = target_role;
  else
    insert into public.permission_overrides (capability, role, allowed, updated_by)
    values (cap, target_role, allowed_value, auth.uid())
    on conflict (capability, role)
    do update set allowed = excluded.allowed,
                  updated_by = excluded.updated_by, updated_at = now();
  end if;
end $$;
revoke all on function public.set_permission_override(text, public.access_role, boolean)
  from public, anon;
grant execute on function public.set_permission_override(text, public.access_role, boolean)
  to authenticated;

-- Existing tables: enable RLS, revoke everything, grant select only ------

alter table public."Client" enable row level security;
revoke all on public."Client" from anon, authenticated;
grant select on public."Client" to authenticated;
create policy rls_select_client on public."Client" for select to authenticated
  using (public.can('clients'));

alter table public."Pet" enable row level security;
revoke all on public."Pet" from anon, authenticated;
grant select on public."Pet" to authenticated;
create policy rls_select_pet on public."Pet" for select to authenticated
  using (public.can('patients'));

alter table public."VisitNote" enable row level security;
revoke all on public."VisitNote" from anon, authenticated;
grant select on public."VisitNote" to authenticated;
create policy rls_select_visitnote on public."VisitNote" for select to authenticated
  using (public.can('patients'));

alter table public."Vaccination" enable row level security;
revoke all on public."Vaccination" from anon, authenticated;
grant select on public."Vaccination" to authenticated;
create policy rls_select_vaccination on public."Vaccination" for select to authenticated
  using (public.can('patients'));

alter table public."LabResult" enable row level security;
revoke all on public."LabResult" from anon, authenticated;
grant select on public."LabResult" to authenticated;
create policy rls_select_labresult on public."LabResult" for select to authenticated
  using (public.can('patients'));

alter table public."Prescription" enable row level security;
revoke all on public."Prescription" from anon, authenticated;
grant select on public."Prescription" to authenticated;
create policy rls_select_prescription on public."Prescription" for select to authenticated
  using (public.can('patients'));

alter table public."WeightEntry" enable row level security;
revoke all on public."WeightEntry" from anon, authenticated;
grant select on public."WeightEntry" to authenticated;
create policy rls_select_weightentry on public."WeightEntry" for select to authenticated
  using (public.can('patients'));

alter table public."AllergyFlag" enable row level security;
revoke all on public."AllergyFlag" from anon, authenticated;
grant select on public."AllergyFlag" to authenticated;
create policy rls_select_allergyflag on public."AllergyFlag" for select to authenticated
  using (public.can('patients'));

alter table public."TimelineEntry" enable row level security;
revoke all on public."TimelineEntry" from anon, authenticated;
grant select on public."TimelineEntry" to authenticated;
create policy rls_select_timelineentry on public."TimelineEntry" for select to authenticated
  using (public.can('patients'));

alter table public."Service" enable row level security;
revoke all on public."Service" from anon, authenticated;
grant select on public."Service" to authenticated;
create policy rls_select_service on public."Service" for select to authenticated
  using (public.current_role() is not null);

alter table public."PromoCode" enable row level security;
revoke all on public."PromoCode" from anon, authenticated;
grant select on public."PromoCode" to authenticated;
create policy rls_select_promocode on public."PromoCode" for select to authenticated
  using (public.can('billing'));

alter table public."PromoRedemption" enable row level security;
revoke all on public."PromoRedemption" from anon, authenticated;
grant select on public."PromoRedemption" to authenticated;
create policy rls_select_promoredemption on public."PromoRedemption" for select to authenticated
  using (public.can('billing'));

alter table public."Appointment" enable row level security;
revoke all on public."Appointment" from anon, authenticated;
grant select on public."Appointment" to authenticated;
create policy rls_select_appointment on public."Appointment" for select to authenticated
  using (public.can('bookings'));

alter table public."WaitingEntry" enable row level security;
revoke all on public."WaitingEntry" from anon, authenticated;
grant select on public."WaitingEntry" to authenticated;
create policy rls_select_waitingentry on public."WaitingEntry" for select to authenticated
  using (public.can('checkin'));

alter table public."WaitlistEntry" enable row level security;
revoke all on public."WaitlistEntry" from anon, authenticated;
grant select on public."WaitlistEntry" to authenticated;
create policy rls_select_waitlistentry on public."WaitlistEntry" for select to authenticated
  using (public.can('bookings'));

alter table public."StaffAvailability" enable row level security;
revoke all on public."StaffAvailability" from anon, authenticated;
grant select on public."StaffAvailability" to authenticated;
create policy rls_select_staffavailability on public."StaffAvailability" for select to authenticated
  using (public.can('schedule'));

alter table public."RecurringRule" enable row level security;
revoke all on public."RecurringRule" from anon, authenticated;
grant select on public."RecurringRule" to authenticated;
create policy rls_select_recurringrule on public."RecurringRule" for select to authenticated
  using (public.can('bookings'));

alter table public."Invoice" enable row level security;
revoke all on public."Invoice" from anon, authenticated;
grant select on public."Invoice" to authenticated;
create policy rls_select_invoice on public."Invoice" for select to authenticated
  using (public.can('billing'));

alter table public."Reminder" enable row level security;
revoke all on public."Reminder" from anon, authenticated;
grant select on public."Reminder" to authenticated;
create policy rls_select_reminder on public."Reminder" for select to authenticated
  using (public.can('reminders'));

alter table public."TriageCase" enable row level security;
revoke all on public."TriageCase" from anon, authenticated;
grant select on public."TriageCase" to authenticated;
create policy rls_select_triagecase on public."TriageCase" for select to authenticated
  using (public.can('triageConfirm'));

alter table public."Thread" enable row level security;
revoke all on public."Thread" from anon, authenticated;
grant select on public."Thread" to authenticated;
create policy rls_select_thread on public."Thread" for select to authenticated
  using (public.can('inbox'));

alter table public."ThreadMessage" enable row level security;
revoke all on public."ThreadMessage" from anon, authenticated;
grant select on public."ThreadMessage" to authenticated;
create policy rls_select_threadmessage on public."ThreadMessage" for select to authenticated
  using (public.can('inbox'));

alter table public."Product" enable row level security;
revoke all on public."Product" from anon, authenticated;
grant select on public."Product" to authenticated;
create policy rls_select_product on public."Product" for select to authenticated
  using (public.can('inventoryManage'));

alter table public."ProductBatch" enable row level security;
revoke all on public."ProductBatch" from anon, authenticated;
grant select on public."ProductBatch" to authenticated;
create policy rls_select_productbatch on public."ProductBatch" for select to authenticated
  using (public.can('inventoryManage'));

alter table public."Supplier" enable row level security;
revoke all on public."Supplier" from anon, authenticated;
grant select on public."Supplier" to authenticated;
create policy rls_select_supplier on public."Supplier" for select to authenticated
  using (public.can('inventoryManage'));

alter table public."SupplierProduct" enable row level security;
revoke all on public."SupplierProduct" from anon, authenticated;
grant select on public."SupplierProduct" to authenticated;
create policy rls_select_supplierproduct on public."SupplierProduct" for select to authenticated
  using (public.can('inventoryManage'));

alter table public."PurchaseOrder" enable row level security;
revoke all on public."PurchaseOrder" from anon, authenticated;
grant select on public."PurchaseOrder" to authenticated;
create policy rls_select_purchaseorder on public."PurchaseOrder" for select to authenticated
  using (public.can('inventoryManage'));

alter table public."PurchaseOrderLine" enable row level security;
revoke all on public."PurchaseOrderLine" from anon, authenticated;
grant select on public."PurchaseOrderLine" to authenticated;
create policy rls_select_purchaseorderline on public."PurchaseOrderLine" for select to authenticated
  using (public.can('inventoryManage'));

alter table public."Order" enable row level security;
revoke all on public."Order" from anon, authenticated;
grant select on public."Order" to authenticated;
create policy rls_select_order on public."Order" for select to authenticated
  using (public.can('ordersAdvance'));

alter table public."OrderLine" enable row level security;
revoke all on public."OrderLine" from anon, authenticated;
grant select on public."OrderLine" to authenticated;
create policy rls_select_orderline on public."OrderLine" for select to authenticated
  using (public.can('ordersAdvance'));

alter table public."Refund" enable row level security;
revoke all on public."Refund" from anon, authenticated;
grant select on public."Refund" to authenticated;
create policy rls_select_refund on public."Refund" for select to authenticated
  using (public.can('billing'));

alter table public."DayClose" enable row level security;
revoke all on public."DayClose" from anon, authenticated;
grant select on public."DayClose" to authenticated;
create policy rls_select_dayclose on public."DayClose" for select to authenticated
  using (public.can('billing'));

alter table public."Announcement" enable row level security;
revoke all on public."Announcement" from anon, authenticated;
grant select on public."Announcement" to authenticated;
create policy rls_select_announcement on public."Announcement" for select to authenticated
  using (public.current_role() is not null);

alter table public."MessageTemplate" enable row level security;
revoke all on public."MessageTemplate" from anon, authenticated;
grant select on public."MessageTemplate" to authenticated;
create policy rls_select_messagetemplate on public."MessageTemplate" for select to authenticated
  using (public.can('reminders'));

alter table public."Feedback" enable row level security;
revoke all on public."Feedback" from anon, authenticated;
grant select on public."Feedback" to authenticated;
create policy rls_select_feedback on public."Feedback" for select to authenticated
  using (public.can('auditLog'));

alter table public."Branch" enable row level security;
revoke all on public."Branch" from anon, authenticated;
grant select on public."Branch" to authenticated;
create policy rls_select_branch on public."Branch" for select to authenticated
  using (public.current_role() is not null);

alter table public."ClinicSettings" enable row level security;
revoke all on public."ClinicSettings" from anon, authenticated;
grant select on public."ClinicSettings" to authenticated;
create policy rls_select_clinicsettings on public."ClinicSettings" for select to authenticated
  using (public.current_role() is not null);

alter table public."AuditEntry" enable row level security;
revoke all on public."AuditEntry" from anon, authenticated;
grant select on public."AuditEntry" to authenticated;
create policy rls_select_auditentry on public."AuditEntry" for select to authenticated
  using (public.can('auditLog'));

-- User: NestJS/Auth-internal during transition. No grants, no policies.
alter table public."User" enable row level security;
revoke all on public."User" from anon, authenticated;

-- RefreshToken: NestJS/Auth-internal during transition. No grants, no policies.
alter table public."RefreshToken" enable row level security;
revoke all on public."RefreshToken" from anon, authenticated;

-- ClinicNotification visibility (mirrors NestJS notificationVisible):
-- Admin/Super see all; recipientUserId narrows to that legacy user;
-- recipientRole narrows to that role; otherwise any ACTIVE staff with
-- notifications capability; non-admin actor does not see own echo unless
-- they are the recipient.
alter table public."ClinicNotification" enable row level security;
revoke all on public."ClinicNotification" from anon, authenticated;
grant select on public."ClinicNotification" to authenticated;
grant update (read) on public."ClinicNotification" to authenticated;
create policy rls_select_clinicnotification
  on public."ClinicNotification" for select to authenticated
  using (
    public.can('notifications') and (
      public.is_admin_or_super()
      or "recipientUserId" = public.current_legacy_user_id()
      or ("recipientUserId" is null and "recipientRole" is not null
          and "recipientRole"::text = public.current_role()::text)
      or ("recipientUserId" is null and "recipientRole" is null
          and ("actorId" is null
               or "actorId" <> public.current_legacy_user_id()))
    )
  );
create policy rls_update_clinicnotification_read
  on public."ClinicNotification" for update to authenticated
  using (
    public.can('notifications') and (
      public.is_admin_or_super()
      or "recipientUserId" = public.current_legacy_user_id()
      or ("recipientUserId" is null and "recipientRole" is not null
          and "recipientRole"::text = public.current_role()::text)
      or ("recipientUserId" is null and "recipientRole" is null)
    )
  )
  with check (true);

-- LeaveRequest: own rows, or teamManage oversight.
alter table public."LeaveRequest" enable row level security;
revoke all on public."LeaveRequest" from anon, authenticated;
grant select on public."LeaveRequest" to authenticated;
create policy rls_select_leaverequest
  on public."LeaveRequest" for select to authenticated
  using (public.can('teamManage')
         or "memberId" = public.current_legacy_user_id());

commit;
