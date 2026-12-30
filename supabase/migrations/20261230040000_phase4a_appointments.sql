-- CarePaws Phase 4 Slice A: appointment write RPCs (pure Supabase).
-- LOCAL ONLY — not applied live in this slice.
--
-- Parity spec: backend/src/appointments (service + controller + DTOs),
-- backend/src/staff availability, backend/src/services/{catalog,promo}.ts,
-- backend/src/comms/notifications.service.ts emit/retract,
-- backend/src/audit/audit.service.ts.
--
-- Rules for every public RPC below:
--   * SECURITY DEFINER, pinned search_path, can(capability) guard FIRST
--     (before any row lookup, so ids cannot be probed without the cap),
--   * anon/public revoked, authenticated granted,
--   * DTO-mirroring bounds + whitelist (unknown payload keys rejected,
--     exactly like NestJS ValidationPipe forbidNonWhitelisted — a client
--     can never supply price/serviceName/durationMinutes/status),
--   * catalog-derived snapshots, integer centavos for promo math
--     (Appointment.price stays whole pesos, never rounded),
--   * audit + notification emit/retract inside the same transaction
--     (stronger than NestJS emitSafe-after-commit: a notification
--     failure now rolls the mutation back instead of being swallowed),
--   * row locks / advisory locks / conditional updates so overlap,
--     promo, queue and counter rules hold under concurrency.
--
-- Timestamps: Prisma TIMESTAMP(3) columns hold naive UTC. All writes use
-- (now() at time zone 'utc'); timestamptz params are converted the same
-- way. JSON returns render timestamps as ISO-8601 UTC with Z, matching
-- the NestJS Date serialization lib/mappers.ts expects.
--
-- Shared helpers audit_write() / notify_emit() / notify_retract() are
-- defined here for later Phase 4 slices to reuse. They are INTERNAL:
-- execute is revoked from public/anon/authenticated, so PostgREST cannot
-- call them directly; only SECURITY DEFINER RPCs (running as owner) can.

begin;

-- ===========================================================================
-- Internal helpers
-- ===========================================================================

-- Cuid-shaped opaque id (Prisma @default(cuid()) is client-side, the DB
-- columns have no default, so RPC inserts must mint ids).
create or replace function public._new_id()
returns text language sql volatile
set search_path = public, pg_temp
as $$ select 'c' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 24) $$;

create or replace function public._now_utc()
returns timestamp language sql stable
set search_path = public, pg_temp
as $$ select (now() at time zone 'utc')::timestamp $$;

-- Naive-UTC timestamp -> ISO-8601 UTC text (NestJS Date JSON shape).
create or replace function public._iso_z(ts timestamp)
returns text language sql immutable
set search_path = public, pg_temp
as $$
  select case when ts is null then null
    else to_char(ts, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') end
$$;

-- "Oct 19, 9:30 AM" in clinic time (notifications.service formatWhen).
create or replace function public._format_when(ts timestamp)
returns text language sql immutable
set search_path = public, pg_temp
as $$
  select to_char((ts at time zone 'utc') at time zone 'Asia/Manila',
                 'Mon FMDD, FMHH12:MI AM')
$$;

-- Service line -> deciding role (appointments.service lineRole).
create or replace function public._line_role(service_kind text)
returns text language sql immutable
set search_path = public, pg_temp
as $$ select case when service_kind = 'GROOMING'
                  then 'STAFF_GROOMER' else 'DOCTOR' end $$;

-- Active profile of the caller, or raise forbidden. can() already denies
-- anon / no-profile / deactivated, so this is the actor lookup for
-- audit/notification attribution + own-row (IDOR) checks.
create or replace function public._actor()
returns public.profiles
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare me public.profiles;
begin
  select p.* into me from public.profiles p
   where p.id = auth.uid() and p.status = 'ACTIVE';
  if me.id is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return me;
end $$;

create or replace function public._require_cap(cap text)
returns void language plpgsql stable security definer
set search_path = public, pg_temp
as $$
begin
  if not public.can(cap) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
end $$;

-- Payload whitelist: any key outside the DTO is rejected (this is what
-- stops client-supplied price/name/kind/duration/status).
create or replace function public._reject_unknown_keys(
  payload jsonb, allowed text[])
returns void language plpgsql immutable
set search_path = public, pg_temp
as $$
declare k text;
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'Invalid request body.' using errcode = '22023';
  end if;
  for k in select jsonb_object_keys(payload) loop
    if not (k = any (allowed)) then
      raise exception 'property % should not exist', k using errcode = '22023';
    end if;
  end loop;
end $$;

-- Required/optional bounded string field (DTO @IsString/@MinLength/@MaxLength).
create or replace function public._payload_text(
  payload jsonb, key text, min_len int, max_len int, required boolean)
returns text language plpgsql immutable
set search_path = public, pg_temp
as $$
declare v jsonb := payload -> key;
begin
  if v is null or v = 'null'::jsonb then
    if required then
      raise exception '% must be a string', key using errcode = '22023';
    end if;
    return null;
  end if;
  if jsonb_typeof(v) <> 'string'
     or length(v #>> '{}') < min_len
     or (max_len is not null and length(v #>> '{}') > max_len) then
    raise exception '% is invalid', key using errcode = '22023';
  end if;
  return v #>> '{}';
end $$;

create or replace function public._payload_bool(
  payload jsonb, key text, required boolean)
returns boolean language plpgsql immutable
set search_path = public, pg_temp
as $$
declare v jsonb := payload -> key;
begin
  if v is null or v = 'null'::jsonb then
    if required then
      raise exception '% must be a boolean value', key using errcode = '22023';
    end if;
    return null;
  end if;
  if jsonb_typeof(v) <> 'boolean' then
    raise exception '% must be a boolean value', key using errcode = '22023';
  end if;
  return (v #>> '{}')::boolean;
end $$;

create or replace function public._payload_int(
  payload jsonb, key text, min_v int, max_v int, required boolean)
returns int language plpgsql immutable
set search_path = public, pg_temp
as $$
declare v jsonb := payload -> key; n numeric;
begin
  if v is null or v = 'null'::jsonb then
    if required then
      raise exception '% must be an integer number', key using errcode = '22023';
    end if;
    return null;
  end if;
  if jsonb_typeof(v) <> 'number' then
    raise exception '% must be an integer number', key using errcode = '22023';
  end if;
  n := (v #>> '{}')::numeric;
  if n <> trunc(n) or n < min_v or n > max_v then
    raise exception '% is invalid', key using errcode = '22023';
  end if;
  return n::int;
end $$;

-- ISO-8601 datetime field (DTO @IsISO8601) -> naive UTC timestamp.
create or replace function public._payload_ts(
  payload jsonb, key text, required boolean)
returns timestamp language plpgsql immutable
set search_path = public, pg_temp
as $$
declare s text := public._payload_text(payload, key, 1, 64, required);
begin
  if s is null then return null; end if;
  if s !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:?\d{2})?$' then
    raise exception '% must be a valid ISO 8601 date string', key
      using errcode = '22023';
  end if;
  begin
    return (s::timestamptz at time zone 'utc')::timestamp;
  exception when others then
    raise exception '% must be a valid ISO 8601 date string', key
      using errcode = '22023';
  end;
end $$;

-- ---------------------------------------------------------------------------
-- audit_write: AuditService.record parity. Actor is always the caller
-- (legacy User id + profile name); there is no way to forge another actor.
-- ---------------------------------------------------------------------------
create or replace function public.audit_write(
  p_action text, p_target text, p_detail text)
returns void language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles := public._actor();
begin
  insert into public."AuditEntry"
    (id, at, "actorId", "actorName", action, target, detail)
  values
    (public._new_id(), public._now_utc(), me.legacy_user_id, me.name,
     p_action, p_target, p_detail);
end $$;

-- ---------------------------------------------------------------------------
-- notify_emit: NotificationsService.emit parity.
-- Payload keys: kind,title,body,href,urgent,reminderScope,actorId,
-- recipientUserId,recipientRole,sourceRef,event,dedupeKey,gate.
-- gate in bookingRequests|triageAlerts|pickupReady consults the
-- ClinicSettings toggles (no settings row = all on). dedupeKey upserts
-- as a no-op: a repeat emit returns the original row untouched (read
-- state + timestamp preserved), exactly like Prisma upsert update:{}.
-- Returns the row as JSONB, or null when gated off.
-- ---------------------------------------------------------------------------
create or replace function public.notify_emit(payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  gate text := payload ->> 'gate';
  gated_off boolean := false;
  row_out public."ClinicNotification";
begin
  perform public._reject_unknown_keys(payload, array[
    'kind','title','body','href','urgent','reminderScope','actorId',
    'recipientUserId','recipientRole','sourceRef','event','dedupeKey','gate']);
  if coalesce(payload ->> 'kind', '') not in
     ('BOOKING','TRIAGE','INBOX','ORDER','INVENTORY','REMINDER',
      'ANNOUNCEMENT','TEAM') then
    raise exception 'invalid notification kind' using errcode = '22023';
  end if;
  if gate is not null then
    if gate not in ('bookingRequests','triageAlerts','pickupReady') then
      raise exception 'invalid notification gate' using errcode = '22023';
    end if;
    select case gate
             when 'bookingRequests' then not s."notifBookingRequests"
             when 'triageAlerts'    then not s."notifTriageAlerts"
             when 'pickupReady'     then not s."notifPickupReady"
           end
      into gated_off
      from public."ClinicSettings" s where s.id = 'current';
    if coalesce(gated_off, false) then
      return null;
    end if;
  end if;
  insert into public."ClinicNotification"
    (id, kind, title, body, at, read, href, urgent, "reminderScope",
     "actorId", "recipientUserId", "recipientRole", "sourceRef", event,
     "dedupeKey", "createdAt")
  values
    (public._new_id(),
     (payload ->> 'kind')::public."NotificationKind",
     payload ->> 'title', payload ->> 'body', public._now_utc(), false,
     payload ->> 'href',
     (payload ->> 'urgent')::boolean,
     (payload ->> 'reminderScope')::public."ReminderScope",
     payload ->> 'actorId', payload ->> 'recipientUserId',
     (payload ->> 'recipientRole')::public."AccessRole",
     payload ->> 'sourceRef', payload ->> 'event',
     payload ->> 'dedupeKey', public._now_utc())
  on conflict ("dedupeKey") do nothing
  returning * into row_out;
  if row_out.id is null and payload ->> 'dedupeKey' is not null then
    select n.* into row_out from public."ClinicNotification" n
     where n."dedupeKey" = payload ->> 'dedupeKey';
  end if;
  return to_jsonb(row_out);
end $$;

-- ---------------------------------------------------------------------------
-- notify_retract: NotificationsService.retract parity. Payload is either
-- {dedupeKey} or {sourceRef, event?|events?}. Deleting (not marking
-- read) is what lets a later re-do emit the same dedupeKey fresh.
-- Returns rows removed.
-- ---------------------------------------------------------------------------
create or replace function public.notify_retract(payload jsonb)
returns int language plpgsql security definer
set search_path = public, pg_temp
as $$
declare removed int;
begin
  perform public._reject_unknown_keys(payload,
    array['dedupeKey','sourceRef','event','events']);
  if payload ->> 'dedupeKey' is not null then
    delete from public."ClinicNotification"
     where "dedupeKey" = payload ->> 'dedupeKey';
  elsif payload ->> 'sourceRef' is not null then
    if payload ? 'events' then
      delete from public."ClinicNotification"
       where "sourceRef" = payload ->> 'sourceRef'
         and event in (select jsonb_array_elements_text(payload -> 'events'));
    elsif payload ->> 'event' is not null then
      delete from public."ClinicNotification"
       where "sourceRef" = payload ->> 'sourceRef'
         and event = payload ->> 'event';
    else
      delete from public."ClinicNotification"
       where "sourceRef" = payload ->> 'sourceRef';
    end if;
  else
    raise exception 'notify_retract needs dedupeKey or sourceRef'
      using errcode = '22023';
  end if;
  get diagnostics removed = row_count;
  return removed;
end $$;

-- Row -> NestJS JSON shape (timestamps as ISO Z, pet/staff selects nested
-- where the Nest service includes them).
create or replace function public._appointment_json(a public."Appointment")
returns jsonb language sql stable security definer
set search_path = public, pg_temp
as $$
  select to_jsonb(a) || jsonb_build_object(
    'start', public._iso_z(a.start),
    'previousStart', public._iso_z(a."previousStart"),
    'noShowAt', public._iso_z(a."noShowAt"),
    'createdAt', public._iso_z(a."createdAt"),
    'updatedAt', public._iso_z(a."updatedAt"),
    'pet', (select jsonb_build_object(
              'id', p.id, 'name', p.name, 'petCode', p."petCode")
              from public."Pet" p where p.id = a."petId"),
    'staff', (select jsonb_build_object(
                'id', u.id, 'name', u.name, 'role', u.role)
                from public."User" u where u.id = a."staffId"))
$$;

create or replace function public._waiting_json(w public."WaitingEntry")
returns jsonb language sql stable
set search_path = public, pg_temp
as $$
  select to_jsonb(w) || jsonb_build_object(
    'checkedInAt', public._iso_z(w."checkedInAt"),
    'visitCountedAt', public._iso_z(w."visitCountedAt"),
    'createdAt', public._iso_z(w."createdAt"),
    'updatedAt', public._iso_z(w."updatedAt"))
$$;

create or replace function public._invoice_json(i public."Invoice")
returns jsonb language sql stable
set search_path = public, pg_temp
as $$
  select to_jsonb(i) || jsonb_build_object(
    'issuedAt', public._iso_z(i."issuedAt"),
    'dueAt', public._iso_z(i."dueAt"),
    'paidAt', public._iso_z(i."paidAt"),
    'spendCountedAt', public._iso_z(i."spendCountedAt"),
    'createdAt', public._iso_z(i."createdAt"),
    'updatedAt', public._iso_z(i."updatedAt"))
$$;

create or replace function public._waitlist_json(w public."WaitlistEntry")
returns jsonb language sql stable
set search_path = public, pg_temp
as $$
  select to_jsonb(w) || jsonb_build_object(
    'addedAt', public._iso_z(w."addedAt"),
    'updatedAt', public._iso_z(w."updatedAt"))
$$;

create or replace function public._recurring_json(r public."RecurringRule")
returns jsonb language sql stable security definer
set search_path = public, pg_temp
as $$
  select to_jsonb(r) || jsonb_build_object(
    'createdAt', public._iso_z(r."createdAt"),
    'updatedAt', public._iso_z(r."updatedAt"),
    'pet', (select jsonb_build_object(
              'id', p.id, 'name', p.name, 'petCode', p."petCode")
              from public."Pet" p where p.id = r."petId"),
    'staff', (select jsonb_build_object(
                'id', u.id, 'name', u.name, 'role', u.role)
                from public."User" u where u.id = r."staffId"))
$$;

-- Booking-decision rights (assertCanDecide): Admin/Doctor/Super decide
-- any booking; Staff & Groomer decide only GROOMING bookings assigned
-- to themselves (legacy id). Clinical for groomers is always forbidden.
create or replace function public._assert_can_decide(
  me public.profiles, appt public."Appointment")
returns void language plpgsql immutable
set search_path = public, pg_temp
as $$
begin
  if me.access_role <> 'STAFF_GROOMER' then return; end if;
  if appt."serviceKind" <> 'GROOMING' then
    raise exception 'Staff & Groomer can only decide grooming bookings; clinical bookings are for the doctor or admin.'
      using errcode = '42501';
  end if;
  if me.legacy_user_id is null or appt."staffId" <> me.legacy_user_id then
    raise exception 'Groomers can only decide grooming bookings assigned to themselves.'
      using errcode = '42501';
  end if;
end $$;

-- Assignee must be active clinical staff matching the service line
-- (assertAssignableStaff). Reads the legacy User directory: staffId
-- values everywhere are legacy ids during transition.
create or replace function public._assert_assignable_staff(
  staff_id text, service_kind text)
returns public."User" language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare staff public."User";
begin
  select u.* into staff from public."User" u where u.id = staff_id;
  if staff.id is null then
    raise exception 'Staff member not found.' using errcode = 'P0002';
  end if;
  if staff.status <> 'ACTIVE' then
    raise exception '% is not an active staff member.', staff.name
      using errcode = '22023';
  end if;
  if service_kind = 'GROOMING' and staff."clinicalRole" is distinct from 'GROOMER' then
    raise exception 'Grooming bookings must be assigned to a groomer.'
      using errcode = '22023';
  end if;
  if service_kind = 'CLINICAL'
     and staff."clinicalRole" is distinct from 'VET'
     and staff."clinicalRole" is distinct from 'VET_ASSISTANT' then
    raise exception 'Clinical bookings must be assigned to a vet or vet assistant.'
      using errcode = '22023';
  end if;
  return staff;
end $$;

-- Half-open overlap check (assertNoConflict): back-to-back is fine,
-- cancelled rows never block. Caller holds the per-staff advisory lock
-- so check+write serialize against concurrent creates/reschedules.
create or replace function public._assert_no_conflict(
  staff_id text, start_ts timestamp, duration_minutes int, exclude_id text)
returns void language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare clash public."Appointment";
begin
  select a.* into clash from public."Appointment" a
   where a."staffId" = staff_id
     and a.status <> 'CANCELLED'
     and (exclude_id is null or a.id <> exclude_id)
     and a.start < start_ts + make_interval(mins => duration_minutes)
     and a.start + make_interval(mins => a."durationMinutes") > start_ts
   order by a.start asc
   limit 1;
  if clash.id is not null then
    raise exception 'That time overlaps an existing % appointment (%) for the assigned staff member.',
      clash."serviceName", clash.id using errcode = '23505';
  end if;
end $$;

-- Needs-decision notification (notifyNeedsDecision), gated by the
-- clinic booking-requests toggle, addressed to the service line role.
create or replace function public._notify_needs_decision(
  me public.profiles, appt public."Appointment", pet_name text)
returns void language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  perform public.notify_emit(jsonb_build_object(
    'kind', 'BOOKING',
    'title', 'Booking request needs a decision',
    'body', coalesce(pet_name || ' — ', '') || appt."serviceName" || ', '
            || public._format_when(appt.start) || '.'
            || coalesce(' ' || appt."triageSummary", ''),
    'href', '/bookings',
    'actorId', me.legacy_user_id,
    'recipientRole', public._line_role(appt."serviceKind"::text),
    'sourceRef', 'appointment:' || appt.id,
    'event', 'booking-request',
    'dedupeKey', 'booking:needs-decision:' || appt.id,
    'gate', 'bookingRequests'));
end $$;

-- Promo release on undo-of-create (releasePromo): delete the redemption
-- and give the use back (limited codes only). True when one existed.
create or replace function public._promo_release(appointment_id text)
returns boolean language plpgsql security definer
set search_path = public, pg_temp
as $$
declare redemption public."PromoRedemption";
begin
  select r.* into redemption from public."PromoRedemption" r
   where r."appointmentId" = appointment_id for update;
  if redemption.id is null then return false; end if;
  delete from public."PromoRedemption" where id = redemption.id;
  update public."PromoCode"
     set "remainingUses" = "remainingUses" + 1,
         "updatedAt" = public._now_utc()
   where id = redemption."promoCodeId" and "remainingUses" is not null;
  return true;
end $$;

revoke all on function public._new_id() from public, anon, authenticated;
revoke all on function public._now_utc() from public, anon, authenticated;
revoke all on function public._iso_z(timestamp) from public, anon, authenticated;
revoke all on function public._format_when(timestamp) from public, anon, authenticated;
revoke all on function public._line_role(text) from public, anon, authenticated;
revoke all on function public._actor() from public, anon, authenticated;
revoke all on function public._require_cap(text) from public, anon, authenticated;
revoke all on function public._reject_unknown_keys(jsonb, text[]) from public, anon, authenticated;
revoke all on function public._payload_text(jsonb, text, int, int, boolean) from public, anon, authenticated;
revoke all on function public._payload_bool(jsonb, text, boolean) from public, anon, authenticated;
revoke all on function public._payload_int(jsonb, text, int, int, boolean) from public, anon, authenticated;
revoke all on function public._payload_ts(jsonb, text, boolean) from public, anon, authenticated;
revoke all on function public.audit_write(text, text, text) from public, anon, authenticated;
revoke all on function public.notify_emit(jsonb) from public, anon, authenticated;
revoke all on function public.notify_retract(jsonb) from public, anon, authenticated;
revoke all on function public._appointment_json(public."Appointment") from public, anon, authenticated;
revoke all on function public._waiting_json(public."WaitingEntry") from public, anon, authenticated;
revoke all on function public._invoice_json(public."Invoice") from public, anon, authenticated;
revoke all on function public._waitlist_json(public."WaitlistEntry") from public, anon, authenticated;
revoke all on function public._recurring_json(public."RecurringRule") from public, anon, authenticated;
revoke all on function public._assert_can_decide(public.profiles, public."Appointment") from public, anon, authenticated;
revoke all on function public._assert_assignable_staff(text, text) from public, anon, authenticated;
revoke all on function public._assert_no_conflict(text, timestamp, int, text) from public, anon, authenticated;
revoke all on function public._notify_needs_decision(public.profiles, public."Appointment", text) from public, anon, authenticated;
revoke all on function public._promo_release(text) from public, anon, authenticated;

-- ===========================================================================
-- Booking create / delete-undo / decide / reschedule / no-show
-- ===========================================================================

-- create_appointment(payload): CreateAppointmentDto parity.
-- Name/kind/duration/price derive from the active Service catalog row;
-- promo claim (conditional remainingUses decrement + redemption row) in
-- the same transaction, so an invalid/expired/used-up/scoped/once-per-
-- pet code rejects the whole creation — never a silent full-price row.
create or replace function public.create_appointment(payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  pet public."Pet";
  service public."Service";
  staff public."User";
  service_kind text;
  price_pesos int;
  start_ts timestamp;
  promo public."PromoCode";
  promo_code text;
  discount_centavos int := 0;
  payable_pesos int;
  claimed int;
  appt public."Appointment";
  constraint_name text;
begin
  perform public._require_cap('bookings');
  me := public._actor();
  perform public._reject_unknown_keys(payload, array[
    'petId','serviceId','staffId','start','sickPet','triageSummary',
    'notes','groomingIntake','promoCode']);
  perform public._payload_text(payload, 'petId', 1, null, true);
  perform public._payload_text(payload, 'serviceId', 1, 64, true);
  perform public._payload_text(payload, 'staffId', 1, null, true);
  start_ts := public._payload_ts(payload, 'start', true);
  perform public._payload_bool(payload, 'sickPet', false);
  perform public._payload_text(payload, 'triageSummary', 0, 2000, false);
  perform public._payload_text(payload, 'notes', 0, 2000, false);
  perform public._payload_text(payload, 'promoCode', 0, 32, false);
  if payload ? 'groomingIntake'
     and payload -> 'groomingIntake' <> 'null'::jsonb
     and jsonb_typeof(payload -> 'groomingIntake') <> 'object' then
    raise exception 'groomingIntake must be an object' using errcode = '22023';
  end if;

  select p.* into pet from public."Pet" p where p.id = payload ->> 'petId';
  if pet.id is null then
    raise exception 'Pet not found.' using errcode = 'P0002';
  end if;
  select s.* into service from public."Service" s
   where s.id = payload ->> 'serviceId';
  if service.id is null or not service.active then
    raise exception 'Unknown or inactive service: %.', payload ->> 'serviceId'
      using errcode = '22023';
  end if;
  service_kind := case when service.role = 'GROOMER'
                       then 'GROOMING' else 'CLINICAL' end;
  -- Whole pesos or reject, never round (wholePesosPrice).
  if service."priceCentavos" < 0 or service."priceCentavos" % 100 <> 0 then
    raise exception '% is priced at % centavos, which is not a whole number of pesos; fix the catalog price before booking it.',
      service.name, service."priceCentavos" using errcode = '22023';
  end if;
  price_pesos := service."priceCentavos" / 100;
  staff := public._assert_assignable_staff(payload ->> 'staffId', service_kind);

  -- Serialize overlap check + insert per assigned staff member.
  perform pg_advisory_xact_lock(
    hashtext('carepaws:appt-staff:' || (payload ->> 'staffId')));
  perform public._assert_no_conflict(
    payload ->> 'staffId', start_ts, service."durationMinutes", null);

  payable_pesos := price_pesos;
  promo_code := upper(btrim(coalesce(payload ->> 'promoCode', '')));
  if promo_code <> '' then
    select pc.* into promo from public."PromoCode" pc
     where pc.code = promo_code;
    if promo.id is null or not promo.active then
      raise exception 'That promo code isn''t valid.' using errcode = '22023';
    end if;
    if promo."expiresAt" is not null
       and promo."expiresAt" <= public._now_utc() then
      raise exception 'That promo code has expired.' using errcode = '22023';
    end if;
    if (promo."discountType" = 'PERCENT'
          and (promo."discountValue" < 1 or promo."discountValue" > 100))
       or (promo."discountType" = 'FIXED' and promo."discountValue" <= 0) then
      raise exception 'That promo code isn''t valid.' using errcode = '22023';
    end if;
    if promo."serviceId" is not null and promo."serviceId" <> service.id then
      raise exception '% only applies to %.', promo_code,
        coalesce((select s2.name || ' bookings' from public."Service" s2
                   where s2.id = promo."serviceId"),
                 'a specific service booking')
        using errcode = '22023';
    end if;
    if promo."oncePerPet" and exists (
      select 1 from public."PromoRedemption" r
       where r."promoCodeId" = promo.id and r."petId" = pet.id
         and r."oncePerPet") then
      raise exception 'That promo code was already used for this pet.'
        using errcode = '23505';
    end if;
    -- Integer centavos; PERCENT floors, FIXED caps at total, then the
    -- booking discount floors to whole pesos (computeDiscountCentavos).
    discount_centavos := case promo."discountType"
      when 'PERCENT' then (service."priceCentavos" * promo."discountValue") / 100
      else least(promo."discountValue", service."priceCentavos") end;
    discount_centavos := greatest(0,
      least(discount_centavos, service."priceCentavos"));
    discount_centavos := (discount_centavos / 100) * 100;
    if discount_centavos <= 0 then
      raise exception 'That promo code doesn''t discount this total.'
        using errcode = '22023';
    end if;
    -- Atomic claim: one conditional decrement. Unlimited codes
    -- (remainingUses NULL) match and NULL - 1 stays NULL; limited codes
    -- only match while uses remain, so concurrent claims serialize on
    -- the row and can never exceed usageLimit.
    update public."PromoCode"
       set "remainingUses" = "remainingUses" - 1,
           "updatedAt" = public._now_utc()
     where id = promo.id and active
       and ("remainingUses" is null or "remainingUses" > 0);
    get diagnostics claimed = row_count;
    if claimed = 0 then
      raise exception 'That promo code has been used up.'
        using errcode = '23505';
    end if;
    payable_pesos := (service."priceCentavos" - discount_centavos) / 100;
  else
    promo_code := null;
  end if;

  insert into public."Appointment"
    (id, "petId", "serviceId", "serviceName", "serviceKind", "staffId",
     start, "durationMinutes", status, price, "promoCode",
     "discountCentavos", "sickPet", "triageSummary", notes,
     "groomingIntake", "createdAt", "updatedAt")
  values
    (public._new_id(), pet.id, service.id, service.name,
     service_kind::public."ServiceKind", payload ->> 'staffId',
     start_ts, service."durationMinutes", 'REQUEST_PENDING',
     payable_pesos, promo_code, discount_centavos,
     coalesce((payload ->> 'sickPet')::boolean, false),
     payload ->> 'triageSummary',
     nullif(btrim(coalesce(payload ->> 'notes', '')), ''),
     case when payload -> 'groomingIntake' = 'null'::jsonb then null
          else payload -> 'groomingIntake' end,
     public._now_utc(), public._now_utc())
  returning * into appt;

  if promo_code is not null then
    begin
      insert into public."PromoRedemption"
        (id, "promoCodeId", code, "appointmentId", "orderId", "clientId",
         "petId", "oncePerPet", "discountCentavos",
         "totalBeforeCentavos", "totalAfterCentavos", "createdAt")
      values
        (public._new_id(), promo.id, promo_code, appt.id, null,
         pet."ownerId", pet.id, promo."oncePerPet", discount_centavos,
         service."priceCentavos",
         service."priceCentavos" - discount_centavos, public._now_utc());
    exception when unique_violation then
      get stacked diagnostics constraint_name = constraint_name;
      if constraint_name = 'PromoRedemption_once_per_pet_key' then
        raise exception 'That promo code was already used for this pet.'
          using errcode = '23505';
      end if;
      raise;
    end;
  end if;

  perform public.audit_write(
    'Created booking request',
    service.name || ' · ' || appt.id,
    'Booking request ' || appt.id || ' for ' || pet.name || ' with '
      || staff.name || ' created by ' || me.name || '.'
      || case when promo_code is not null then
           ' Promo ' || promo_code || ' redeemed: ' || discount_centavos
           || ' centavos off, payable ' || payable_pesos || ' pesos.'
         else '' end);
  perform public._notify_needs_decision(me, appt, pet.name);
  return public._appointment_json(appt);
end $$;

-- delete_appointment: deletePending — Undo of staff create. Only a
-- still-pending request; decision rights apply; promo use released.
create or replace function public.delete_appointment(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  appt public."Appointment";
  released boolean;
begin
  perform public._require_cap('bookings');
  me := public._actor();
  select a.* into appt from public."Appointment" a
   where a.id = p_id for update;
  if appt.id is null then
    raise exception 'Appointment not found.' using errcode = 'P0002';
  end if;
  perform public._assert_can_decide(me, appt);
  if appt.status <> 'REQUEST_PENDING' then
    raise exception 'Only a pending booking request can be deleted (% is %).',
      p_id, appt.status using errcode = '22023';
  end if;
  released := public._promo_release(appt.id);
  delete from public."Appointment" where id = appt.id;
  perform public.audit_write(
    'Deleted booking request',
    appt."serviceName" || ' · ' || appt.id,
    'Pending booking request ' || appt.id || ' deleted by ' || me.name || '.'
      || case when released and appt."promoCode" is not null then
           ' Promo ' || appt."promoCode" || ' use released.' else '' end);
  perform public.notify_retract(jsonb_build_object(
    'dedupeKey', 'booking:needs-decision:' || appt.id));
  return jsonb_build_object('ok', true);
end $$;

-- Shared decide body (confirm/decline). Internal: the two public RPCs
-- below are the only entry points, each guarding bookings first.
create or replace function public._decide_appointment(
  p_id text, decision text, reason text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles := public._actor();
  appt public."Appointment";
begin
  if reason is not null and length(reason) > 500 then
    raise exception 'reason must be shorter than or equal to 500 characters'
      using errcode = '22023';
  end if;
  select a.* into appt from public."Appointment" a
   where a.id = p_id for update;
  if appt.id is null then
    raise exception 'Appointment not found.' using errcode = 'P0002';
  end if;
  perform public._assert_can_decide(me, appt);
  if appt.status <> 'REQUEST_PENDING' then
    raise exception 'Cannot % appointment % with status %.',
      decision, p_id, appt.status using errcode = '22023';
  end if;
  update public."Appointment"
     set status = case when decision = 'confirm'
                       then 'CONFIRMED'::public."AppointmentStatus"
                       else 'CANCELLED'::public."AppointmentStatus" end,
         "cancelNote" = case when decision = 'confirm'
                             then "cancelNote" else reason end,
         "updatedAt" = public._now_utc()
   where id = appt.id
   returning * into appt;
  perform public.audit_write(
    case when decision = 'confirm' then 'Confirmed booking'
         else 'Declined booking' end,
    appt."serviceName" || ' · ' || appt.id,
    case when decision = 'confirm' then
           'Booking request ' || appt.id || ' confirmed by ' || me.name || '.'
         else
           'Booking request ' || appt.id || ' declined by ' || me.name || '.'
           || coalesce(' Reason: ' || reason, '') end);
  perform public.notify_retract(jsonb_build_object(
    'dedupeKey', 'booking:needs-decision:' || appt.id));
  perform public.notify_emit(jsonb_build_object(
    'kind', 'BOOKING',
    'title', case when decision = 'confirm' then 'Booking confirmed'
                  else 'Booking declined' end,
    'body', appt."serviceName" || ', ' || public._format_when(appt.start)
            || ' — ' || case when decision = 'confirm' then 'confirmed'
                             else 'declined' end
            || ' by ' || me.name || '.'
            || case when decision = 'decline' and reason is not null
                    then ' Reason: ' || reason else '' end,
    'href', '/bookings',
    'actorId', me.legacy_user_id,
    'recipientRole', public._line_role(appt."serviceKind"::text),
    'sourceRef', 'appointment:' || appt.id,
    'event', case when decision = 'confirm' then 'booking-confirmed'
                  else 'booking-declined' end,
    'dedupeKey', 'booking:'
      || case when decision = 'confirm' then 'confirmed' else 'declined' end
      || ':' || appt.id));
  return public._appointment_json(appt);
end $$;
revoke all on function public._decide_appointment(text, text, text)
  from public, anon, authenticated;

create or replace function public.confirm_appointment(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  perform public._require_cap('bookings');
  return public._decide_appointment(p_id, 'confirm', null);
end $$;

create or replace function public.decline_appointment(
  p_id text, p_reason text default null)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  perform public._require_cap('bookings');
  return public._decide_appointment(p_id, 'decline', p_reason);
end $$;

-- undo_appointment_decision: back to REQUEST_PENDING, decision
-- notifications retracted, needs-decision re-emitted fresh.
create or replace function public.undo_appointment_decision(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  appt public."Appointment";
begin
  perform public._require_cap('bookings');
  me := public._actor();
  select a.* into appt from public."Appointment" a
   where a.id = p_id for update;
  if appt.id is null then
    raise exception 'Appointment not found.' using errcode = 'P0002';
  end if;
  perform public._assert_can_decide(me, appt);
  if appt.status not in ('CONFIRMED', 'CANCELLED') then
    raise exception 'Nothing to undo for appointment % with status %.',
      p_id, appt.status using errcode = '22023';
  end if;
  update public."Appointment"
     set status = 'REQUEST_PENDING', "cancelNote" = null,
         "updatedAt" = public._now_utc()
   where id = appt.id
   returning * into appt;
  perform public.audit_write(
    'Undid booking decision',
    appt."serviceName" || ' · ' || appt.id,
    'Booking ' || appt.id || ' returned to request-pending by '
      || me.name || '.');
  perform public.notify_retract(jsonb_build_object(
    'sourceRef', 'appointment:' || appt.id,
    'events', jsonb_build_array('booking-confirmed', 'booking-declined')));
  perform public._notify_needs_decision(me, appt, null);
  return public._appointment_json(appt);
end $$;

-- reschedule_appointment: only REQUEST_PENDING moves; previousStart is
-- stored so undo works without caller state.
create or replace function public.reschedule_appointment(
  p_id text, p_new_start timestamptz)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  appt public."Appointment";
  start_ts timestamp;
  old_start timestamp;
begin
  perform public._require_cap('bookings');
  me := public._actor();
  if p_new_start is null then
    raise exception 'newStart must be a valid ISO 8601 date string'
      using errcode = '22023';
  end if;
  start_ts := (p_new_start at time zone 'utc')::timestamp;
  select a.* into appt from public."Appointment" a
   where a.id = p_id for update;
  if appt.id is null then
    raise exception 'Appointment not found.' using errcode = 'P0002';
  end if;
  perform public._assert_can_decide(me, appt);
  if appt.status <> 'REQUEST_PENDING' then
    raise exception 'Cannot reschedule appointment % with status %.',
      p_id, appt.status using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(
    hashtext('carepaws:appt-staff:' || appt."staffId"));
  perform public._assert_no_conflict(
    appt."staffId", start_ts, appt."durationMinutes", appt.id);
  old_start := appt.start;
  update public."Appointment"
     set start = start_ts, "previousStart" = old_start,
         "updatedAt" = public._now_utc()
   where id = appt.id
   returning * into appt;
  perform public.audit_write(
    'Rescheduled booking',
    appt."serviceName" || ' · ' || appt.id,
    'Booking ' || appt.id || ' moved from ' || public._iso_z(old_start)
      || ' to ' || public._iso_z(start_ts) || ' by ' || me.name || '.');
  perform public.notify_emit(jsonb_build_object(
    'kind', 'BOOKING',
    'title', 'Booking request rescheduled',
    'body', appt."serviceName" || ' moved to '
            || public._format_when(start_ts) || ' by ' || me.name || '.',
    'href', '/bookings',
    'actorId', me.legacy_user_id,
    'recipientRole', public._line_role(appt."serviceKind"::text),
    'sourceRef', 'appointment:' || appt.id,
    'event', 'booking-rescheduled',
    'dedupeKey', 'booking:rescheduled:' || appt.id || ':'
                 || public._iso_z(start_ts)));
  return public._appointment_json(appt);
end $$;

-- undo_reschedule_appointment: restore caller-supplied original start,
-- or the stored previousStart when omitted.
create or replace function public.undo_reschedule_appointment(
  p_id text, p_original_start timestamptz default null)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  appt public."Appointment";
  start_ts timestamp;
  current_start timestamp;
begin
  perform public._require_cap('bookings');
  me := public._actor();
  select a.* into appt from public."Appointment" a
   where a.id = p_id for update;
  if appt.id is null then
    raise exception 'Appointment not found.' using errcode = 'P0002';
  end if;
  perform public._assert_can_decide(me, appt);
  if appt.status <> 'REQUEST_PENDING' then
    raise exception 'Cannot restore the time for appointment % with status %.',
      p_id, appt.status using errcode = '22023';
  end if;
  start_ts := coalesce(
    (p_original_start at time zone 'utc')::timestamp, appt."previousStart");
  if start_ts is null then
    raise exception 'No original start time recorded for this appointment.'
      using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(
    hashtext('carepaws:appt-staff:' || appt."staffId"));
  perform public._assert_no_conflict(
    appt."staffId", start_ts, appt."durationMinutes", appt.id);
  current_start := appt.start;
  update public."Appointment"
     set start = start_ts, "previousStart" = null,
         "updatedAt" = public._now_utc()
   where id = appt.id
   returning * into appt;
  perform public.audit_write(
    'Undid booking reschedule',
    appt."serviceName" || ' · ' || appt.id,
    'Booking ' || appt.id || ' restored to ' || public._iso_z(start_ts)
      || ' by ' || me.name || '.');
  perform public.notify_retract(jsonb_build_object(
    'dedupeKey', 'booking:rescheduled:' || appt.id || ':'
                 || public._iso_z(current_start)));
  return public._appointment_json(appt);
end $$;

-- mark_no_show / undo_no_show: checkin-desk actions. noShowAt is the
-- marker; the client's noShows counter moves in the same transaction
-- and only on the marker transition (row lock + marker check), so
-- undo/redo cycles move it exactly once per net mark.
create or replace function public.mark_no_show(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  appt public."Appointment";
  pet public."Pet";
begin
  perform public._require_cap('checkin');
  me := public._actor();
  select a.* into appt from public."Appointment" a
   where a.id = p_id for update;
  if appt.id is null then
    raise exception 'Appointment not found.' using errcode = 'P0002';
  end if;
  if appt.status not in ('CONFIRMED', 'BOOKED') then
    raise exception 'Only confirmed or booked appointments can be marked no-show (% is %).',
      p_id, appt.status using errcode = '22023';
  end if;
  if appt."noShowAt" is not null then
    raise exception 'That appointment is already marked no-show.'
      using errcode = '23505';
  end if;
  if appt.start > public._now_utc() then
    raise exception 'That appointment has not started yet — it cannot be a no-show.'
      using errcode = '22023';
  end if;
  if exists (select 1 from public."WaitingEntry" w
              where w."appointmentId" = appt.id) then
    raise exception 'That appointment was checked in — it is not a no-show.'
      using errcode = '23505';
  end if;
  select p.* into pet from public."Pet" p where p.id = appt."petId";
  update public."Appointment"
     set "noShowAt" = public._now_utc(), "updatedAt" = public._now_utc()
   where id = appt.id
   returning * into appt;
  if pet."ownerId" is not null then
    update public."Client"
       set "noShows" = "noShows" + 1, "updatedAt" = public._now_utc()
     where id = pet."ownerId";
  end if;
  perform public.audit_write(
    'Marked no-show',
    appt."serviceName" || ' · ' || appt.id,
    'Appointment ' || appt.id
      || coalesce(' for ' || pet.name, '')
      || ' marked no-show by ' || me.name || '.');
  return public._appointment_json(appt);
end $$;

create or replace function public.undo_no_show(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  appt public."Appointment";
  pet public."Pet";
begin
  perform public._require_cap('checkin');
  me := public._actor();
  select a.* into appt from public."Appointment" a
   where a.id = p_id for update;
  if appt.id is null then
    raise exception 'Appointment not found.' using errcode = 'P0002';
  end if;
  if appt."noShowAt" is null then
    raise exception 'That appointment is not marked no-show.'
      using errcode = '22023';
  end if;
  select p.* into pet from public."Pet" p where p.id = appt."petId";
  update public."Appointment"
     set "noShowAt" = null, "updatedAt" = public._now_utc()
   where id = appt.id
   returning * into appt;
  if pet."ownerId" is not null then
    -- Floor at 0: the counter is a maintained total, never negative.
    update public."Client"
       set "noShows" = "noShows" - 1, "updatedAt" = public._now_utc()
     where id = pet."ownerId" and "noShows" > 0;
  end if;
  perform public.audit_write(
    'Undid no-show mark',
    appt."serviceName" || ' · ' || appt.id,
    'No-show mark on appointment ' || appt.id || ' undone by '
      || me.name || '.');
  return public._appointment_json(appt);
end $$;

-- ===========================================================================
-- Check-in queue: Waiting -> In room -> Done
-- ===========================================================================

create or replace function public.check_in_appointment(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  appt public."Appointment";
  entry public."WaitingEntry";
begin
  perform public._require_cap('checkin');
  me := public._actor();
  select a.* into appt from public."Appointment" a
   where a.id = p_id for update;
  if appt.id is null then
    raise exception 'Appointment not found.' using errcode = 'P0002';
  end if;
  if appt.status not in ('CONFIRMED', 'BOOKED') then
    raise exception 'Only confirmed or booked appointments can be checked in (% is %).',
      p_id, appt.status using errcode = '22023';
  end if;
  if exists (select 1 from public."WaitingEntry" w
              where w."appointmentId" = appt.id) then
    raise exception 'That appointment is already checked in.'
      using errcode = '23505';
  end if;
  -- Queue numbers are max+1; serialize assignment clinic-wide.
  perform pg_advisory_xact_lock(hashtext('carepaws:queue-number'));
  insert into public."WaitingEntry"
    (id, "appointmentId", "queueNumber", stage, "checkedInAt",
     "createdAt", "updatedAt")
  values
    (public._new_id(), appt.id,
     (select coalesce(max(w."queueNumber"), 0) + 1
        from public."WaitingEntry" w),
     'WAITING', public._now_utc(), public._now_utc(), public._now_utc())
  returning * into entry;
  perform public.audit_write(
    'Checked in appointment',
    appt."serviceName" || ' · ' || appt.id,
    'Appointment ' || appt.id || ' checked in as queue #'
      || entry."queueNumber" || ' by ' || me.name || '.');
  return jsonb_build_object(
    'entry', public._waiting_json(entry),
    'appointment', public._appointment_json(appt));
end $$;

-- Undo a check-in: the appointment leaves the waiting-room board.
-- (Nest parity: no stage guard — the frontend only offers this right
-- after check-in, before any advance.)
create or replace function public.undo_check_in(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  appt public."Appointment";
  entry public."WaitingEntry";
begin
  perform public._require_cap('checkin');
  me := public._actor();
  select a.* into appt from public."Appointment" a where a.id = p_id;
  if appt.id is null then
    raise exception 'Appointment not found.' using errcode = 'P0002';
  end if;
  select w.* into entry from public."WaitingEntry" w
   where w."appointmentId" = appt.id for update;
  if entry.id is null then
    raise exception 'That appointment is not checked in.'
      using errcode = '22023';
  end if;
  delete from public."WaitingEntry" where id = entry.id;
  perform public.audit_write(
    'Undid check-in',
    appt."serviceName" || ' · ' || appt.id,
    'Check-in for appointment ' || appt.id || ' undone by '
      || me.name || '.');
  return public._appointment_json(appt);
end $$;

-- advance_queue: one stage at a time, no skipping/backwards. Done
-- auto-creates the visit invoice at the appointment's own price, due
-- 7 days after the Manila visit date, links the pet's client and
-- increments visitCount — visitCountedAt marks the increment so undo
-- reverses it exactly once.
create or replace function public.advance_queue(
  p_entry_id text, p_stage text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  entry public."WaitingEntry";
  appt public."Appointment";
  pet public."Pet";
  invoice public."Invoice";
  next_stage text;
  visit_date date;
begin
  perform public._require_cap('checkin');
  me := public._actor();
  if p_stage is null or p_stage not in ('WAITING', 'IN_ROOM', 'DONE') then
    raise exception 'stage must be one of WAITING, IN_ROOM, DONE'
      using errcode = '22023';
  end if;
  select w.* into entry from public."WaitingEntry" w
   where w.id = p_entry_id for update;
  if entry.id is null then
    raise exception 'Waiting entry not found.' using errcode = 'P0002';
  end if;
  next_stage := case entry.stage
    when 'WAITING' then 'IN_ROOM'
    when 'IN_ROOM' then 'DONE'
    else null end;
  if p_stage is distinct from next_stage then
    raise exception 'Cannot move from % to %.',
      case entry.stage when 'WAITING' then 'Waiting'
                       when 'IN_ROOM' then 'In room' else 'Done' end,
      case p_stage when 'WAITING' then 'Waiting'
                   when 'IN_ROOM' then 'In room' else 'Done' end
      using errcode = '22023';
  end if;

  if p_stage = 'DONE' then
    select a.* into appt from public."Appointment" a
     where a.id = entry."appointmentId";
    if appt.id is null then
      raise exception 'Appointment not found.' using errcode = 'P0002';
    end if;
    select p.* into pet from public."Pet" p where p.id = appt."petId";
    visit_date := ((appt.start at time zone 'utc')
                     at time zone 'Asia/Manila')::date;
    insert into public."Invoice"
      (id, "ownerId", "petName", "ownerName", "ownerEmail", "visitDate",
       description, amount, status, "issuedAt", "dueAt",
       "createdAt", "updatedAt")
    values
      (public._new_id(), pet."ownerId", pet.name, pet."ownerName",
       pet."ownerEmail", to_char(visit_date, 'YYYY-MM-DD'),
       appt."serviceName", appt.price, 'UNPAID', public._now_utc(),
       -- Manila midnight of visitDate + 7 days, as naive UTC.
       ((visit_date + 7)::timestamp - interval '8 hours'),
       public._now_utc(), public._now_utc())
    returning * into invoice;
    update public."WaitingEntry"
       set stage = 'DONE', "invoiceId" = invoice.id,
           "visitCountedAt" = case when pet."ownerId" is not null
                                   then public._now_utc() else null end,
           "updatedAt" = public._now_utc()
     where id = entry.id
     returning * into entry;
    if pet."ownerId" is not null then
      update public."Client"
         set "visitCount" = "visitCount" + 1,
             "updatedAt" = public._now_utc()
       where id = pet."ownerId";
    end if;
  else
    update public."WaitingEntry"
       set stage = p_stage::public."QueueStage",
           "updatedAt" = public._now_utc()
     where id = entry.id
     returning * into entry;
  end if;

  perform public.audit_write(
    case when p_stage = 'DONE' then 'Completed visit'
         else 'Called visit in' end,
    'Queue #' || entry."queueNumber" || ' · ' || entry."appointmentId",
    'Queue entry ' || p_entry_id || ' moved to '
      || case p_stage when 'IN_ROOM' then 'In room' else 'Done' end
      || ' by ' || me.name || '.'
      || case when invoice.id is not null
              then ' Invoice ' || invoice.id || ' created.' else '' end);
  return jsonb_build_object('entry', public._waiting_json(entry))
    || case when invoice.id is not null
            then jsonb_build_object('invoice', public._invoice_json(invoice))
            else '{}'::jsonb end;
end $$;

-- undo_queue_advance: one step back. Done -> In room removes exactly
-- the auto-created invoice (refused while paid) and reverses the
-- visitCount increment only when this entry recorded one.
create or replace function public.undo_queue_advance(p_entry_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  entry public."WaitingEntry";
  invoice public."Invoice";
  counted_owner_id text;
  back_stage text;
begin
  perform public._require_cap('checkin');
  me := public._actor();
  select w.* into entry from public."WaitingEntry" w
   where w.id = p_entry_id for update;
  if entry.id is null then
    raise exception 'Waiting entry not found.' using errcode = 'P0002';
  end if;
  if entry.stage = 'WAITING' then
    raise exception 'That visit is already waiting.' using errcode = '22023';
  end if;
  if entry.stage = 'DONE' and entry."invoiceId" is not null then
    select i.* into invoice from public."Invoice" i
     where i.id = entry."invoiceId" for update;
    if invoice.id is not null and invoice.status = 'PAID' then
      raise exception 'That visit invoice is already paid — undo the payment first, then undo the visit.'
        using errcode = '23505';
    end if;
  end if;
  back_stage := case when entry.stage = 'DONE' then 'IN_ROOM'
                     else 'WAITING' end;
  if entry.stage = 'DONE' and entry."visitCountedAt" is not null then
    counted_owner_id := coalesce(invoice."ownerId",
      (select p."ownerId" from public."Appointment" a
         join public."Pet" p on p.id = a."petId"
        where a.id = entry."appointmentId"));
  end if;
  if invoice.id is not null then
    delete from public."Invoice" where id = invoice.id;
  end if;
  update public."WaitingEntry"
     set stage = back_stage::public."QueueStage",
         "invoiceId" = case when entry.stage = 'DONE' then null
                            else entry."invoiceId" end,
         "visitCountedAt" = case when entry.stage = 'DONE' then null
                                 else entry."visitCountedAt" end,
         "updatedAt" = public._now_utc()
   where id = entry.id
   returning * into entry;
  if counted_owner_id is not null then
    update public."Client"
       set "visitCount" = "visitCount" - 1,
           "updatedAt" = public._now_utc()
     where id = counted_owner_id and "visitCount" > 0;
  end if;
  perform public.audit_write(
    'Undid queue advance',
    'Queue #' || entry."queueNumber" || ' · ' || entry."appointmentId",
    'Queue entry ' || p_entry_id || ' moved back to '
      || case back_stage when 'IN_ROOM' then 'In room' else 'Waiting' end
      || ' by ' || me.name || '.');
  return jsonb_build_object('entry', public._waiting_json(entry));
end $$;

-- ===========================================================================
-- Waitlist (bookings capability, per controller)
-- ===========================================================================

create or replace function public.join_waitlist(payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  pet_name text;
  contact text;
  entry public."WaitlistEntry";
begin
  perform public._require_cap('bookings');
  me := public._actor();
  perform public._reject_unknown_keys(payload,
    array['petName','contact','note']);
  perform public._payload_text(payload, 'petName', 1, 80, true);
  perform public._payload_text(payload, 'contact', 7, 32, true);
  perform public._payload_text(payload, 'note', 0, 500, false);
  pet_name := btrim(payload ->> 'petName');
  contact := btrim(payload ->> 'contact');
  if pet_name = '' then
    raise exception 'Enter the pet''s name.' using errcode = '22023';
  end if;
  if length(regexp_replace(contact, '\D', '', 'g')) < 7 then
    raise exception 'Enter a contact number we can reach you at.'
      using errcode = '22023';
  end if;
  insert into public."WaitlistEntry"
    (id, "petName", contact, note, notified, "addedAt", "updatedAt")
  values
    (public._new_id(), pet_name, contact,
     nullif(btrim(coalesce(payload ->> 'note', '')), ''), false,
     public._now_utc(), public._now_utc())
  returning * into entry;
  perform public.audit_write(
    'Added to waitlist', pet_name,
    pet_name || ' added to the waitlist by ' || me.name || '.');
  return public._waitlist_json(entry);
end $$;

-- Mark notified — in-app state only, no SMS/push sent yet. Once only.
create or replace function public.notify_waitlist(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  entry public."WaitlistEntry";
begin
  perform public._require_cap('bookings');
  me := public._actor();
  select w.* into entry from public."WaitlistEntry" w
   where w.id = p_id for update;
  if entry.id is null then
    raise exception 'Waitlist entry not found.' using errcode = 'P0002';
  end if;
  if entry.notified then
    raise exception 'That entry was already notified.' using errcode = '22023';
  end if;
  update public."WaitlistEntry"
     set notified = true, "updatedAt" = public._now_utc()
   where id = entry.id
   returning * into entry;
  perform public.audit_write(
    'Notified waitlist entry', entry."petName",
    'Waitlist entry for ' || entry."petName"
      || ' marked notified by ' || me.name || ' (in-app only).');
  return public._waitlist_json(entry);
end $$;

create or replace function public.unnotify_waitlist(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  entry public."WaitlistEntry";
begin
  perform public._require_cap('bookings');
  me := public._actor();
  select w.* into entry from public."WaitlistEntry" w
   where w.id = p_id for update;
  if entry.id is null then
    raise exception 'Waitlist entry not found.' using errcode = 'P0002';
  end if;
  update public."WaitlistEntry"
     set notified = false, "updatedAt" = public._now_utc()
   where id = entry.id
   returning * into entry;
  perform public.audit_write(
    'Undid waitlist notify', entry."petName",
    'Waitlist entry for ' || entry."petName"
      || ' marked not notified by ' || me.name || '.');
  return public._waitlist_json(entry);
end $$;

create or replace function public.remove_waitlist_entry(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  entry public."WaitlistEntry";
begin
  perform public._require_cap('bookings');
  me := public._actor();
  select w.* into entry from public."WaitlistEntry" w
   where w.id = p_id for update;
  if entry.id is null then
    raise exception 'Waitlist entry not found.' using errcode = 'P0002';
  end if;
  delete from public."WaitlistEntry" where id = entry.id;
  perform public.audit_write(
    'Removed from waitlist', entry."petName",
    entry."petName" || ' removed from the waitlist by ' || me.name || '.');
  return jsonb_build_object('ok', true);
end $$;

-- Exact snapshot re-insert (Undo of waitlist remove).
create or replace function public.restore_waitlist_entry(payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  entry public."WaitlistEntry";
begin
  perform public._require_cap('bookings');
  me := public._actor();
  perform public._reject_unknown_keys(payload, array[
    'id','petName','contact','note','notified','addedAt']);
  perform public._payload_text(payload, 'id', 1, null, true);
  perform public._payload_text(payload, 'petName', 1, 80, true);
  perform public._payload_text(payload, 'contact', 7, 32, true);
  perform public._payload_text(payload, 'note', 0, 500, false);
  perform public._payload_bool(payload, 'notified', true);
  perform public._payload_ts(payload, 'addedAt', true);
  if exists (select 1 from public."WaitlistEntry" w
              where w.id = payload ->> 'id') then
    raise exception 'That waitlist entry is already there.'
      using errcode = '23505';
  end if;
  insert into public."WaitlistEntry"
    (id, "petName", contact, note, notified, "addedAt", "updatedAt")
  values
    (payload ->> 'id', payload ->> 'petName', payload ->> 'contact',
     payload ->> 'note', (payload ->> 'notified')::boolean,
     public._payload_ts(payload, 'addedAt', true), public._now_utc())
  returning * into entry;
  perform public.audit_write(
    'Restored waitlist entry', entry."petName",
    'Waitlist entry for ' || entry."petName" || ' restored by '
      || me.name || '.');
  return public._waitlist_json(entry);
end $$;

-- ===========================================================================
-- Recurring rules (schedule capability; groomers grooming-only)
-- ===========================================================================

create or replace function public.create_recurring_rule(payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  pet public."Pet";
  service public."Service";
  staff public."User";
  service_kind text;
  rule_label text;
  duplicate public."RecurringRule";
  rule public."RecurringRule";
begin
  perform public._require_cap('schedule');
  me := public._actor();
  perform public._reject_unknown_keys(payload, array[
    'petId','serviceId','staffId','weekday','time','frequency','label']);
  perform public._payload_text(payload, 'petId', 1, null, true);
  perform public._payload_text(payload, 'serviceId', 1, 64, true);
  perform public._payload_text(payload, 'staffId', 1, null, true);
  perform public._payload_int(payload, 'weekday', 0, 6, true);
  perform public._payload_text(payload, 'time', 5, 5, true);
  perform public._payload_text(payload, 'frequency', 1, 16, true);
  perform public._payload_text(payload, 'label', 0, 120, false);
  if (payload ->> 'time') !~ '^([01]\d|2[0-3]):[0-5]\d$' then
    raise exception 'Enter a valid time (HH:MM).' using errcode = '22023';
  end if;
  if (payload ->> 'frequency') not in ('WEEKLY', 'BIWEEKLY') then
    raise exception 'frequency must be one of WEEKLY, BIWEEKLY'
      using errcode = '22023';
  end if;

  select p.* into pet from public."Pet" p where p.id = payload ->> 'petId';
  if pet.id is null then
    raise exception 'Pet not found.' using errcode = 'P0002';
  end if;
  select s.* into service from public."Service" s
   where s.id = payload ->> 'serviceId';
  if service.id is null or not service.active then
    raise exception 'Unknown or inactive service: %.', payload ->> 'serviceId'
      using errcode = '22023';
  end if;
  service_kind := case when service.role = 'GROOMER'
                       then 'GROOMING' else 'CLINICAL' end;
  if me.access_role = 'STAFF_GROOMER' and service_kind <> 'GROOMING' then
    raise exception 'Staff & Groomer can only manage grooming schedules; clinical schedules are for the doctor or admin.'
      using errcode = '42501';
  end if;
  staff := public._assert_assignable_staff(payload ->> 'staffId', service_kind);
  -- Serialize duplicate check + insert for the identical slot.
  perform pg_advisory_xact_lock(hashtext('carepaws:recurring:'
    || pet.id || ':' || service.id || ':' || (payload ->> 'staffId')
    || ':' || (payload ->> 'weekday') || ':' || (payload ->> 'time')));
  select r.* into duplicate from public."RecurringRule" r
   where r."petId" = pet.id and r."serviceId" = service.id
     and r."staffId" = payload ->> 'staffId'
     and r.weekday = (payload ->> 'weekday')::int
     and r.time = payload ->> 'time' and r.status = 'ACTIVE'
   limit 1;
  if duplicate.id is not null then
    raise exception 'An active rule already covers that slot ("%").',
      duplicate.label using errcode = '23505';
  end if;
  rule_label := coalesce(
    nullif(btrim(coalesce(payload ->> 'label', '')), ''),
    service.name || ' · ' || pet.name);
  insert into public."RecurringRule"
    (id, label, "petId", "serviceId", "serviceName", "serviceKind",
     "staffId", weekday, time, frequency, status,
     "createdAt", "updatedAt")
  values
    (public._new_id(), rule_label, pet.id, service.id, service.name,
     service_kind::public."ServiceKind", payload ->> 'staffId',
     (payload ->> 'weekday')::int, payload ->> 'time',
     (payload ->> 'frequency')::public."RecurringFrequency", 'ACTIVE',
     public._now_utc(), public._now_utc())
  returning * into rule;
  perform public.audit_write(
    'Created recurring rule', rule_label,
    'Recurring rule "' || rule_label || '" for ' || pet.name || ' with '
      || staff.name || ' created by ' || me.name || '.');
  return public._recurring_json(rule);
end $$;

-- Shared pause/resume body. Internal; public RPCs guard schedule first.
create or replace function public._set_recurring_rule(
  p_id text, new_status text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles := public._actor();
  rule public."RecurringRule";
begin
  select r.* into rule from public."RecurringRule" r
   where r.id = p_id for update;
  if rule.id is null then
    raise exception 'Recurring rule not found.' using errcode = 'P0002';
  end if;
  if me.access_role = 'STAFF_GROOMER' and rule."serviceKind" <> 'GROOMING' then
    raise exception 'Staff & Groomer can only manage grooming schedules; clinical schedules are for the doctor or admin.'
      using errcode = '42501';
  end if;
  if rule.status::text = new_status then
    raise exception '%',
      case when new_status = 'PAUSED' then 'That rule is already paused.'
           else 'That rule is already active.' end
      using errcode = '22023';
  end if;
  update public."RecurringRule"
     set status = new_status::public."RecurringStatus",
         "updatedAt" = public._now_utc()
   where id = rule.id
   returning * into rule;
  perform public.audit_write(
    case when new_status = 'PAUSED' then 'Paused recurring rule'
         else 'Resumed recurring rule' end,
    rule.label,
    'Recurring rule "' || rule.label || '" '
      || case when new_status = 'PAUSED' then 'paused' else 'resumed' end
      || ' by ' || me.name || '.');
  return public._recurring_json(rule);
end $$;
revoke all on function public._set_recurring_rule(text, text)
  from public, anon, authenticated;

create or replace function public.pause_recurring_rule(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  perform public._require_cap('schedule');
  return public._set_recurring_rule(p_id, 'PAUSED');
end $$;

create or replace function public.resume_recurring_rule(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  perform public._require_cap('schedule');
  return public._set_recurring_rule(p_id, 'ACTIVE');
end $$;

-- Delete refused while appointments reference the rule.
create or replace function public.delete_recurring_rule(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  rule public."RecurringRule";
begin
  perform public._require_cap('schedule');
  me := public._actor();
  select r.* into rule from public."RecurringRule" r
   where r.id = p_id for update;
  if rule.id is null then
    raise exception 'Recurring rule not found.' using errcode = 'P0002';
  end if;
  if me.access_role = 'STAFF_GROOMER' and rule."serviceKind" <> 'GROOMING' then
    raise exception 'Staff & Groomer can only manage grooming schedules; clinical schedules are for the doctor or admin.'
      using errcode = '42501';
  end if;
  if exists (select 1 from public."Appointment" a
              where a."recurringRuleId" = rule.id) then
    raise exception 'Appointments already reference that rule — pause it instead of deleting.'
      using errcode = '23505';
  end if;
  delete from public."RecurringRule" where id = rule.id;
  perform public.audit_write(
    'Deleted recurring rule', rule.label,
    'Recurring rule "' || rule.label || '" deleted by ' || me.name || '.');
  return jsonb_build_object('ok', true);
end $$;

-- ===========================================================================
-- Availability (self vs admin/super; Super Admin protected)
-- ===========================================================================

-- normalizeDays parity: exactly days 0-6 once each, blocks HH:MM with
-- start < end (max 4/day per DTO), disabled days keep no blocks,
-- sorted by day. Unknown keys rejected like the nested DTO whitelist.
create or replace function public._normalize_days(days jsonb)
returns jsonb language plpgsql immutable
set search_path = public, pg_temp
as $$
declare
  d jsonb;
  b jsonb;
  seen int[] := array[]::int[];
  normalized jsonb := '[]'::jsonb;
begin
  if days is null or jsonb_typeof(days) <> 'array'
     or jsonb_array_length(days) <> 7 then
    raise exception 'Weekly hours must cover all 7 days.'
      using errcode = '22023';
  end if;
  for d in select value from jsonb_array_elements(days) loop
    perform public._reject_unknown_keys(d, array['day','enabled','blocks']);
    perform public._payload_int(d, 'day', 0, 6, true);
    perform public._payload_bool(d, 'enabled', true);
    if d -> 'blocks' is null
       or jsonb_typeof(d -> 'blocks') <> 'array'
       or jsonb_array_length(d -> 'blocks') > 4 then
      raise exception 'blocks must be an array of at most 4 time blocks'
        using errcode = '22023';
    end if;
    if (d ->> 'day')::int = any (seen) then
      raise exception 'Duplicate day % in weekly hours.', d ->> 'day'
        using errcode = '22023';
    end if;
    seen := seen || (d ->> 'day')::int;
    for b in select value from jsonb_array_elements(d -> 'blocks') loop
      perform public._reject_unknown_keys(b, array['start','end']);
      if coalesce(b ->> 'start', '') !~ '^([01]\d|2[0-3]):[0-5]\d$'
         or coalesce(b ->> 'end', '') !~ '^([01]\d|2[0-3]):[0-5]\d$' then
        raise exception 'Time blocks must use HH:MM.' using errcode = '22023';
      end if;
      if (b ->> 'start') >= (b ->> 'end') then
        raise exception 'Time block %-% must start before it ends.',
          b ->> 'start', b ->> 'end' using errcode = '22023';
      end if;
    end loop;
  end loop;
  select jsonb_agg(
           jsonb_build_object(
             'day', (e.value ->> 'day')::int,
             'enabled', (e.value ->> 'enabled')::boolean,
             'blocks', case when (e.value ->> 'enabled')::boolean
                            then e.value -> 'blocks' else '[]'::jsonb end)
           order by (e.value ->> 'day')::int)
    into normalized
    from jsonb_array_elements(days) e;
  return normalized;
end $$;
revoke all on function public._normalize_days(jsonb)
  from public, anon, authenticated;

-- update_staff_availability: updateWeeklyHours + restoreWeeklyHours
-- are the same write. Own hours need availabilityOwn (Doctor/Staff),
-- anyone else's availabilityOthers (Admin); Super Admin edits anyone
-- including themselves; nobody else edits the Super Admin's hours.
-- can() guard first: a caller with neither capability is denied before
-- the target is looked up.
create or replace function public.update_staff_availability(
  p_staff_id text, p_days jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  target public."User";
  normalized jsonb;
begin
  if not (public.can('availabilityOwn')
          or public.can('availabilityOthers')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  me := public._actor();
  if p_staff_id is null or p_staff_id = '' then
    raise exception 'Staff member not found.' using errcode = 'P0002';
  end if;
  select u.* into target from public."User" u where u.id = p_staff_id;
  if target.id is null then
    raise exception 'Staff member not found.' using errcode = 'P0002';
  end if;
  if me.access_role <> 'SUPER_ADMIN' then
    if target.role = 'SUPER_ADMIN' then
      raise exception 'Only the super admin can edit the super admin’s hours.'
        using errcode = '42501';
    end if;
    if me.access_role = 'ADMIN' then
      perform public._require_cap('availabilityOthers');
    elsif me.legacy_user_id is not null
          and me.legacy_user_id = p_staff_id then
      perform public._require_cap('availabilityOwn');
    else
      -- Doctor/Staff editing someone else: availabilityOthers is
      -- admin-locked, so can() is false here (override cannot grant it).
      if not public.can('availabilityOthers') then
        raise exception 'Availability: edit others’ hours is not available for your role.'
          using errcode = '42501';
      end if;
    end if;
  end if;
  normalized := public._normalize_days(p_days);
  insert into public."StaffAvailability"
    (id, "staffId", days, "createdAt", "updatedAt")
  values
    (public._new_id(), p_staff_id, normalized,
     public._now_utc(), public._now_utc())
  on conflict ("staffId") do update
    set days = excluded.days, "updatedAt" = public._now_utc();
  perform public.audit_write(
    'Updated availability', target.name,
    'Weekly hours for ' || target.name || ' updated by ' || me.name || '.');
  return jsonb_build_object('staffId', p_staff_id, 'days', normalized);
end $$;

-- ===========================================================================
-- Grants: public RPCs authenticated-only; helpers stay internal (above).
-- ===========================================================================
revoke all on function public.create_appointment(jsonb) from public, anon;
revoke all on function public.delete_appointment(text) from public, anon;
revoke all on function public.confirm_appointment(text) from public, anon;
revoke all on function public.decline_appointment(text, text) from public, anon;
revoke all on function public.undo_appointment_decision(text) from public, anon;
revoke all on function public.reschedule_appointment(text, timestamptz) from public, anon;
revoke all on function public.undo_reschedule_appointment(text, timestamptz) from public, anon;
revoke all on function public.mark_no_show(text) from public, anon;
revoke all on function public.undo_no_show(text) from public, anon;
revoke all on function public.check_in_appointment(text) from public, anon;
revoke all on function public.undo_check_in(text) from public, anon;
revoke all on function public.advance_queue(text, text) from public, anon;
revoke all on function public.undo_queue_advance(text) from public, anon;
revoke all on function public.join_waitlist(jsonb) from public, anon;
revoke all on function public.notify_waitlist(text) from public, anon;
revoke all on function public.unnotify_waitlist(text) from public, anon;
revoke all on function public.remove_waitlist_entry(text) from public, anon;
revoke all on function public.restore_waitlist_entry(jsonb) from public, anon;
revoke all on function public.create_recurring_rule(jsonb) from public, anon;
revoke all on function public.pause_recurring_rule(text) from public, anon;
revoke all on function public.resume_recurring_rule(text) from public, anon;
revoke all on function public.delete_recurring_rule(text) from public, anon;
revoke all on function public.update_staff_availability(text, jsonb) from public, anon;

grant execute on function public.create_appointment(jsonb) to authenticated;
grant execute on function public.delete_appointment(text) to authenticated;
grant execute on function public.confirm_appointment(text) to authenticated;
grant execute on function public.decline_appointment(text, text) to authenticated;
grant execute on function public.undo_appointment_decision(text) to authenticated;
grant execute on function public.reschedule_appointment(text, timestamptz) to authenticated;
grant execute on function public.undo_reschedule_appointment(text, timestamptz) to authenticated;
grant execute on function public.mark_no_show(text) to authenticated;
grant execute on function public.undo_no_show(text) to authenticated;
grant execute on function public.check_in_appointment(text) to authenticated;
grant execute on function public.undo_check_in(text) to authenticated;
grant execute on function public.advance_queue(text, text) to authenticated;
grant execute on function public.undo_queue_advance(text) to authenticated;
grant execute on function public.join_waitlist(jsonb) to authenticated;
grant execute on function public.notify_waitlist(text) to authenticated;
grant execute on function public.unnotify_waitlist(text) to authenticated;
grant execute on function public.remove_waitlist_entry(text) to authenticated;
grant execute on function public.restore_waitlist_entry(jsonb) to authenticated;
grant execute on function public.create_recurring_rule(jsonb) to authenticated;
grant execute on function public.pause_recurring_rule(text) to authenticated;
grant execute on function public.resume_recurring_rule(text) to authenticated;
grant execute on function public.delete_recurring_rule(text) to authenticated;
grant execute on function public.update_staff_availability(text, jsonb) to authenticated;

commit;
