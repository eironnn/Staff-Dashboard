-- CarePaws Phase 4 Slice B: clinical + comms write RPCs (pure Supabase).
-- LOCAL ONLY — not applied live in this slice.
--
-- Parity spec: backend/src/triage, backend/src/inbox, backend/src/clients,
-- backend/src/pets (visit notes + medical records), backend/src/reminders,
-- backend/src/comms (announcements, templates, notification read-state).
-- Reuses Slice A helpers: audit_write / notify_emit / notify_retract and
-- the _payload_* / _require_cap / _actor internals (all still internal:
-- execute revoked from public/anon/authenticated).
--
-- Rules for every public RPC below (same contract as Slice A):
--   * SECURITY DEFINER, pinned search_path, can(capability) guard FIRST
--     (before any row lookup, so ids cannot be probed without the cap;
--     method-level capability overrides class-level, mirroring the
--     NestJS CapabilityGuard getAllAndOverride),
--   * anon/public revoked, authenticated granted,
--   * DTO-mirroring bounds + whitelist (unknown payload keys rejected),
--   * audit + notification emit/retract inside the same transaction,
--   * row locks where a check-then-write must serialize (verdict once,
--     duplicate phone, one weight entry/day, duplicate allergen,
--     reminder generation dedupe).
--
-- Honest-delivery parity: reminder "sent" and announcement send are
-- in-app recorded state only — no SMS/email/push provider exists, and
-- the audit/notification copy says so, exactly like NestJS.
--
-- Triage escalate-to-booking parity note: NestJS creates the
-- REQUEST_PENDING Vet Consultation (catalog sv1, tomorrow 10:00
-- Asia/Manila) with NO overlap check — a pending request is decided
-- later, where Slice A confirm paths apply. This RPC mirrors that:
-- it does not reject on conflict. Catalog price/duration/name/kind are
-- server-derived; a non-whole-peso catalog price is rejected, never
-- rounded (catalog.ts wholePesosPrice).
--
-- No standalone pet create/update exists in NestJS or lib/api-actions.ts
-- (pets arrive via register_client first-pet only), so none is invented
-- here. No thread mark-read endpoint exists either: send_thread_reply
-- clearing unread is the parity behavior. Notification read-state RPCs
-- are included (comms) with the notificationVisible IDOR rule.

begin;

-- ===========================================================================
-- Internal helpers (Slice B)
-- ===========================================================================

-- Caller's legacy clinical role (VET / VET_ASSISTANT / GROOMER) or null.
-- Legacy "User" is authoritative during transition; profiles.clinical_role
-- (vet/groomer/staff) is the fallback when no legacy row is linked.
create or replace function public._actor_clinical_role(me public.profiles)
returns text language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare legacy text;
begin
  if me.legacy_user_id is not null then
    select u."clinicalRole"::text into legacy
      from public."User" u where u.id = me.legacy_user_id;
    if legacy is not null then return legacy; end if;
  end if;
  return case me.clinical_role
           when 'vet' then 'VET'
           when 'groomer' then 'GROOMER'
           when 'staff' then 'VET_ASSISTANT'
         end;
end $$;

-- ChatAuthor for a staff reply (inbox.service authorFor): admin/super
-- (no clinical role) speak as VET_ASSISTANT, the clinic-team voice.
create or replace function public._chat_author(me public.profiles)
returns text language sql stable security definer
set search_path = public, pg_temp
as $$
  select case public._actor_clinical_role(me)
           when 'VET' then 'VET'
           when 'GROOMER' then 'GROOMER'
           else 'VET_ASSISTANT'
         end
$$;

-- Bounded numeric payload field (DTO @IsNumber/@Min/@Max, e.g. kg).
create or replace function public._payload_num(
  payload jsonb, key text, min_v numeric, max_v numeric, required boolean)
returns numeric language plpgsql immutable
set search_path = public, pg_temp
as $$
declare v jsonb := payload -> key; n numeric;
begin
  if v is null or v = 'null'::jsonb then
    if required then
      raise exception '% must be a number', key using errcode = '22023';
    end if;
    return null;
  end if;
  if jsonb_typeof(v) <> 'number' then
    raise exception '% must be a number', key using errcode = '22023';
  end if;
  n := (v #>> '{}')::numeric;
  if n < min_v or n > max_v then
    raise exception '% is invalid', key using errcode = '22023';
  end if;
  return n;
end $$;

-- YYYY-MM-DD payload field (DTO @Matches DATE; NestJS checks shape only).
create or replace function public._payload_date(
  payload jsonb, key text, label text)
returns text language plpgsql immutable
set search_path = public, pg_temp
as $$
declare s text := public._payload_text(payload, key, 1, 10, true);
begin
  if s !~ '^\d{4}-\d{2}-\d{2}$' then
    raise exception 'Enter a valid %.', label using errcode = '22023';
  end if;
  return s;
end $$;

create or replace function public._digits(s text)
returns text language sql immutable
set search_path = public, pg_temp
as $$ select regexp_replace(coalesce(s, ''), '\D', '', 'g') $$;

-- Enum payload field with an exact allowed set (DTO @IsEnum/@IsIn).
create or replace function public._payload_enum(
  payload jsonb, key text, allowed text[], required boolean)
returns text language plpgsql immutable
set search_path = public, pg_temp
as $$
declare s text := public._payload_text(payload, key, 1, 64, required);
begin
  if s is null then return null; end if;
  if not (s = any (allowed)) then
    raise exception '% must be one of the following values: %',
      key, array_to_string(allowed, ', ') using errcode = '22023';
  end if;
  return s;
end $$;

-- ---------------------------------------------------------------------------
-- Row -> NestJS JSON shapes (timestamps ISO Z; nested selects where the
-- Nest service includes them; announcement/template/notification use the
-- services' frontend-spelling maps).
-- ---------------------------------------------------------------------------
create or replace function public._triage_json(t public."TriageCase")
returns jsonb language sql stable security definer
set search_path = public, pg_temp
as $$
  select to_jsonb(t) || jsonb_build_object(
    'verdictAt', public._iso_z(t."verdictAt"),
    'createdAt', public._iso_z(t."createdAt"),
    'updatedAt', public._iso_z(t."updatedAt"),
    'pet', (select jsonb_build_object(
              'id', p.id, 'name', p.name, 'petCode', p."petCode",
              'species', p.species, 'breed', p.breed,
              'ownerId', p."ownerId", 'ownerName', p."ownerName",
              'owner', (select jsonb_build_object(
                          'id', c.id, 'name', c.name, 'phone', c.phone,
                          'email', c.email)
                          from public."Client" c where c.id = p."ownerId"))
              from public."Pet" p where p.id = t."petId"),
    'verdictBy', (select jsonb_build_object(
                    'id', u.id, 'name', u.name, 'role', u.role)
                    from public."User" u where u.id = t."verdictById"))
$$;

create or replace function public._thread_message_json(m public."ThreadMessage")
returns jsonb language sql stable
set search_path = public, pg_temp
as $$
  select to_jsonb(m) || jsonb_build_object(
    'at', public._iso_z(m.at),
    'createdAt', public._iso_z(m."createdAt"))
$$;

create or replace function public._thread_json(t public."Thread")
returns jsonb language sql stable security definer
set search_path = public, pg_temp
as $$
  select to_jsonb(t) || jsonb_build_object(
    'createdAt', public._iso_z(t."createdAt"),
    'updatedAt', public._iso_z(t."updatedAt"),
    'pet', (select jsonb_build_object(
              'id', p.id, 'name', p.name, 'petCode', p."petCode")
              from public."Pet" p where p.id = t."petId"),
    'assignee', (select jsonb_build_object(
                   'id', u.id, 'name', u.name, 'role', u.role,
                   'clinicalRole', u."clinicalRole")
                   from public."User" u where u.id = t."assigneeId"),
    'lastMessage', (select public._thread_message_json(m)
                      from public."ThreadMessage" m
                     where m."threadId" = t.id
                     order by m.at desc, m."createdAt" desc limit 1))
$$;

create or replace function public._pet_json(p public."Pet")
returns jsonb language sql stable
set search_path = public, pg_temp
as $$
  select to_jsonb(p) || jsonb_build_object(
    'birthDate', public._iso_z(p."birthDate"),
    'createdAt', public._iso_z(p."createdAt"),
    'updatedAt', public._iso_z(p."updatedAt"))
$$;

create or replace function public._client_json(c public."Client")
returns jsonb language sql stable security definer
set search_path = public, pg_temp
as $$
  select to_jsonb(c) || jsonb_build_object(
    'joinedAt', public._iso_z(c."joinedAt"),
    'createdAt', public._iso_z(c."createdAt"),
    'updatedAt', public._iso_z(c."updatedAt"),
    'pets', coalesce((select jsonb_agg(public._pet_json(p)
                                        order by p.name asc)
                        from public."Pet" p where p."ownerId" = c.id),
                      '[]'::jsonb))
$$;

create or replace function public._visit_note_json(n public."VisitNote")
returns jsonb language sql stable
set search_path = public, pg_temp
as $$
  select to_jsonb(n) || jsonb_build_object(
    'createdAt', public._iso_z(n."createdAt"),
    'updatedAt', public._iso_z(n."updatedAt"))
$$;

create or replace function public._reminder_json(r public."Reminder")
returns jsonb language sql stable security definer
set search_path = public, pg_temp
as $$
  select to_jsonb(r) || jsonb_build_object(
    'sentAt', public._iso_z(r."sentAt"),
    'createdAt', public._iso_z(r."createdAt"),
    'updatedAt', public._iso_z(r."updatedAt"),
    'pet', (select jsonb_build_object(
              'id', p.id, 'name', p.name, 'petCode', p."petCode")
              from public."Pet" p where p.id = r."petId"))
$$;

-- templates.service mapTemplate (frontend channel spelling).
create or replace function public._template_json(t public."MessageTemplate")
returns jsonb language sql immutable
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', t.id, 'name', t.name,
    'channel', case t.channel when 'SMS' then 'SMS'
                              when 'PUSH' then 'Push' else 'Both' end,
    'category', t.category, 'body', t.body)
$$;

-- announcements.service mapAnnouncement (frontend spellings).
create or replace function public._announcement_json(a public."Announcement")
returns jsonb language sql stable
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', a.id, 'title', a.title, 'body', a.body,
    'audience', case a.audience when 'ALL' then 'all'
                                when 'APP_USERS' then 'app-users'
                                else 'awaiting-pickup' end,
    'channel', case coalesce(a.channel, 'IN_APP')
                 when 'SMS' then 'sms' when 'EMAIL' then 'email'
                 when 'PUSH' then 'push' else 'in-app' end,
    'status', lower(a.status::text),
    'createdAt', public._iso_z(a."createdAt"),
    'sentAt', public._iso_z(a."sentAt"),
    'scheduledFor', a."scheduledFor",
    'audienceCount', a."audienceCount")
$$;

-- notifications.service mapNotification (frontend spellings).
create or replace function public._notification_json(n public."ClinicNotification")
returns jsonb language sql stable
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', n.id, 'kind', lower(n.kind::text), 'title', n.title,
    'body', n.body, 'at', public._iso_z(n.at), 'read', n.read,
    'href', n.href, 'urgent', n.urgent,
    'reminderScope', case when n."reminderScope" is null then null
                          else lower(n."reminderScope"::text) end,
    'actorId', n."actorId", 'recipientUserId', n."recipientUserId",
    'recipientRole', case n."recipientRole"
                       when 'SUPER_ADMIN' then 'superAdmin'
                       when 'ADMIN' then 'admin'
                       when 'DOCTOR' then 'vet'
                       when 'STAFF_GROOMER' then 'staffGroomer' end,
    'sourceRef', n."sourceRef", 'event', n.event)
$$;

-- notificationVisible parity (notifications.service): admin/super see
-- all; recipient wins; own echo hidden for non-admins; recipientRole
-- next; then the legacy kind table.
create or replace function public._notification_visible(
  me public.profiles, n public."ClinicNotification")
returns boolean language plpgsql immutable
set search_path = public, pg_temp
as $$
begin
  if me.access_role in ('SUPER_ADMIN', 'ADMIN') then return true; end if;
  if n."recipientUserId" is not null then
    return n."recipientUserId" = me.legacy_user_id;
  end if;
  if n."actorId" is not null and n."actorId" = me.legacy_user_id then
    return false;
  end if;
  if n."recipientRole" is not null then
    return n."recipientRole"::text = me.access_role::text;
  end if;
  return case n.kind::text
    when 'BOOKING' then me.access_role = 'DOCTOR'
    when 'TRIAGE' then me.access_role = 'DOCTOR' and n.urgent is true
    when 'INBOX' then true
    when 'ORDER' then me.access_role = 'STAFF_GROOMER'
    when 'INVENTORY' then me.access_role = 'STAFF_GROOMER'
    when 'REMINDER' then
      (me.access_role = 'DOCTOR' and n."reminderScope" = 'CLINICAL')
      or (me.access_role = 'STAFF_GROOMER'
          and n."reminderScope" = 'GROOMING')
    when 'ANNOUNCEMENT' then true
    else false  -- TEAM is admin-only
  end;
end $$;

-- Visible notification list for mark-all/restore returns: list() parity,
-- including the caller's per-kind prefs on the legacy User row
-- (normalizePrefs: absent/non-boolean = on).
create or replace function public._visible_notifications_json(me public.profiles)
returns jsonb language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare prefs jsonb;
begin
  select u."notificationPrefs" into prefs
    from public."User" u where u.id = me.legacy_user_id;
  return (select coalesce(jsonb_agg(public._notification_json(n)
                                    order by n.at desc), '[]'::jsonb)
            from public."ClinicNotification" n
           where public._notification_visible(me, n)
             and case when jsonb_typeof(prefs -> lower(n.kind::text)) = 'boolean'
                      then (prefs ->> lower(n.kind::text))::boolean
                      else true end);
end $$;

revoke all on function public._actor_clinical_role(public.profiles)
  from public, anon, authenticated;
revoke all on function public._chat_author(public.profiles)
  from public, anon, authenticated;
revoke all on function public._payload_num(jsonb, text, numeric, numeric, boolean)
  from public, anon, authenticated;
revoke all on function public._payload_date(jsonb, text, text)
  from public, anon, authenticated;
revoke all on function public._digits(text)
  from public, anon, authenticated;
revoke all on function public._payload_enum(jsonb, text, text[], boolean)
  from public, anon, authenticated;
revoke all on function public._triage_json(public."TriageCase")
  from public, anon, authenticated;
revoke all on function public._thread_message_json(public."ThreadMessage")
  from public, anon, authenticated;
revoke all on function public._thread_json(public."Thread")
  from public, anon, authenticated;
revoke all on function public._pet_json(public."Pet")
  from public, anon, authenticated;
revoke all on function public._client_json(public."Client")
  from public, anon, authenticated;
revoke all on function public._visit_note_json(public."VisitNote")
  from public, anon, authenticated;
revoke all on function public._reminder_json(public."Reminder")
  from public, anon, authenticated;
revoke all on function public._template_json(public."MessageTemplate")
  from public, anon, authenticated;
revoke all on function public._announcement_json(public."Announcement")
  from public, anon, authenticated;
revoke all on function public._notification_json(public."ClinicNotification")
  from public, anon, authenticated;
revoke all on function public._notification_visible(public.profiles, public."ClinicNotification")
  from public, anon, authenticated;
revoke all on function public._visible_notifications_json(public.profiles)
  from public, anon, authenticated;

-- ===========================================================================
-- Triage (Admin/Doctor only; AI suggestion is staff-entered or a server
-- default — suggestion only, the verdict is the authority)
-- ===========================================================================

create or replace function public._triage_must_find(p_id text)
returns public."TriageCase" language plpgsql security definer
set search_path = public, pg_temp
as $$
declare t public."TriageCase";
begin
  select c.* into t from public."TriageCase" c where c.id = p_id for update;
  if t.id is null then
    raise exception 'Unknown triage case %', p_id using errcode = 'P0002';
  end if;
  return t;
end $$;
revoke all on function public._triage_must_find(text)
  from public, anon, authenticated;

-- notifyReviewed parity: clear awaiting-review, emit the review row.
create or replace function public._notify_triage_reviewed(
  me public.profiles, t public."TriageCase",
  p_event text, p_title text, p_body text, p_urgent boolean)
returns void language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  perform public.notify_retract(jsonb_build_object(
    'dedupeKey', 'triage:awaiting-review:' || t.id));
  perform public.notify_emit(jsonb_build_object(
    'kind', 'TRIAGE', 'title', p_title, 'body', p_body, 'href', '/triage',
    'urgent', p_urgent, 'actorId', me.legacy_user_id,
    'sourceRef', 'triage:' || t.id, 'event', p_event,
    'dedupeKey', 'triage:' || replace(p_event, 'triage-', '') || ':' || t.id,
    'gate', 'triageAlerts'));
end $$;
revoke all on function public._notify_triage_reviewed(
  public.profiles, public."TriageCase", text, text, text, boolean)
  from public, anon, authenticated;

create or replace function public.create_triage_case(payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  pet public."Pet";
  v_pet_id text; v_summary text; v_urgency text;
  v_recommendation text; v_route text;
  created public."TriageCase";
begin
  perform public._require_cap('triageConfirm');
  me := public._actor();
  perform public._reject_unknown_keys(payload, array[
    'petId','summary','urgency','recommendation','route']);
  v_pet_id := public._payload_text(payload, 'petId', 1, 64, true);
  v_summary := btrim(public._payload_text(payload, 'summary', 1, 1000, true));
  if v_summary = '' then
    raise exception 'Describe the symptoms first.' using errcode = '22023';
  end if;
  v_urgency := public._payload_enum(payload, 'urgency',
    array['LOW','MODERATE','HIGH','URGENT'], true);
  v_recommendation := nullif(btrim(coalesce(
    public._payload_text(payload, 'recommendation', 0, 1000, false), '')), '');
  v_route := public._payload_enum(payload, 'route',
    array['BOOK','CHAT','HOME_CARE','EMERGENCY'], false);
  select p.* into pet from public."Pet" p where p.id = v_pet_id;
  if pet.id is null then
    raise exception 'Unknown pet %.', v_pet_id using errcode = 'P0002';
  end if;
  -- DEFAULT_SUGGESTION parity when staff omit the suggestion fields.
  if v_recommendation is null then
    v_recommendation := case v_urgency
      when 'LOW' then 'Monitor at home and watch for changes — book a visit if it worsens.'
      when 'MODERATE' then 'Chat with the clinic so the team can advise on next steps.'
      when 'HIGH' then 'Book a visit at the clinic — a vet should take a look.'
      else 'Call the clinic now — this needs urgent attention.' end;
  end if;
  if v_route is null then
    v_route := case v_urgency
      when 'LOW' then 'HOME_CARE' when 'MODERATE' then 'CHAT'
      when 'HIGH' then 'BOOK' else 'EMERGENCY' end;
  end if;
  insert into public."TriageCase"
    (id, "petId", summary, urgency, recommendation, route, "reviewStatus",
     "createdAt", "updatedAt")
  values
    (public._new_id(), pet.id, v_summary,
     v_urgency::public."TriageUrgency", v_recommendation,
     v_route::public."TriageRoute", 'NEW',
     public._now_utc(), public._now_utc())
  returning * into created;
  perform public.audit_write(
    'Created triage case', created.id || ' · ' || v_summary,
    'Triage case for ' || pet.name || ' (' || lower(v_urgency)
      || ' urgency) created by ' || me.name
      || '; suggestion only, awaiting verdict.');
  perform public.notify_emit(jsonb_build_object(
    'kind', 'TRIAGE',
    'title', case when v_urgency in ('HIGH','URGENT')
                  then 'Urgent triage case awaiting review'
                  else 'Triage case awaiting review' end,
    'body', pet.name || ' — ' || v_summary || ' (' || lower(v_urgency)
            || ' urgency), added by ' || me.name || '.',
    'href', '/triage', 'urgent', v_urgency in ('HIGH','URGENT'),
    'actorId', me.legacy_user_id, 'sourceRef', 'triage:' || created.id,
    'event', 'triage-awaiting-review',
    'dedupeKey', 'triage:awaiting-review:' || created.id,
    'gate', 'triageAlerts'));
  return public._triage_json(created);
end $$;

-- Undo of create: unreviewed only.
create or replace function public.delete_triage_case(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles; t public."TriageCase";
begin
  perform public._require_cap('triageConfirm');
  me := public._actor();
  t := public._triage_must_find(p_id);
  if t."reviewStatus" = 'REVIEWED' then
    raise exception 'Triage case % was already reviewed and cannot be deleted.',
      p_id using errcode = '23505';
  end if;
  delete from public."TriageCase" where id = p_id;
  perform public.audit_write(
    'Deleted triage case', p_id || ' · ' || t.summary,
    'Unreviewed triage case deleted by ' || me.name || ' (undo of create).');
  perform public.notify_retract(jsonb_build_object(
    'dedupeKey', 'triage:awaiting-review:' || p_id));
  return jsonb_build_object('ok', true, 'id', p_id);
end $$;

create or replace function public.record_triage_verdict(
  p_id text, payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles; t public."TriageCase";
  v_verdict text; v_note text; updated public."TriageCase";
begin
  perform public._require_cap('triageConfirm');
  me := public._actor();
  perform public._reject_unknown_keys(payload, array['verdict','note']);
  v_verdict := public._payload_enum(payload, 'verdict',
    array['CONFIRMED','ADJUSTED','DISMISSED'], true);
  v_note := btrim(coalesce(
    public._payload_text(payload, 'note', 0, 1000, false), ''));
  t := public._triage_must_find(p_id);
  if t."reviewStatus" = 'REVIEWED' then
    raise exception 'Triage case % was already reviewed', p_id
      using errcode = '23505';
  end if;
  update public."TriageCase" set
    "reviewStatus" = 'REVIEWED',
    verdict = v_verdict::public."TriageVerdict",
    "verdictById" = me.legacy_user_id, "verdictNote" = v_note,
    "verdictAt" = public._now_utc(), "previousUrgency" = t.urgency,
    "updatedAt" = public._now_utc()
  where id = p_id returning * into updated;
  perform public.audit_write(
    'Reviewed triage', p_id || ' · ' || t.summary,
    'Verdict ' || lower(v_verdict) || ' recorded by ' || me.name || '.');
  perform public._notify_triage_reviewed(me, t, 'triage-verdict',
    'Triage verdict recorded',
    t.summary || ' — verdict ' || lower(v_verdict) || ' by ' || me.name
      || ', ' || lower(t.urgency::text) || ' urgency.',
    t.urgency in ('HIGH','URGENT'));
  return public._triage_json(updated);
end $$;

create or replace function public.override_triage_urgency(
  p_id text, payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles; t public."TriageCase";
  v_urgency text; v_note text; updated public."TriageCase";
begin
  perform public._require_cap('triageOverride');
  me := public._actor();
  perform public._reject_unknown_keys(payload, array['urgency','note']);
  v_urgency := public._payload_enum(payload, 'urgency',
    array['LOW','MODERATE','HIGH','URGENT'], true);
  v_note := btrim(coalesce(
    public._payload_text(payload, 'note', 0, 1000, false), ''));
  t := public._triage_must_find(p_id);
  if t."reviewStatus" = 'REVIEWED' then
    raise exception 'Triage case % was already reviewed', p_id
      using errcode = '23505';
  end if;
  if v_note = '' then
    raise exception 'Add a note so the clinic team knows why.'
      using errcode = '22023';
  end if;
  update public."TriageCase" set
    urgency = v_urgency::public."TriageUrgency",
    "previousUrgency" = t.urgency, "reviewStatus" = 'REVIEWED',
    verdict = 'ADJUSTED', "verdictById" = me.legacy_user_id,
    "verdictNote" = v_note, "verdictAt" = public._now_utc(),
    "updatedAt" = public._now_utc()
  where id = p_id returning * into updated;
  perform public.audit_write(
    'Reviewed triage', p_id || ' · ' || t.summary,
    'Urgency overridden ' || lower(t.urgency::text) || ' → '
      || lower(v_urgency) || ' by ' || me.name || ': ' || v_note);
  perform public._notify_triage_reviewed(me, t, 'triage-override',
    case when v_urgency in ('HIGH','URGENT')
         then 'Urgent triage case: urgency overridden'
         else 'Triage urgency overridden' end,
    t.summary || ' — urgency ' || lower(t.urgency::text) || ' → '
      || lower(v_urgency) || ' by ' || me.name || '. ' || v_note,
    v_urgency in ('HIGH','URGENT'));
  return public._triage_json(updated);
end $$;

-- Escalate: booking = REQUEST_PENDING Vet Consultation (sv1) tomorrow
-- 10:00 Asia/Manila assigned to the vet (caller when Doctor, else first
-- active DOCTOR/VET by createdAt); callback = verdict only. Both record
-- ADJUSTED. No overlap rejection (Nest parity — pending request).
create or replace function public.escalate_triage(p_id text, payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles; t public."TriageCase";
  v_kind text; v_note text; updated public."TriageCase";
  vet_id text; service public."Service";
  appt public."Appointment"; start_ts timestamp;
begin
  perform public._require_cap('triageOverride');
  me := public._actor();
  perform public._reject_unknown_keys(payload, array['kind','note']);
  v_kind := public._payload_enum(payload, 'kind',
    array['booking','callback'], true);
  v_note := btrim(coalesce(
    public._payload_text(payload, 'note', 0, 1000, false), ''));
  t := public._triage_must_find(p_id);
  if t."reviewStatus" = 'REVIEWED' then
    raise exception 'Triage case % was already reviewed', p_id
      using errcode = '23505';
  end if;
  if v_kind = 'booking' then
    if me.access_role = 'DOCTOR' then
      vet_id := me.legacy_user_id;
    else
      select u.id into vet_id from public."User" u
       where u.role = 'DOCTOR' and u."clinicalRole" = 'VET'
         and u.status = 'ACTIVE'
       order by u."createdAt" asc limit 1;
    end if;
    if vet_id is null then
      raise exception 'No active vet is available for the escalation booking.'
        using errcode = '22023';
    end if;
    select s.* into service from public."Service" s where s.id = 'sv1';
    if service.id is null or not service.active then
      raise exception 'The Vet Consultation service (sv1) is not available in the catalog.'
        using errcode = '22023';
    end if;
    if service."priceCentavos" < 0 or service."priceCentavos" % 100 <> 0 then
      raise exception '% is priced at % centavos, which is not a whole number of pesos; fix the catalog price before booking it.',
        service.name, service."priceCentavos" using errcode = '22023';
    end if;
    -- Tomorrow 10:00 Asia/Manila = tomorrow 02:00 naive UTC (no DST).
    start_ts := (((now() at time zone 'Asia/Manila')::date + 1)::timestamp
                 + interval '2 hours');
    insert into public."Appointment"
      (id, "petId", "serviceId", "serviceName", "serviceKind", "staffId",
       start, "durationMinutes", status, price, "sickPet", "triageSummary",
       "createdAt", "updatedAt")
    values
      (public._new_id(), t."petId", service.id, service.name,
       (case when service.role = 'GROOMER' then 'GROOMING'
             else 'CLINICAL' end)::public."ServiceKind",
       vet_id, start_ts, service."durationMinutes", 'REQUEST_PENDING',
       service."priceCentavos" / 100, true, t.summary,
       public._now_utc(), public._now_utc())
    returning * into appt;
  end if;
  update public."TriageCase" set
    "reviewStatus" = 'REVIEWED', verdict = 'ADJUSTED',
    "verdictById" = me.legacy_user_id,
    "verdictNote" = case when v_kind = 'booking'
                         then 'Escalated to booking. ' || v_note
                         else 'Callback requested. ' || v_note end,
    "verdictAt" = public._now_utc(), "previousUrgency" = t.urgency,
    "escalationAppointmentId" = appt.id, "updatedAt" = public._now_utc()
  where id = p_id returning * into updated;
  perform public.audit_write(
    'Reviewed triage', p_id || ' · ' || t.summary,
    case when v_kind = 'booking'
         then 'Escalated to booking ' || appt.id || ' by ' || me.name || '.'
         else 'Callback requested by ' || me.name || '.' end);
  perform public._notify_triage_reviewed(me, t,
    case when v_kind = 'booking' then 'triage-escalate-booking'
         else 'triage-escalate-callback' end,
    case when v_kind = 'booking' then 'Triage case escalated to booking'
         else 'Triage callback requested' end,
    t.summary || ' — '
      || case when v_kind = 'booking'
              then 'escalated to a booking by ' || me.name || '.'
              else 'callback requested by ' || me.name || '.' end
      || case when v_note <> '' then ' ' || v_note else '' end,
    t.urgency in ('HIGH','URGENT'));
  if v_kind = 'booking' then
    perform public.notify_emit(jsonb_build_object(
      'kind', 'BOOKING', 'title', 'Booking request needs a decision',
      'body', appt."serviceName" || ' from triage escalation, '
              || to_char(appt.start, 'YYYY-MM-DD') || '. ' || t.summary,
      'href', '/bookings', 'actorId', me.legacy_user_id,
      'recipientRole', 'DOCTOR',
      'sourceRef', 'appointment:' || appt.id, 'event', 'booking-request',
      'dedupeKey', 'booking:needs-decision:' || appt.id,
      'gate', 'bookingRequests'));
  end if;
  return public._triage_json(updated);
end $$;

-- Undo verdict: back to queue, pre-verdict urgency restored, escalation
-- booking (only that one) removed, review notifications retracted;
-- urgent cases re-emit awaiting-review (Nest parity).
create or replace function public.undo_triage_verdict(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles; t public."TriageCase";
  updated public."TriageCase"; restored text;
begin
  perform public._require_cap('triageConfirm');
  me := public._actor();
  t := public._triage_must_find(p_id);
  if t."reviewStatus" <> 'REVIEWED' then
    raise exception 'Nothing to undo for triage case %', p_id
      using errcode = '23505';
  end if;
  if t."escalationAppointmentId" is not null then
    delete from public."Appointment"
     where id = t."escalationAppointmentId";
  end if;
  restored := coalesce(t."previousUrgency"::text, t.urgency::text);
  update public."TriageCase" set
    "reviewStatus" = 'NEW', verdict = null, "verdictById" = null,
    "verdictNote" = null, "verdictAt" = null,
    urgency = restored::public."TriageUrgency",
    "previousUrgency" = null, "escalationAppointmentId" = null,
    "updatedAt" = public._now_utc()
  where id = p_id returning * into updated;
  perform public.audit_write(
    'Undid triage verdict', p_id || ' · ' || t.summary,
    'Triage case returned to the unreviewed queue by ' || me.name || '.');
  perform public.notify_retract(jsonb_build_object(
    'sourceRef', 'triage:' || p_id,
    'events', jsonb_build_array('triage-verdict','triage-override',
      'triage-escalate-booking','triage-escalate-callback')));
  if t."escalationAppointmentId" is not null then
    perform public.notify_retract(jsonb_build_object(
      'dedupeKey', 'booking:needs-decision:' || t."escalationAppointmentId"));
  end if;
  if restored in ('HIGH','URGENT') then
    perform public.notify_emit(jsonb_build_object(
      'kind', 'TRIAGE', 'title', 'Urgent triage case awaiting review',
      'body', t.summary || ' — ' || lower(restored)
              || ' urgency, back in the review queue.',
      'href', '/triage', 'urgent', true,
      'actorId', me.legacy_user_id, 'sourceRef', 'triage:' || p_id,
      'event', 'triage-awaiting-review',
      'dedupeKey', 'triage:awaiting-review:' || p_id,
      'gate', 'triageAlerts'));
  end if;
  return public._triage_json(updated);
end $$;

-- ===========================================================================
-- Inbox (all-role capability, no per-assignee scoping; assignment is a
-- work-routing label. Assigned-threads read is Admin/Super only.)
-- ===========================================================================

create or replace function public._thread_must_find(p_id text)
returns public."Thread" language plpgsql security definer
set search_path = public, pg_temp
as $$
declare t public."Thread";
begin
  select th.* into t from public."Thread" th where th.id = p_id for update;
  if t.id is null then
    raise exception 'Unknown thread %', p_id using errcode = 'P0002';
  end if;
  return t;
end $$;
revoke all on function public._thread_must_find(text)
  from public, anon, authenticated;

-- notifyAssigned parity: replace any previous assignment row.
create or replace function public._notify_thread_assigned(
  me public.profiles, t public."Thread",
  assignee_id text, assignee_name text)
returns void language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  perform public.notify_retract(jsonb_build_object(
    'sourceRef', 'thread:' || t.id, 'event', 'thread-assigned'));
  perform public.notify_emit(jsonb_build_object(
    'kind', 'INBOX', 'title', 'Inbox thread assigned to you',
    'body', t.title || ' — assigned'
            || coalesce(' to ' || assignee_name, '')
            || ' by ' || me.name || '.',
    'href', '/inbox', 'actorId', me.legacy_user_id,
    'recipientUserId', assignee_id, 'sourceRef', 'thread:' || t.id,
    'event', 'thread-assigned',
    'dedupeKey', 'inbox:assign:' || t.id));
end $$;
revoke all on function public._notify_thread_assigned(
  public.profiles, public."Thread", text, text)
  from public, anon, authenticated;

create or replace function public._must_find_assignee(staff_id text)
returns public."User" language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare u public."User";
begin
  select usr.* into u from public."User" usr where usr.id = staff_id;
  if u.id is null then
    raise exception 'Staff member not found.' using errcode = 'P0002';
  end if;
  if u.status <> 'ACTIVE' or u."clinicalRole" is null then
    raise exception '% is not an active clinical staff member.', u.name
      using errcode = '22023';
  end if;
  return u;
end $$;
revoke all on function public._must_find_assignee(text)
  from public, anon, authenticated;

-- Staff-started thread; pet must belong to the client (IDOR). Creator is
-- assignee when clinical. No notification (outbound staff message).
create or replace function public.create_thread(payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles; client public."Client"; pet public."Pet";
  v_client_id text; v_pet_id text; v_subject text; v_text text;
  created public."Thread";
begin
  perform public._require_cap('inbox');
  me := public._actor();
  perform public._reject_unknown_keys(payload, array[
    'clientId','petId','subject','message']);
  v_client_id := public._payload_text(payload, 'clientId', 1, 64, true);
  v_pet_id := public._payload_text(payload, 'petId', 1, 64, false);
  v_subject := btrim(public._payload_text(payload, 'subject', 1, 120, true));
  v_text := btrim(public._payload_text(payload, 'message', 1, 4000, true));
  select c.* into client from public."Client" c where c.id = v_client_id;
  if client.id is null then
    raise exception 'Client not found.' using errcode = 'P0002';
  end if;
  if v_subject = '' then
    raise exception 'Enter a subject.' using errcode = '22023';
  end if;
  if v_text = '' then
    raise exception 'Enter a message.' using errcode = '22023';
  end if;
  if v_pet_id is not null then
    select p.* into pet from public."Pet" p where p.id = v_pet_id;
    if pet.id is null then
      raise exception 'Pet not found.' using errcode = 'P0002';
    end if;
    if pet."ownerId" is distinct from client.id then
      raise exception '% does not belong to %.', pet.name, client.name
        using errcode = '22023';
    end if;
  end if;
  insert into public."Thread"
    (id, title, subtitle, unread, "petId", "clientId", "assigneeId",
     "createdAt", "updatedAt")
  values
    (public._new_id(), v_subject,
     case when pet.id is not null
          then client.name || ' · ' || pet.name else client.name end,
     false, pet.id, client.id,
     case when public._actor_clinical_role(me) is not null
          then me.legacy_user_id end,
     public._now_utc(), public._now_utc())
  returning * into created;
  insert into public."ThreadMessage"
    (id, "threadId", author, "authorUserId", text, at, kind, "sentByMe",
     "createdAt")
  values
    (public._new_id(), created.id,
     public._chat_author(me)::public."ChatAuthor", me.legacy_user_id,
     v_text, public._now_utc(), 'TEXT', false, public._now_utc());
  perform public.audit_write(
    'Started inbox thread', v_subject,
    'Thread "' || v_subject || '" to ' || client.name
      || ' started by ' || me.name || '.');
  return public._thread_json(created) || jsonb_build_object(
    'messages', (select coalesce(jsonb_agg(
                    public._thread_message_json(m) order by m.at asc),
                    '[]'::jsonb)
                   from public."ThreadMessage" m
                  where m."threadId" = created.id));
end $$;

-- Undo of create: refused once replies/customer messages exist.
create or replace function public.delete_thread(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles; t public."Thread"; n int; customer int;
begin
  perform public._require_cap('inbox');
  me := public._actor();
  t := public._thread_must_find(p_id);
  select count(*), count(*) filter (where m."sentByMe")
    into n, customer
    from public."ThreadMessage" m where m."threadId" = p_id;
  if n > 1 or customer > 0 then
    raise exception 'That conversation has replies and cannot be deleted.'
      using errcode = '23505';
  end if;
  delete from public."Thread" where id = p_id;
  perform public.audit_write(
    'Deleted inbox thread', t.title,
    'Thread "' || t.title || '" deleted by ' || me.name || '.');
  perform public.notify_retract(jsonb_build_object(
    'sourceRef', 'thread:' || p_id, 'event', 'thread-assigned'));
  return jsonb_build_object('ok', true);
end $$;

-- Staff reply; author derives from caller's clinical role; marks read.
create or replace function public.send_thread_reply(
  p_thread_id text, payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles; t public."Thread"; v_text text;
  msg public."ThreadMessage";
begin
  perform public._require_cap('inbox');
  me := public._actor();
  perform public._reject_unknown_keys(payload, array['text']);
  v_text := btrim(public._payload_text(payload, 'text', 1, 4000, true));
  t := public._thread_must_find(p_thread_id);
  if v_text = '' then
    raise exception 'Enter a reply.' using errcode = '22023';
  end if;
  insert into public."ThreadMessage"
    (id, "threadId", author, "authorUserId", text, at, kind, "sentByMe",
     "createdAt")
  values
    (public._new_id(), p_thread_id,
     public._chat_author(me)::public."ChatAuthor", me.legacy_user_id,
     v_text, public._now_utc(), 'TEXT', false, public._now_utc())
  returning * into msg;
  update public."Thread"
     set unread = false, "updatedAt" = public._now_utc()
   where id = p_thread_id;
  perform public.audit_write(
    'Replied to thread', t.title, 'Reply sent by ' || me.name || '.');
  return public._thread_message_json(msg);
end $$;

create or replace function public.delete_thread_reply(
  p_thread_id text, p_message_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles; t public."Thread";
  msg public."ThreadMessage"; remaining int;
begin
  perform public._require_cap('inbox');
  me := public._actor();
  t := public._thread_must_find(p_thread_id);
  select m.* into msg from public."ThreadMessage" m
   where m.id = p_message_id for update;
  if msg.id is null or msg."threadId" <> p_thread_id then
    raise exception 'That reply is already gone.' using errcode = 'P0002';
  end if;
  select count(*) into remaining from public."ThreadMessage" m
   where m."threadId" = p_thread_id and m.id <> p_message_id;
  if remaining = 0 then
    raise exception 'Cannot delete the only message in a thread.'
      using errcode = '23505';
  end if;
  delete from public."ThreadMessage" where id = p_message_id;
  perform public.audit_write(
    'Deleted reply', t.title, 'Reply deleted by ' || me.name || '.');
  return jsonb_build_object(
    'ok', true, 'message', public._thread_message_json(msg));
end $$;

-- Exact snapshot re-insert (Undo of reply delete).
create or replace function public.restore_thread_reply(
  p_thread_id text, payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles; t public."Thread"; msg public."ThreadMessage";
  v_id text; v_author text; v_text text; v_at timestamp; v_kind text;
  v_pet_id text; v_sent boolean;
begin
  perform public._require_cap('inbox');
  me := public._actor();
  perform public._reject_unknown_keys(payload, array[
    'id','author','text','at','kind','petId','sentByMe']);
  v_id := public._payload_text(payload, 'id', 1, 64, true);
  v_author := public._payload_enum(payload, 'author',
    array['AI','VET_ASSISTANT','VET','GROOMER'], true);
  v_text := public._payload_text(payload, 'text', 0, 4000, true);
  v_at := public._payload_ts(payload, 'at', true);
  v_kind := public._payload_enum(payload, 'kind',
    array['TEXT','IMAGE','TRIAGE_HANDOFF','SYSTEM'], true);
  v_pet_id := public._payload_text(payload, 'petId', 0, 64, false);
  v_sent := public._payload_bool(payload, 'sentByMe', true);
  t := public._thread_must_find(p_thread_id);
  if exists (select 1 from public."ThreadMessage" m where m.id = v_id) then
    raise exception 'That reply is already there.' using errcode = '23505';
  end if;
  if v_pet_id is not null and not exists (
       select 1 from public."Pet" p where p.id = v_pet_id) then
    raise exception 'Unknown pet %.', v_pet_id using errcode = 'P0002';
  end if;
  insert into public."ThreadMessage"
    (id, "threadId", author, "authorUserId", text, at, kind, "petId",
     "sentByMe", "createdAt")
  values
    (v_id, p_thread_id, v_author::public."ChatAuthor",
     case when v_sent or v_author = 'AI' then null
          else me.legacy_user_id end,
     v_text, v_at, v_kind::public."ChatKind", v_pet_id, v_sent,
     public._now_utc())
  returning * into msg;
  perform public.audit_write(
    'Restored reply', t.title, 'Reply restored by ' || me.name || '.');
  return jsonb_build_object(
    'ok', true, 'message', public._thread_message_json(msg));
end $$;

create or replace function public.assign_thread(
  p_thread_id text, payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles; t public."Thread"; assignee public."User";
  updated public."Thread";
begin
  perform public._require_cap('inbox');
  me := public._actor();
  perform public._reject_unknown_keys(payload, array['staffId']);
  t := public._thread_must_find(p_thread_id);
  assignee := public._must_find_assignee(
    public._payload_text(payload, 'staffId', 1, 64, true));
  update public."Thread"
     set "assigneeId" = assignee.id, "updatedAt" = public._now_utc()
   where id = p_thread_id returning * into updated;
  perform public.audit_write(
    'Assigned thread', t.title,
    'Assigned to ' || assignee.name || ' by ' || me.name || '.');
  perform public._notify_thread_assigned(me, t, assignee.id, assignee.name);
  return jsonb_build_object(
    'thread', public._thread_json(updated),
    'previousAssigneeId', t."assigneeId");
end $$;

create or replace function public.unassign_thread(p_thread_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles; t public."Thread"; updated public."Thread";
begin
  perform public._require_cap('inbox');
  me := public._actor();
  t := public._thread_must_find(p_thread_id);
  update public."Thread"
     set "assigneeId" = null, "updatedAt" = public._now_utc()
   where id = p_thread_id returning * into updated;
  perform public.audit_write(
    'Unassigned thread', t.title,
    'Assignment cleared by ' || me.name || '.');
  perform public.notify_retract(jsonb_build_object(
    'sourceRef', 'thread:' || p_thread_id, 'event', 'thread-assigned'));
  return public._thread_json(updated);
end $$;

create or replace function public.restore_thread_assignment(
  p_thread_id text, payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles; t public."Thread"; updated public."Thread";
  v_assignee text;
begin
  perform public._require_cap('inbox');
  me := public._actor();
  perform public._reject_unknown_keys(payload, array['assigneeId']);
  v_assignee := public._payload_text(payload, 'assigneeId', 0, 64, false);
  t := public._thread_must_find(p_thread_id);
  if v_assignee is not null then
    perform public._must_find_assignee(v_assignee);
  end if;
  update public."Thread"
     set "assigneeId" = v_assignee, "updatedAt" = public._now_utc()
   where id = p_thread_id returning * into updated;
  perform public.audit_write(
    'Restored thread assignment', t.title,
    'Assignment restored by ' || me.name || '.');
  if v_assignee is not null then
    perform public._notify_thread_assigned(me, t, v_assignee, null);
  else
    perform public.notify_retract(jsonb_build_object(
      'sourceRef', 'thread:' || p_thread_id, 'event', 'thread-assigned'));
  end if;
  return public._thread_json(updated);
end $$;

-- Assigned-threads read (reassignment prompt): teamManage + Admin/Super.
create or replace function public.assigned_threads(p_staff_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles;
begin
  perform public._require_cap('teamManage');
  me := public._actor();
  if me.access_role not in ('SUPER_ADMIN', 'ADMIN') then
    raise exception 'Admin only' using errcode = '42501';
  end if;
  return (select coalesce(jsonb_agg(public._thread_json(t)
                                    order by t."createdAt" asc), '[]'::jsonb)
            from public."Thread" t where t."assigneeId" = p_staff_id);
end $$;

-- ===========================================================================
-- Clients (all-role; duplicate phone by digits rejected)
-- ===========================================================================

create or replace function public.register_client(payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  v_name text; v_phone text; v_email text; v_address text;
  v_pet_name text; v_species text; created public."Client";
  pet public."Pet"; code text; tries int := 0;
begin
  perform public._require_cap('clients');
  me := public._actor();
  perform public._reject_unknown_keys(payload, array[
    'name','phone','email','address','firstPetName','firstPetSpecies']);
  v_name := btrim(public._payload_text(payload, 'name', 2, 120, true));
  v_phone := btrim(public._payload_text(payload, 'phone', 7, 32, true));
  v_email := btrim(coalesce(
    public._payload_text(payload, 'email', 0, 160, false), ''));
  v_address := btrim(coalesce(
    public._payload_text(payload, 'address', 0, 300, false), ''));
  v_pet_name := btrim(coalesce(
    public._payload_text(payload, 'firstPetName', 0, 80, false), ''));
  v_species := public._payload_enum(payload, 'firstPetSpecies',
    array['dog','cat'], false);
  if length(v_name) < 2 then
    raise exception 'Enter the client''s full name.' using errcode = '22023';
  end if;
  if length(public._digits(v_phone)) < 7 then
    raise exception 'Enter a valid phone number.' using errcode = '22023';
  end if;
  if v_email <> '' and v_email !~ '^\S+@\S+\.\S+$' then
    raise exception 'Enter a valid email address.' using errcode = '22023';
  end if;
  if v_pet_name <> '' and v_species is null then
    raise exception 'Pick dog or cat.' using errcode = '22023';
  end if;
  -- Serialize duplicate-phone check + insert (unique phoneDigits is the
  -- backstop; the advisory lock keeps the friendly error under races).
  perform pg_advisory_xact_lock(
    hashtext('client-phone:' || public._digits(v_phone)));
  if exists (select 1 from public."Client" c
              where c."phoneDigits" = public._digits(v_phone)) then
    raise exception 'A client with this phone number is already registered.'
      using errcode = '23505';
  end if;
  insert into public."Client"
    (id, name, phone, "phoneDigits", email, address, "unlinkedPets",
     "joinedAt", "visitCount", "lifetimeSpend", "noShows",
     "createdAt", "updatedAt")
  values
    (public._new_id(), v_name, v_phone, public._digits(v_phone),
     nullif(v_email, ''), nullif(v_address, ''), '{}',
     public._now_utc(), 0, 0, 0, public._now_utc(), public._now_utc())
  returning * into created;
  if v_pet_name <> '' then
    loop
      tries := tries + 1;
      code := 'CP-' || upper(substr(
        replace(gen_random_uuid()::text, '-', ''), 1, 6));
      begin
        insert into public."Pet"
          (id, name, species, breed, sex, "birthDate", "weightKg",
           "petCode", allergies, "chronicConditions", "ownerId",
           "ownerName", "ownerPhone", "ownerEmail", "ownerAddress",
           "createdAt", "updatedAt")
        values
          (public._new_id(), v_pet_name,
           (case when v_species = 'cat' then 'CAT' else 'DOG' end)
             ::public."Species",
           'Mixed', '—', timestamp '2025-01-01 00:00:00', 0, code,
           '{}', '{}', created.id, v_name, v_phone,
           nullif(v_email, ''), nullif(v_address, ''),
           public._now_utc(), public._now_utc())
        returning * into pet;
        exit;
      exception when unique_violation then
        if tries >= 5 then raise; end if;
      end;
    end loop;
  end if;
  perform public.audit_write(
    'Registered client', v_name || ' · ' || created.id,
    'Client ' || v_name || ' registered by ' || me.name
      || case when pet.id is not null
              then ' with first pet ' || pet.name || '.' else '.' end);
  return public._client_json(created);
end $$;

-- Edit: phone uniqueness (digits, excluding self); pet owner snapshots
-- move in the same transaction. Undo re-PATCHes the snapshot.
create or replace function public.update_client(p_id text, payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles; existing public."Client"; updated public."Client";
  v_name text; v_phone text; v_email text; v_address text;
begin
  perform public._require_cap('clients');
  me := public._actor();
  perform public._reject_unknown_keys(payload, array[
    'name','phone','email','address']);
  select c.* into existing from public."Client" c
   where c.id = p_id for update;
  if existing.id is null then
    raise exception 'Client not found.' using errcode = 'P0002';
  end if;
  v_name := btrim(coalesce(
    public._payload_text(payload, 'name', 2, 120, false), existing.name));
  v_phone := btrim(coalesce(
    public._payload_text(payload, 'phone', 7, 32, false), existing.phone));
  v_email := btrim(coalesce(
    public._payload_text(payload, 'email', 0, 160, false),
    existing.email, ''));
  v_address := btrim(coalesce(
    public._payload_text(payload, 'address', 0, 300, false),
    existing.address, ''));
  if length(v_name) < 2 then
    raise exception 'Enter the client''s full name.' using errcode = '22023';
  end if;
  if length(public._digits(v_phone)) < 7 then
    raise exception 'Enter a valid phone number.' using errcode = '22023';
  end if;
  if v_email <> '' and v_email !~ '^\S+@\S+\.\S+$' then
    raise exception 'Enter a valid email address.' using errcode = '22023';
  end if;
  if public._digits(v_phone) <> existing."phoneDigits" then
    perform pg_advisory_xact_lock(
      hashtext('client-phone:' || public._digits(v_phone)));
    if exists (select 1 from public."Client" c
                where c."phoneDigits" = public._digits(v_phone)
                  and c.id <> p_id) then
      raise exception 'A client with this phone number is already registered.'
        using errcode = '23505';
    end if;
  end if;
  update public."Client" set
    name = v_name, phone = v_phone,
    "phoneDigits" = public._digits(v_phone),
    email = nullif(v_email, ''), address = nullif(v_address, ''),
    "updatedAt" = public._now_utc()
  where id = p_id returning * into updated;
  update public."Pet" set
    "ownerName" = v_name, "ownerPhone" = v_phone,
    "ownerEmail" = nullif(v_email, ''),
    "ownerAddress" = nullif(v_address, ''),
    "updatedAt" = public._now_utc()
  where "ownerId" = p_id;
  perform public.audit_write(
    'Updated client', v_name || ' · ' || p_id,
    'Client ' || existing.name || ' (' || p_id || ') updated by '
      || me.name || '.');
  return public._client_json(updated);
end $$;

-- Undo register: refused once any pet has appointments.
create or replace function public.undo_register_client(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles; client public."Client"; pet_count int;
begin
  perform public._require_cap('clients');
  me := public._actor();
  select c.* into client from public."Client" c
   where c.id = p_id for update;
  if client.id is null then
    raise exception 'Unknown client %', p_id using errcode = 'P0002';
  end if;
  if exists (select 1 from public."Appointment" a
               join public."Pet" p on p.id = a."petId"
              where p."ownerId" = p_id) then
    raise exception 'This client already has appointments; registration can no longer be undone.'
      using errcode = '23505';
  end if;
  select count(*) into pet_count from public."Pet" p
   where p."ownerId" = p_id;
  delete from public."Pet" where "ownerId" = p_id;
  delete from public."Client" where id = p_id;
  perform public.audit_write(
    'Undid client registration', client.name || ' · ' || p_id,
    'Registration of ' || client.name || ' undone by ' || me.name
      || '; ' || pet_count || ' pet record(s) removed.');
  return jsonb_build_object('ok', true);
end $$;

-- ===========================================================================
-- Patients: visit notes + medical records (patientsMedicalEdit:
-- Admin/Doctor/Super; Staff & Groomer denied, overrides consulted)
-- ===========================================================================

create or replace function public._pet_must_find(p_pet_id text)
returns public."Pet" language plpgsql security definer
set search_path = public, pg_temp
as $$
declare pet public."Pet";
begin
  select p.* into pet from public."Pet" p where p.id = p_pet_id for update;
  if pet.id is null then
    raise exception 'Unknown pet %.', p_pet_id using errcode = 'P0002';
  end if;
  return pet;
end $$;
revoke all on function public._pet_must_find(text)
  from public, anon, authenticated;

-- visitNoteData parity: trimmed SOAP, vet defaults to caller name.
create or replace function public._visit_note_fields(
  me public.profiles, payload jsonb)
returns jsonb language plpgsql immutable
set search_path = public, pg_temp
as $$
declare
  v_date text; v_vet text; v_subj text; v_obj text;
  v_assess text; v_plan text; v_discharge text; v_consent boolean;
begin
  perform public._reject_unknown_keys(payload, array[
    'date','vet','subjective','objective','assessment','plan',
    'dischargeInstructions','consentSigned']);
  v_date := public._payload_date(payload, 'date', 'visit date');
  v_vet := nullif(btrim(coalesce(
    public._payload_text(payload, 'vet', 0, 120, false), '')), '');
  v_subj := btrim(public._payload_text(payload, 'subjective', 1, 5000, true));
  v_obj := btrim(coalesce(
    public._payload_text(payload, 'objective', 0, 5000, false), ''));
  v_assess := btrim(public._payload_text(payload, 'assessment', 1, 5000, true));
  v_plan := btrim(public._payload_text(payload, 'plan', 1, 5000, true));
  v_discharge := btrim(coalesce(public._payload_text(
    payload, 'dischargeInstructions', 0, 5000, false), ''));
  v_consent := coalesce(public._payload_bool(payload, 'consentSigned', false),
                        false);
  if v_subj = '' then
    raise exception 'Enter the subjective note.' using errcode = '22023';
  end if;
  if v_assess = '' then
    raise exception 'Enter the assessment.' using errcode = '22023';
  end if;
  if v_plan = '' then
    raise exception 'Enter the plan.' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'date', v_date, 'vet', coalesce(v_vet, me.name),
    'subjective', v_subj, 'objective', v_obj, 'assessment', v_assess,
    'plan', v_plan, 'dischargeInstructions', v_discharge,
    'consentSigned', v_consent);
end $$;
revoke all on function public._visit_note_fields(public.profiles, jsonb)
  from public, anon, authenticated;

create or replace function public.add_visit_note(
  p_pet_id text, payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles; pet public."Pet"; f jsonb;
  note public."VisitNote";
begin
  perform public._require_cap('patientsMedicalEdit');
  me := public._actor();
  pet := public._pet_must_find(p_pet_id);
  f := public._visit_note_fields(me, payload);
  insert into public."VisitNote"
    (id, "petId", "authorId", date, vet, subjective, objective,
     assessment, plan, "dischargeInstructions", "consentSigned",
     "createdAt", "updatedAt")
  values
    (public._new_id(), p_pet_id, me.legacy_user_id, f ->> 'date',
     f ->> 'vet', f ->> 'subjective', f ->> 'objective',
     f ->> 'assessment', f ->> 'plan', f ->> 'dischargeInstructions',
     (f ->> 'consentSigned')::boolean,
     public._now_utc(), public._now_utc())
  returning * into note;
  perform public.audit_write(
    'Added visit note', pet.name || ' · ' || note.id,
    'Visit note for ' || pet.name || ' (' || (f ->> 'date')
      || ') saved by ' || me.name || '.');
  return public._visit_note_json(note);
end $$;

create or replace function public.update_visit_note(
  p_pet_id text, p_note_id text, payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles; pet public."Pet"; f jsonb;
  note public."VisitNote";
begin
  perform public._require_cap('patientsMedicalEdit');
  me := public._actor();
  pet := public._pet_must_find(p_pet_id);
  select n.* into note from public."VisitNote" n
   where n.id = p_note_id for update;
  if note.id is null or note."petId" <> p_pet_id then
    raise exception 'That visit note is gone.' using errcode = 'P0002';
  end if;
  f := public._visit_note_fields(me, payload);
  update public."VisitNote" set
    date = f ->> 'date', vet = f ->> 'vet',
    subjective = f ->> 'subjective', objective = f ->> 'objective',
    assessment = f ->> 'assessment', plan = f ->> 'plan',
    "dischargeInstructions" = f ->> 'dischargeInstructions',
    "consentSigned" = (f ->> 'consentSigned')::boolean,
    "updatedAt" = public._now_utc()
  where id = p_note_id returning * into note;
  perform public.audit_write(
    'Updated visit note', pet.name || ' · ' || p_note_id,
    'Visit note for ' || pet.name || ' (' || (f ->> 'date')
      || ') updated by ' || me.name || '.');
  return public._visit_note_json(note);
end $$;

create or replace function public.delete_visit_note(
  p_pet_id text, p_note_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles; pet public."Pet"; note public."VisitNote";
begin
  perform public._require_cap('patientsMedicalEdit');
  me := public._actor();
  pet := public._pet_must_find(p_pet_id);
  select n.* into note from public."VisitNote" n
   where n.id = p_note_id for update;
  if note.id is null or note."petId" <> p_pet_id then
    raise exception 'That visit note is gone.' using errcode = 'P0002';
  end if;
  delete from public."VisitNote" where id = p_note_id;
  perform public.audit_write(
    'Deleted visit note', pet.name || ' · ' || p_note_id,
    'Visit note for ' || pet.name || ' (' || note.date
      || ') deleted by ' || me.name || '.');
  return jsonb_build_object(
    'ok', true, 'note', public._visit_note_json(note));
end $$;

-- Medical records: one RPC pair keyed by kind (mirrors the NestJS
-- medicalDelegate dispatch). Kind whitelist is the table selector —
-- no dynamic SQL. Pet row lock serializes weight/allergy checks.
create or replace function public.add_medical_record(
  p_pet_id text, p_kind text, payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles; pet public."Pet"; label text;
  rec jsonb; v_id text := public._new_id();
  v_name text; v_date text; v_due text; v_text text; v_flag text;
  v_kg numeric;
begin
  perform public._require_cap('patientsMedicalEdit');
  me := public._actor();
  label := case p_kind
    when 'vaccinations' then 'vaccination'
    when 'lab-results' then 'lab result'
    when 'prescriptions' then 'prescription'
    when 'weight-entries' then 'weight entry'
    when 'allergy-flags' then 'allergy flag'
    when 'timeline-entries' then 'timeline entry'
  end;
  if label is null then
    raise exception 'Unknown medical record kind %', p_kind
      using errcode = '22023';
  end if;
  pet := public._pet_must_find(p_pet_id);

  if p_kind = 'vaccinations' then
    perform public._reject_unknown_keys(payload, array[
      'name','dateGiven','dueDate']);
    v_name := btrim(public._payload_text(payload, 'name', 1, 200, true));
    if v_name = '' then
      raise exception 'Enter the vaccine name.' using errcode = '22023';
    end if;
    v_date := public._payload_date(payload, 'dateGiven', 'date given');
    v_due := public._payload_date(payload, 'dueDate', 'due date');
    if v_due < v_date then
      raise exception 'The due date cannot be before the date given.'
        using errcode = '22023';
    end if;
    insert into public."Vaccination"
      (id, "petId", name, "dateGiven", "dueDate", "createdAt", "updatedAt")
    values (v_id, p_pet_id, v_name, v_date, v_due,
            public._now_utc(), public._now_utc());
    select to_jsonb(v) || jsonb_build_object(
             'createdAt', public._iso_z(v."createdAt"),
             'updatedAt', public._iso_z(v."updatedAt"))
      into rec from public."Vaccination" v where v.id = v_id;

  elsif p_kind = 'lab-results' then
    perform public._reject_unknown_keys(payload, array[
      'name','date','result','flag']);
    v_name := btrim(public._payload_text(payload, 'name', 1, 200, true));
    if v_name = '' then
      raise exception 'Enter the test name.' using errcode = '22023';
    end if;
    v_date := public._payload_date(payload, 'date', 'lab date');
    v_text := btrim(public._payload_text(payload, 'result', 1, 1000, true));
    if v_text = '' then
      raise exception 'Enter the result.' using errcode = '22023';
    end if;
    v_flag := upper(public._payload_enum(payload, 'flag',
      array['normal','abnormal','NORMAL','ABNORMAL'], true));
    insert into public."LabResult"
      (id, "petId", name, date, result, flag, "createdAt", "updatedAt")
    values (v_id, p_pet_id, v_name, v_date, v_text,
            v_flag::public."LabFlag",
            public._now_utc(), public._now_utc());
    select to_jsonb(v) || jsonb_build_object(
             'createdAt', public._iso_z(v."createdAt"),
             'updatedAt', public._iso_z(v."updatedAt"))
      into rec from public."LabResult" v where v.id = v_id;

  elsif p_kind = 'prescriptions' then
    perform public._reject_unknown_keys(payload, array[
      'medication','dosage','instructions','date']);
    v_name := btrim(public._payload_text(
      payload, 'medication', 1, 200, true));
    if v_name = '' then
      raise exception 'Enter the medication.' using errcode = '22023';
    end if;
    v_text := btrim(public._payload_text(payload, 'dosage', 1, 200, true));
    if v_text = '' then
      raise exception 'Enter the dosage.' using errcode = '22023';
    end if;
    v_flag := btrim(public._payload_text(
      payload, 'instructions', 1, 1000, true));
    if v_flag = '' then
      raise exception 'Enter the instructions.' using errcode = '22023';
    end if;
    v_date := public._payload_date(payload, 'date', 'prescription date');
    insert into public."Prescription"
      (id, "petId", medication, dosage, instructions, date,
       "createdAt", "updatedAt")
    values (v_id, p_pet_id, v_name, v_text, v_flag, v_date,
            public._now_utc(), public._now_utc());
    select to_jsonb(v) || jsonb_build_object(
             'createdAt', public._iso_z(v."createdAt"),
             'updatedAt', public._iso_z(v."updatedAt"))
      into rec from public."Prescription" v where v.id = v_id;

  elsif p_kind = 'weight-entries' then
    perform public._reject_unknown_keys(payload, array['date','kg']);
    v_date := public._payload_date(payload, 'date', 'weigh-in date');
    v_kg := public._payload_num(payload, 'kg', 0.01, 500, true);
    if exists (select 1 from public."WeightEntry" w
                where w."petId" = p_pet_id and w.date = v_date) then
      raise exception 'A weight entry already exists for that date.'
        using errcode = '23505';
    end if;
    v_kg := round(v_kg * 100) / 100;
    insert into public."WeightEntry" (id, "petId", date, kg, "createdAt")
    values (v_id, p_pet_id, v_date, v_kg::double precision,
            public._now_utc());
    -- Latest weigh-in moves pet.weightKg (same transaction here).
    if not exists (select 1 from public."WeightEntry" w
                    where w."petId" = p_pet_id and w.date > v_date) then
      update public."Pet"
         set "weightKg" = v_kg::double precision,
             "updatedAt" = public._now_utc()
       where id = p_pet_id;
    end if;
    select to_jsonb(w) || jsonb_build_object(
             'createdAt', public._iso_z(w."createdAt"))
      into rec from public."WeightEntry" w where w.id = v_id;

  elsif p_kind = 'allergy-flags' then
    perform public._reject_unknown_keys(payload, array[
      'allergen','severity','note']);
    v_name := btrim(public._payload_text(payload, 'allergen', 1, 200, true));
    if v_name = '' then
      raise exception 'Enter the allergen.' using errcode = '22023';
    end if;
    v_flag := upper(public._payload_enum(payload, 'severity',
      array['mild','moderate','severe','MILD','MODERATE','SEVERE'], true));
    v_text := btrim(coalesce(
      public._payload_text(payload, 'note', 0, 1000, false), ''));
    if exists (select 1 from public."AllergyFlag" a
                where a."petId" = p_pet_id
                  and lower(a.allergen) = lower(v_name)) then
      raise exception '% is already flagged for this pet.', v_name
        using errcode = '23505';
    end if;
    insert into public."AllergyFlag"
      (id, "petId", allergen, severity, note, "createdAt", "updatedAt")
    values (v_id, p_pet_id, v_name,
            v_flag::public."AllergySeverity", v_text,
            public._now_utc(), public._now_utc());
    select to_jsonb(a) || jsonb_build_object(
             'createdAt', public._iso_z(a."createdAt"),
             'updatedAt', public._iso_z(a."updatedAt"))
      into rec from public."AllergyFlag" a where a.id = v_id;

  else  -- timeline-entries; role/staffName derive from caller
    perform public._reject_unknown_keys(payload, array[
      'date','title','detail']);
    v_date := public._payload_date(payload, 'date', 'timeline date');
    v_name := btrim(public._payload_text(payload, 'title', 1, 200, true));
    if v_name = '' then
      raise exception 'Enter the title.' using errcode = '22023';
    end if;
    v_text := btrim(public._payload_text(payload, 'detail', 1, 2000, true));
    if v_text = '' then
      raise exception 'Enter the detail.' using errcode = '22023';
    end if;
    insert into public."TimelineEntry"
      (id, "petId", date, title, detail, role, "staffName", "createdAt")
    values (v_id, p_pet_id, v_date, v_name, v_text,
            coalesce(public._actor_clinical_role(me), 'VET')
              ::public."ClinicalRole",
            me.name, public._now_utc());
    select to_jsonb(t) || jsonb_build_object(
             'createdAt', public._iso_z(t."createdAt"))
      into rec from public."TimelineEntry" t where t.id = v_id;
  end if;

  perform public.audit_write(
    'Added ' || label, pet.name || ' · ' || v_id,
    label || ' for ' || pet.name || ' saved by ' || me.name || '.');
  return rec;
end $$;

-- Delete (Undo of create); another pet's row is not found (IDOR).
create or replace function public.delete_medical_record(
  p_pet_id text, p_kind text, p_record_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles; pet public."Pet"; label text; rec jsonb;
begin
  perform public._require_cap('patientsMedicalEdit');
  me := public._actor();
  label := case p_kind
    when 'vaccinations' then 'vaccination'
    when 'lab-results' then 'lab result'
    when 'prescriptions' then 'prescription'
    when 'weight-entries' then 'weight entry'
    when 'allergy-flags' then 'allergy flag'
    when 'timeline-entries' then 'timeline entry'
  end;
  if label is null then
    raise exception 'Unknown medical record kind %', p_kind
      using errcode = '22023';
  end if;
  pet := public._pet_must_find(p_pet_id);
  if p_kind = 'vaccinations' then
    delete from public."Vaccination"
     where id = p_record_id and "petId" = p_pet_id
     returning to_jsonb("Vaccination") into rec;
  elsif p_kind = 'lab-results' then
    delete from public."LabResult"
     where id = p_record_id and "petId" = p_pet_id
     returning to_jsonb("LabResult") into rec;
  elsif p_kind = 'prescriptions' then
    delete from public."Prescription"
     where id = p_record_id and "petId" = p_pet_id
     returning to_jsonb("Prescription") into rec;
  elsif p_kind = 'weight-entries' then
    delete from public."WeightEntry"
     where id = p_record_id and "petId" = p_pet_id
     returning to_jsonb("WeightEntry") into rec;
  elsif p_kind = 'allergy-flags' then
    delete from public."AllergyFlag"
     where id = p_record_id and "petId" = p_pet_id
     returning to_jsonb("AllergyFlag") into rec;
  else
    delete from public."TimelineEntry"
     where id = p_record_id and "petId" = p_pet_id
     returning to_jsonb("TimelineEntry") into rec;
  end if;
  if rec is null then
    raise exception 'That % is gone.', label using errcode = 'P0002';
  end if;
  perform public.audit_write(
    'Deleted ' || label, pet.name || ' · ' || p_record_id,
    label || ' for ' || pet.name || ' deleted by ' || me.name || '.');
  return jsonb_build_object('ok', true, 'record', rec);
end $$;

-- ===========================================================================
-- Reminders (all-role; send is instant in-app state, no SMS/push yet)
-- ===========================================================================

create or replace function public._notify_reminder_sent(
  me public.profiles, r public."Reminder", pet_name text)
returns void language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  perform public.notify_emit(jsonb_build_object(
    'kind', 'REMINDER', 'title', 'Reminder sent: ' || r.label,
    'body', coalesce(pet_name || ' — ', '') || r.label || ', due '
            || r."dueAt" || '. Sent by ' || me.name || '.',
    'href', '/reminders',
    'reminderScope', case when r.type = 'GROOMING'
                          then 'GROOMING' else 'CLINICAL' end,
    'actorId', me.legacy_user_id, 'sourceRef', 'reminder:' || r.id,
    'event', 'reminder-sent', 'dedupeKey', 'reminder:sent:' || r.id));
end $$;
revoke all on function public._notify_reminder_sent(
  public.profiles, public."Reminder", text)
  from public, anon, authenticated;

create or replace function public._reminder_must_find(p_id text)
returns public."Reminder" language plpgsql security definer
set search_path = public, pg_temp
as $$
declare r public."Reminder";
begin
  select rem.* into r from public."Reminder" rem
   where rem.id = p_id for update;
  if r.id is null then
    raise exception 'Unknown reminder %.', p_id using errcode = 'P0002';
  end if;
  return r;
end $$;
revoke all on function public._reminder_must_find(text)
  from public, anon, authenticated;

create or replace function public.create_reminder(payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles; pet public."Pet"; created public."Reminder";
  v_pet_id text; v_type text; v_label text; v_due text;
  v_source text; v_send boolean;
begin
  perform public._require_cap('reminders');
  me := public._actor();
  perform public._reject_unknown_keys(payload, array[
    'petId','type','label','dueAt','source','sendNow']);
  v_pet_id := public._payload_text(payload, 'petId', 1, 64, true);
  v_type := public._payload_enum(payload, 'type',
    array['VACCINE','CHECKUP','GROOMING'], true);
  v_label := btrim(public._payload_text(payload, 'label', 1, 200, true));
  v_due := public._payload_date(payload, 'dueAt', 'due date');
  v_source := nullif(btrim(coalesce(
    public._payload_text(payload, 'source', 0, 200, false), '')), '');
  v_send := coalesce(public._payload_bool(payload, 'sendNow', false), false);
  select p.* into pet from public."Pet" p where p.id = v_pet_id;
  if pet.id is null then
    raise exception 'Unknown pet %.', v_pet_id using errcode = 'P0002';
  end if;
  if v_label = '' then
    raise exception 'Enter a reminder label.' using errcode = '22023';
  end if;
  insert into public."Reminder"
    (id, "petId", type, label, "dueAt", status, source, "sentAt",
     "createdAt", "updatedAt")
  values
    (public._new_id(), v_pet_id, v_type::public."ReminderType", v_label,
     v_due, (case when v_send then 'SENT' else 'PENDING' end)
              ::public."ReminderStatus",
     v_source, case when v_send then public._now_utc() end,
     public._now_utc(), public._now_utc())
  returning * into created;
  perform public.audit_write(
    case when v_send then 'Sent reminder' else 'Created reminder' end,
    v_label || ' · ' || pet.name,
    case when v_send
         then 'Reminder sent to ' || pet.name || '''s owner by ' || me.name
              || ' (in-app state; no SMS/push yet).'
         else 'Reminder set for ' || pet.name || ' by ' || me.name
              || ', due ' || v_due || '.' end);
  if v_send then
    perform public._notify_reminder_sent(me, created, pet.name);
  end if;
  return public._reminder_json(created);
end $$;

create or replace function public.send_reminder(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles; r public."Reminder"; updated public."Reminder";
begin
  perform public._require_cap('reminders');
  me := public._actor();
  r := public._reminder_must_find(p_id);
  if r.status = 'SENT' then
    raise exception 'That reminder was already sent.' using errcode = '23505';
  end if;
  update public."Reminder"
     set status = 'SENT', "sentAt" = public._now_utc(),
         "updatedAt" = public._now_utc()
   where id = p_id returning * into updated;
  perform public.audit_write(
    'Sent reminder', r.label || ' · ' || p_id,
    'Reminder sent by ' || me.name || ' (in-app state; no SMS/push yet).');
  perform public._notify_reminder_sent(me, updated, null);
  return public._reminder_json(updated);
end $$;

create or replace function public.reopen_reminder(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles; r public."Reminder"; updated public."Reminder";
begin
  perform public._require_cap('reminders');
  me := public._actor();
  r := public._reminder_must_find(p_id);
  if r.status <> 'SENT' then
    raise exception 'That reminder is not sent.' using errcode = '23505';
  end if;
  update public."Reminder"
     set status = 'PENDING', "sentAt" = null,
         "updatedAt" = public._now_utc()
   where id = p_id returning * into updated;
  perform public.audit_write(
    'Reopened reminder', r.label || ' · ' || p_id,
    'Reminder reopened by ' || me.name || '.');
  perform public.notify_retract(jsonb_build_object(
    'dedupeKey', 'reminder:sent:' || p_id));
  return public._reminder_json(updated);
end $$;

create or replace function public.delete_reminder(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles; r public."Reminder";
begin
  perform public._require_cap('reminders');
  me := public._actor();
  r := public._reminder_must_find(p_id);
  delete from public."Reminder" where id = p_id;
  perform public.audit_write(
    'Deleted reminder', r.label || ' · ' || p_id,
    'Reminder deleted by ' || me.name || '.');
  perform public.notify_retract(jsonb_build_object(
    'dedupeKey', 'reminder:sent:' || p_id));
  return jsonb_build_object(
    'ok', true, 'reminder', public._reminder_json(r));
end $$;

-- Exact snapshot re-insert (Undo of delete), dedupeKey included.
create or replace function public.restore_reminder(payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles; restored public."Reminder";
  v_id text; v_pet_id text; v_type text; v_label text; v_due text;
  v_status text; v_source text; v_dedupe text;
begin
  perform public._require_cap('reminders');
  me := public._actor();
  perform public._reject_unknown_keys(payload, array[
    'id','petId','type','label','dueAt','status','source','dedupeKey']);
  v_id := public._payload_text(payload, 'id', 1, 64, true);
  v_pet_id := public._payload_text(payload, 'petId', 1, 64, true);
  v_type := public._payload_enum(payload, 'type',
    array['VACCINE','CHECKUP','GROOMING'], true);
  v_label := public._payload_text(payload, 'label', 1, 200, true);
  v_due := public._payload_date(payload, 'dueAt', 'due date');
  v_status := public._payload_enum(payload, 'status',
    array['PENDING','SENT'], true);
  v_source := nullif(btrim(coalesce(
    public._payload_text(payload, 'source', 0, 200, false), '')), '');
  v_dedupe := public._payload_text(payload, 'dedupeKey', 0, 120, false);
  if exists (select 1 from public."Reminder" r where r.id = v_id) then
    raise exception 'That reminder is already there.' using errcode = '23505';
  end if;
  if not exists (select 1 from public."Pet" p where p.id = v_pet_id) then
    raise exception 'Unknown pet %.', v_pet_id using errcode = 'P0002';
  end if;
  insert into public."Reminder"
    (id, "petId", type, label, "dueAt", status, source, "dedupeKey",
     "sentAt", "createdAt", "updatedAt")
  values
    (v_id, v_pet_id, v_type::public."ReminderType", v_label, v_due,
     v_status::public."ReminderStatus", v_source, v_dedupe,
     case when v_status = 'SENT' then public._now_utc() end,
     public._now_utc(), public._now_utc())
  returning * into restored;
  perform public.audit_write(
    'Restored reminder', v_label || ' · ' || v_id,
    'Reminder restored by ' || me.name || '.');
  if v_status = 'SENT' then
    perform public._notify_reminder_sent(me, restored, null);
  end if;
  return public._reminder_json(restored);
end $$;

-- Generate PENDING reminders from due dates (reminders.service parity):
-- latest vaccination dose per pet+name due overdue/≤30d (a newer dose
-- beyond the horizon supersedes), CONFIRMED/BOOKED appointments starting
-- within 7d. Dedupe by dedupeKey OR pet+type+dueAt slot (manual rows
-- included); rerun creates 0. Advisory lock serializes concurrent runs;
-- unique dedupeKey is the backstop. In-app only, nothing sent.
create or replace function public.generate_reminders()
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  today text := to_char(now() at time zone 'Asia/Manila', 'YYYY-MM-DD');
  horizon text := to_char((now() at time zone 'Asia/Manila')::date + 30,
                          'YYYY-MM-DD');
  cand record; created_rows jsonb := '[]'::jsonb;
  created_count int := 0; skipped int := 0; row_out public."Reminder";
begin
  perform public._require_cap('reminders');
  me := public._actor();
  perform pg_advisory_xact_lock(hashtext('generate-reminders'));
  for cand in
    select * from (
    with latest as (
      select distinct on (v."petId", lower(v.name))
             v.id, v."petId", v.name, v."dueDate"
        from public."Vaccination" v
       where v."dueDate" <= horizon
       order by v."petId", lower(v.name), v."dueDate" desc
    )
    select l."petId" as pet_id, 'VACCINE' as rtype,
           l.name || ' booster due' as label, l."dueDate" as due_at,
           l.name as source, 'auto:vaccination:' || l.id as dedupe_key
      from latest l
     where not exists (select 1 from public."Vaccination" n
                        where n."petId" = l."petId" and n.name = l.name
                          and n."dueDate" > l."dueDate")
    union all
    select a."petId",
           case when a."serviceKind" = 'GROOMING'
                then 'GROOMING' else 'CHECKUP' end,
           a."serviceName" || ' appointment',
           to_char((a.start at time zone 'utc') at time zone 'Asia/Manila',
                   'YYYY-MM-DD'),
           'Appointment · ' || to_char(
             (a.start at time zone 'utc') at time zone 'Asia/Manila',
             'YYYY-MM-DD'),
           'auto:appointment:' || a.id
      from public."Appointment" a
     where a.status in ('CONFIRMED','BOOKED') and a."noShowAt" is null
       and a.start > public._now_utc()
       and a.start <= public._now_utc() + interval '7 days'
    ) cands order by cands.due_at asc, cands.dedupe_key asc
  loop
    if exists (select 1 from public."Reminder" r
                where r."dedupeKey" = cand.dedupe_key
                   or (r."petId" = cand.pet_id
                       and r.type::text = cand.rtype
                       and r."dueAt" = cand.due_at)) then
      skipped := skipped + 1;
      continue;
    end if;
    begin
      insert into public."Reminder"
        (id, "petId", type, label, "dueAt", status, source, "dedupeKey",
         "createdAt", "updatedAt")
      values
        (public._new_id(), cand.pet_id,
         cand.rtype::public."ReminderType", cand.label, cand.due_at,
         'PENDING', cand.source, cand.dedupe_key,
         public._now_utc(), public._now_utc())
      returning * into row_out;
    exception when unique_violation then
      skipped := skipped + 1;
      continue;
    end;
    created_count := created_count + 1;
    created_rows := created_rows
      || jsonb_build_array(public._reminder_json(row_out));
  end loop;
  perform public.audit_write(
    'Generated reminders', 'Reminders',
    created_count || ' reminder(s) generated from due dates by ' || me.name
      || ' (' || skipped || ' already covered; in-app only, nothing sent).');
  return jsonb_build_object(
    'created', created_rows, 'createdCount', created_count,
    'skippedCount', skipped);
end $$;

-- ===========================================================================
-- Message templates (reminders capability; {ok:false,error} contract —
-- validation/unknown return, never throw, exactly like NestJS)
-- ===========================================================================

-- validate() parity; returns error text or null. Checked fields only
-- when present in payload (update is partial).
create or replace function public._template_error(payload jsonb, partial boolean)
returns text language plpgsql immutable
set search_path = public, pg_temp
as $$
begin
  if (not partial or payload ? 'name')
     and btrim(coalesce(payload ->> 'name', '')) = '' then
    return 'Enter a template name.';
  end if;
  if (not partial or payload ? 'body')
     and btrim(coalesce(payload ->> 'body', '')) = '' then
    return 'Enter a message body.';
  end if;
  if (not partial or payload ? 'body')
     and position('{{petName}}' in coalesce(payload ->> 'body', '')) = 0 then
    return 'Include the {{petName}} placeholder in the body.';
  end if;
  if (not partial or payload ? 'channel')
     and upper(coalesce(payload ->> 'channel', ''))
         not in ('SMS','PUSH','BOTH') then
    return 'Pick a channel.';
  end if;
  return null;
end $$;
revoke all on function public._template_error(jsonb, boolean)
  from public, anon, authenticated;

create or replace function public.create_message_template(payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles; err text; created public."MessageTemplate";
begin
  perform public._require_cap('reminders');
  me := public._actor();
  perform public._reject_unknown_keys(payload, array[
    'name','channel','category','body']);
  perform public._payload_text(payload, 'name', 0, 200, true);
  perform public._payload_enum(payload, 'channel',
    array['SMS','Push','Both','PUSH','BOTH'], true);
  perform public._payload_text(payload, 'category', 0, 100, false);
  perform public._payload_text(payload, 'body', 0, 2000, true);
  err := public._template_error(payload, false);
  if err is not null then
    return jsonb_build_object('ok', false, 'error', err);
  end if;
  insert into public."MessageTemplate"
    (id, name, channel, category, body, "createdAt", "updatedAt")
  values
    (public._new_id(), btrim(payload ->> 'name'),
     upper(payload ->> 'channel')::public."TemplateChannel",
     coalesce(nullif(btrim(coalesce(payload ->> 'category', '')), ''),
              'General'),
     payload ->> 'body', public._now_utc(), public._now_utc())
  returning * into created;
  perform public.audit_write(
    'Created message template', created.name,
    'Template “' || created.name || '” created.');
  return jsonb_build_object(
    'ok', true, 'template', public._template_json(created));
end $$;

create or replace function public.update_message_template(
  p_id text, payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles; err text;
  existing public."MessageTemplate"; updated public."MessageTemplate";
begin
  perform public._require_cap('reminders');
  me := public._actor();
  perform public._reject_unknown_keys(payload, array[
    'name','channel','category','body']);
  perform public._payload_text(payload, 'name', 0, 200, false);
  perform public._payload_enum(payload, 'channel',
    array['SMS','Push','Both','PUSH','BOTH'], false);
  perform public._payload_text(payload, 'category', 0, 100, false);
  perform public._payload_text(payload, 'body', 0, 2000, false);
  select t.* into existing from public."MessageTemplate" t
   where t.id = p_id for update;
  if existing.id is null then
    return jsonb_build_object(
      'ok', false, 'error', 'Unknown template ' || p_id || '.');
  end if;
  err := public._template_error(payload, true);
  if err is not null then
    return jsonb_build_object('ok', false, 'error', err);
  end if;
  update public."MessageTemplate" set
    name = case when payload ? 'name' then btrim(payload ->> 'name')
                else name end,
    channel = case when payload ? 'channel'
                   then upper(payload ->> 'channel')
                          ::public."TemplateChannel"
                   else channel end,
    category = case when payload ? 'category'
                    then coalesce(nullif(btrim(coalesce(
                           payload ->> 'category', '')), ''), 'General')
                    else category end,
    body = case when payload ? 'body' then payload ->> 'body' else body end,
    "updatedAt" = public._now_utc()
  where id = p_id returning * into updated;
  perform public.audit_write(
    'Updated message template', updated.name, 'Template updated.');
  return jsonb_build_object(
    'ok', true, 'template', public._template_json(updated));
end $$;

create or replace function public.delete_message_template(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles; existing public."MessageTemplate";
begin
  perform public._require_cap('reminders');
  me := public._actor();
  select t.* into existing from public."MessageTemplate" t
   where t.id = p_id for update;
  if existing.id is null then
    return jsonb_build_object(
      'ok', false, 'error', 'Unknown template ' || p_id || '.');
  end if;
  delete from public."MessageTemplate" where id = p_id;
  perform public.audit_write(
    'Deleted message template', existing.name,
    'Template “' || existing.name || '” deleted.');
  return jsonb_build_object(
    'ok', true, 'template', public._template_json(existing));
end $$;

create or replace function public.restore_message_template(payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles; err text; created public."MessageTemplate";
  v_id text;
begin
  perform public._require_cap('reminders');
  me := public._actor();
  perform public._reject_unknown_keys(payload, array[
    'id','name','channel','category','body']);
  v_id := public._payload_text(payload, 'id', 1, 64, true);
  perform public._payload_text(payload, 'name', 0, 200, true);
  perform public._payload_enum(payload, 'channel',
    array['SMS','Push','Both','PUSH','BOTH'], true);
  perform public._payload_text(payload, 'category', 0, 100, false);
  perform public._payload_text(payload, 'body', 0, 2000, true);
  if exists (select 1 from public."MessageTemplate" t where t.id = v_id) then
    return jsonb_build_object(
      'ok', false, 'error', 'That template is already there.');
  end if;
  err := public._template_error(payload, false);
  if err is not null then
    return jsonb_build_object('ok', false, 'error', err);
  end if;
  insert into public."MessageTemplate"
    (id, name, channel, category, body, "createdAt", "updatedAt")
  values
    (v_id, btrim(payload ->> 'name'),
     upper(payload ->> 'channel')::public."TemplateChannel",
     coalesce(nullif(btrim(coalesce(payload ->> 'category', '')), ''),
              'General'),
     payload ->> 'body', public._now_utc(), public._now_utc())
  returning * into created;
  perform public.audit_write(
    'Restored message template', created.name,
    'Template “' || created.name || '” restored.');
  return jsonb_build_object(
    'ok', true, 'template', public._template_json(created));
end $$;

-- ===========================================================================
-- Announcements (all-role composer; only IN_APP is actually delivered —
-- SMS/EMAIL/PUSH are recorded state, copy says so honestly)
-- ===========================================================================

create or replace function public._audience_of(input text)
returns text language sql immutable
set search_path = public, pg_temp
as $$
  select case when input in ('all','ALL') then 'ALL'
              when input in ('awaiting-pickup','AWAITING_PICKUP')
                then 'AWAITING_PICKUP'
              else 'APP_USERS' end
$$;
revoke all on function public._audience_of(text)
  from public, anon, authenticated;

create or replace function public._channel_of(input text)
returns text language sql immutable
set search_path = public, pg_temp
as $$
  select case lower(coalesce(input, ''))
           when 'sms' then 'SMS' when 'email' then 'EMAIL'
           when 'push' then 'PUSH' else 'IN_APP' end
$$;
revoke all on function public._channel_of(text)
  from public, anon, authenticated;

create or replace function public._audience_label(audience text)
returns text language sql immutable
set search_path = public, pg_temp
as $$
  select case audience
           when 'ALL' then 'All app users'
           when 'APP_USERS' then 'Pet owners with upcoming appointments'
           else 'Customers awaiting pickup' end
$$;
revoke all on function public._audience_label(text)
  from public, anon, authenticated;

create or replace function public._channel_label(channel text)
returns text language sql immutable
set search_path = public, pg_temp
as $$
  select case channel
           when 'IN_APP' then 'Customer app banner (in-app)'
           when 'SMS' then 'SMS' when 'EMAIL' then 'Email'
           else 'Push notification' end
$$;
revoke all on function public._channel_label(text)
  from public, anon, authenticated;

-- audienceCount parity: awaiting-pickup = distinct clients with a
-- READY_FOR_PICKUP order; app-users = distinct owners with an upcoming
-- non-cancelled/completed appointment; all = client count.
create or replace function public._audience_count(audience text)
returns int language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare n int;
begin
  if audience = 'AWAITING_PICKUP' then
    select count(distinct o."clientId") into n from public."Order" o
     where o.status = 'READY_FOR_PICKUP' and o."clientId" is not null;
  elsif audience = 'APP_USERS' then
    select count(distinct p."ownerId") into n
      from public."Appointment" a
      join public."Pet" p on p.id = a."petId"
     where a.status not in ('CANCELLED','COMPLETED')
       and a.start >= public._now_utc() and p."ownerId" is not null;
  else
    select count(*) into n from public."Client";
  end if;
  return n;
end $$;
revoke all on function public._audience_count(text)
  from public, anon, authenticated;

create or replace function public.announcement_audience_count(
  p_audience text default 'all')
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_audience text;
begin
  perform public._require_cap('announcements');
  perform public._actor();
  v_audience := public._audience_of(coalesce(p_audience, 'all'));
  return jsonb_build_object(
    'audience', case v_audience when 'ALL' then 'all'
                                when 'APP_USERS' then 'app-users'
                                else 'awaiting-pickup' end,
    'count', public._audience_count(v_audience));
end $$;

create or replace function public._announcement_must_find(p_id text)
returns public."Announcement" language plpgsql security definer
set search_path = public, pg_temp
as $$
declare a public."Announcement";
begin
  select ann.* into a from public."Announcement" ann
   where ann.id = p_id for update;
  if a.id is null then
    raise exception 'Unknown announcement %', p_id using errcode = 'P0002';
  end if;
  return a;
end $$;
revoke all on function public._announcement_must_find(text)
  from public, anon, authenticated;

create or replace function public.save_announcement_draft(payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles; created public."Announcement";
  v_title text; v_body text; v_audience text; v_channel text;
begin
  perform public._require_cap('announcements');
  me := public._actor();
  perform public._reject_unknown_keys(payload, array[
    'title','body','audience','channel']);
  v_title := btrim(public._payload_text(payload, 'title', 0, 200, true));
  v_body := btrim(public._payload_text(payload, 'body', 0, 5000, true));
  v_audience := public._audience_of(public._payload_enum(
    payload, 'audience',
    array['all','app-users','awaiting-pickup',
          'ALL','APP_USERS','AWAITING_PICKUP'], true));
  v_channel := public._channel_of(public._payload_enum(
    payload, 'channel',
    array['in-app','sms','email','push',
          'IN_APP','SMS','EMAIL','PUSH','banner'], false));
  if v_title = '' then
    raise exception 'Give the announcement a title.' using errcode = '22023';
  end if;
  if v_body = '' then
    raise exception 'Write the announcement body.' using errcode = '22023';
  end if;
  insert into public."Announcement"
    (id, title, body, audience, channel, status, "createdAt", "updatedAt")
  values
    (public._new_id(), v_title, v_body,
     v_audience::public."AnnouncementAudience",
     v_channel::public."AnnouncementChannel", 'DRAFT',
     public._now_utc(), public._now_utc())
  returning * into created;
  perform public.audit_write(
    'Saved announcement draft', v_title,
    'Audience: ' || public._audience_label(v_audience)
      || '. Channel: ' || public._channel_label(v_channel) || '.');
  return public._announcement_json(created);
end $$;

create or replace function public.schedule_announcement(
  p_id text, payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles; a public."Announcement";
  updated public."Announcement"; v_at text; v_norm text;
begin
  perform public._require_cap('announcements');
  me := public._actor();
  perform public._reject_unknown_keys(payload, array['at']);
  v_at := public._payload_text(payload, 'at', 1, 64, true);
  a := public._announcement_must_find(p_id);
  if a.status = 'SENT' then
    raise exception 'That announcement was already sent.'
      using errcode = '22023';
  end if;
  v_norm := case when length(v_at) = 16 then v_at || ':00' else v_at end;
  if v_norm !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$' then
    raise exception 'Pick a date and time to schedule.'
      using errcode = '22023';
  end if;
  update public."Announcement"
     set status = 'SCHEDULED', "scheduledFor" = v_norm,
         "updatedAt" = public._now_utc()
   where id = p_id returning * into updated;
  perform public.audit_write(
    'Scheduled announcement', a.title,
    'Scheduled for ' || replace(v_norm, 'T', ' ') || '.');
  return public._announcement_json(updated);
end $$;

create or replace function public.unschedule_announcement(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles; a public."Announcement";
  updated public."Announcement";
begin
  perform public._require_cap('announcements');
  me := public._actor();
  a := public._announcement_must_find(p_id);
  if a.status <> 'SCHEDULED' then
    raise exception 'Announcement % is not scheduled.', p_id
      using errcode = '22023';
  end if;
  update public."Announcement"
     set status = 'DRAFT', "scheduledFor" = null,
         "updatedAt" = public._now_utc()
   where id = p_id returning * into updated;
  perform public.audit_write(
    'Undid announcement schedule', a.title, 'Back to draft.');
  return public._announcement_json(updated);
end $$;

-- Send: stamps the resolved audience count (existing stamp wins; legacy
-- 1284 fallback only when resolution is 0 — Nest parity), records
-- honest delivery state in audit + notification.
create or replace function public.send_announcement(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles; a public."Announcement";
  updated public."Announcement"; v_channel text; resolved int;
  delivery_note text;
begin
  perform public._require_cap('announcements');
  me := public._actor();
  a := public._announcement_must_find(p_id);
  if a.status = 'SENT' then
    raise exception 'That announcement was already sent.'
      using errcode = '22023';
  end if;
  v_channel := coalesce(a.channel::text, 'IN_APP');
  resolved := public._audience_count(a.audience::text);
  update public."Announcement" set
    status = 'SENT', "sentAt" = public._now_utc(), "scheduledFor" = null,
    "audienceCount" = coalesce(a."audienceCount",
                               case when resolved > 0 then resolved
                                    else 1284 end),
    "updatedAt" = public._now_utc()
  where id = p_id returning * into updated;
  delivery_note := case when v_channel = 'IN_APP'
    then 'Recorded in-app (customer app banner).'
    else 'Recorded in-app; ' || public._channel_label(v_channel)
         || ' delivery provider not connected.' end;
  perform public.audit_write(
    'Sent announcement', a.title,
    'Sent to ' || public._audience_label(a.audience::text) || ' via '
      || public._channel_label(v_channel) || '. ' || delivery_note);
  perform public.notify_emit(jsonb_build_object(
    'kind', 'ANNOUNCEMENT', 'title', 'Announcement sent: ' || a.title,
    'body', 'Sent to ' || public._audience_label(a.audience::text)
            || ' via ' || public._channel_label(v_channel)
            || ' by ' || me.name || '. ' || delivery_note,
    'href', '/announcements', 'actorId', me.legacy_user_id,
    'sourceRef', 'announcement:' || p_id, 'event', 'announcement-sent',
    'dedupeKey', 'announcement:sent:' || p_id));
  return public._announcement_json(updated);
end $$;

create or replace function public.undo_send_announcement(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles; a public."Announcement";
  updated public."Announcement";
begin
  perform public._require_cap('announcements');
  me := public._actor();
  a := public._announcement_must_find(p_id);
  if a.status <> 'SENT' then
    raise exception 'Announcement % was not sent.', p_id
      using errcode = '22023';
  end if;
  update public."Announcement"
     set status = 'DRAFT', "sentAt" = null,
         "updatedAt" = public._now_utc()
   where id = p_id returning * into updated;
  perform public.audit_write(
    'Undid announcement send', a.title, 'Back to draft.');
  perform public.notify_retract(jsonb_build_object(
    'dedupeKey', 'announcement:sent:' || p_id));
  return public._announcement_json(updated);
end $$;

create or replace function public.delete_announcement(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles; a public."Announcement";
begin
  perform public._require_cap('announcements');
  me := public._actor();
  a := public._announcement_must_find(p_id);
  if a.status = 'SENT' then
    raise exception 'Sent announcements stay in the record.'
      using errcode = '22023';
  end if;
  delete from public."Announcement" where id = p_id;
  perform public.audit_write(
    'Deleted announcement', a.title,
    (case when a.status = 'SCHEDULED' then 'Scheduled' else 'Draft' end)
      || ' announcement removed.');
  return public._announcement_json(a);
end $$;

create or replace function public.restore_announcement(payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles; created public."Announcement";
  v_id text; v_status text;
begin
  perform public._require_cap('announcements');
  me := public._actor();
  perform public._reject_unknown_keys(payload, array[
    'id','title','body','audience','channel','status','scheduledFor',
    'audienceCount']);
  v_id := public._payload_text(payload, 'id', 1, 64, true);
  perform public._payload_text(payload, 'title', 0, 200, true);
  perform public._payload_text(payload, 'body', 0, 5000, true);
  v_status := public._payload_enum(payload, 'status',
    array['draft','scheduled','DRAFT','SCHEDULED'], true);
  perform public._payload_text(payload, 'scheduledFor', 0, 64, false);
  perform public._payload_int(payload, 'audienceCount', 0, 1000000, false);
  if exists (select 1 from public."Announcement" a where a.id = v_id) then
    raise exception 'That announcement is already back.'
      using errcode = '22023';
  end if;
  insert into public."Announcement"
    (id, title, body, audience, channel, status, "scheduledFor",
     "audienceCount", "createdAt", "updatedAt")
  values
    (v_id, payload ->> 'title', payload ->> 'body',
     public._audience_of(public._payload_enum(payload, 'audience',
       array['all','app-users','awaiting-pickup',
             'ALL','APP_USERS','AWAITING_PICKUP'], true))
       ::public."AnnouncementAudience",
     public._channel_of(public._payload_enum(payload, 'channel',
       array['in-app','sms','email','push',
             'IN_APP','SMS','EMAIL','PUSH','banner'], false))
       ::public."AnnouncementChannel",
     (case when upper(v_status) = 'SCHEDULED' then 'SCHEDULED'
           else 'DRAFT' end)::public."AnnouncementStatus",
     payload ->> 'scheduledFor',
     (payload ->> 'audienceCount')::int,
     public._now_utc(), public._now_utc())
  returning * into created;
  perform public.audit_write(
    'Undid announcement delete', payload ->> 'title', 'Restored.');
  return public._announcement_json(created);
end $$;

-- ===========================================================================
-- Notification read-state (notifications capability; visibility IDOR:
-- a row not visible to the caller cannot be marked — Nest parity)
-- ===========================================================================

create or replace function public._notification_must_find_visible(
  me public.profiles, p_id text)
returns public."ClinicNotification" language plpgsql security definer
set search_path = public, pg_temp
as $$
declare n public."ClinicNotification";
begin
  select cn.* into n from public."ClinicNotification" cn
   where cn.id = p_id for update;
  if n.id is null then
    raise exception 'Unknown notification %', p_id using errcode = 'P0002';
  end if;
  if not public._notification_visible(me, n) then
    raise exception 'That notification is not for your role.'
      using errcode = '42501';
  end if;
  return n;
end $$;
revoke all on function public._notification_must_find_visible(
  public.profiles, text) from public, anon, authenticated;

create or replace function public.mark_notification_read(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles; n public."ClinicNotification";
begin
  perform public._require_cap('notifications');
  me := public._actor();
  n := public._notification_must_find_visible(me, p_id);
  if not n.read then
    update public."ClinicNotification" set read = true
     where id = p_id returning * into n;
  end if;
  return public._notification_json(n);
end $$;

create or replace function public.unmark_notification_read(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles; n public."ClinicNotification";
begin
  perform public._require_cap('notifications');
  me := public._actor();
  perform public._notification_must_find_visible(me, p_id);
  update public."ClinicNotification" set read = false
   where id = p_id returning * into n;
  return public._notification_json(n);
end $$;

create or replace function public.mark_all_notifications_read()
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles;
begin
  perform public._require_cap('notifications');
  me := public._actor();
  update public."ClinicNotification" n set read = true
   where not n.read and public._notification_visible(me, n);
  return public._visible_notifications_json(me);
end $$;

-- Undo of mark-all: caller snapshot of previously-unread ids; only
-- rows visible to the caller move (IDOR-safe, Nest parity).
create or replace function public.restore_notifications_unread(payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles; ids text[];
begin
  perform public._require_cap('notifications');
  me := public._actor();
  perform public._reject_unknown_keys(payload, array['ids']);
  if jsonb_typeof(payload -> 'ids') is distinct from 'array' then
    raise exception 'ids must be an array' using errcode = '22023';
  end if;
  select coalesce(array_agg(x), '{}') into ids
    from jsonb_array_elements_text(payload -> 'ids') as x;
  if exists (select 1 from jsonb_array_elements(payload -> 'ids') e
              where jsonb_typeof(e) <> 'string') then
    raise exception 'each value in ids must be a string'
      using errcode = '22023';
  end if;
  update public."ClinicNotification" n set read = false
   where n.id = any (ids) and public._notification_visible(me, n);
  return public._visible_notifications_json(me);
end $$;

-- ===========================================================================
-- Grants: public RPCs authenticated-only; helpers stay internal (above).
-- ===========================================================================
revoke all on function public.create_triage_case(jsonb) from public, anon;
revoke all on function public.delete_triage_case(text) from public, anon;
revoke all on function public.record_triage_verdict(text, jsonb) from public, anon;
revoke all on function public.override_triage_urgency(text, jsonb) from public, anon;
revoke all on function public.escalate_triage(text, jsonb) from public, anon;
revoke all on function public.undo_triage_verdict(text) from public, anon;
revoke all on function public.create_thread(jsonb) from public, anon;
revoke all on function public.delete_thread(text) from public, anon;
revoke all on function public.send_thread_reply(text, jsonb) from public, anon;
revoke all on function public.delete_thread_reply(text, text) from public, anon;
revoke all on function public.restore_thread_reply(text, jsonb) from public, anon;
revoke all on function public.assign_thread(text, jsonb) from public, anon;
revoke all on function public.unassign_thread(text) from public, anon;
revoke all on function public.restore_thread_assignment(text, jsonb) from public, anon;
revoke all on function public.assigned_threads(text) from public, anon;
revoke all on function public.register_client(jsonb) from public, anon;
revoke all on function public.update_client(text, jsonb) from public, anon;
revoke all on function public.undo_register_client(text) from public, anon;
revoke all on function public.add_visit_note(text, jsonb) from public, anon;
revoke all on function public.update_visit_note(text, text, jsonb) from public, anon;
revoke all on function public.delete_visit_note(text, text) from public, anon;
revoke all on function public.add_medical_record(text, text, jsonb) from public, anon;
revoke all on function public.delete_medical_record(text, text, text) from public, anon;
revoke all on function public.create_reminder(jsonb) from public, anon;
revoke all on function public.send_reminder(text) from public, anon;
revoke all on function public.reopen_reminder(text) from public, anon;
revoke all on function public.delete_reminder(text) from public, anon;
revoke all on function public.restore_reminder(jsonb) from public, anon;
revoke all on function public.generate_reminders() from public, anon;
revoke all on function public.create_message_template(jsonb) from public, anon;
revoke all on function public.update_message_template(text, jsonb) from public, anon;
revoke all on function public.delete_message_template(text) from public, anon;
revoke all on function public.restore_message_template(jsonb) from public, anon;
revoke all on function public.announcement_audience_count(text) from public, anon;
revoke all on function public.save_announcement_draft(jsonb) from public, anon;
revoke all on function public.schedule_announcement(text, jsonb) from public, anon;
revoke all on function public.unschedule_announcement(text) from public, anon;
revoke all on function public.send_announcement(text) from public, anon;
revoke all on function public.undo_send_announcement(text) from public, anon;
revoke all on function public.delete_announcement(text) from public, anon;
revoke all on function public.restore_announcement(jsonb) from public, anon;
revoke all on function public.mark_notification_read(text) from public, anon;
revoke all on function public.unmark_notification_read(text) from public, anon;
revoke all on function public.mark_all_notifications_read() from public, anon;
revoke all on function public.restore_notifications_unread(jsonb) from public, anon;

grant execute on function public.create_triage_case(jsonb) to authenticated;
grant execute on function public.delete_triage_case(text) to authenticated;
grant execute on function public.record_triage_verdict(text, jsonb) to authenticated;
grant execute on function public.override_triage_urgency(text, jsonb) to authenticated;
grant execute on function public.escalate_triage(text, jsonb) to authenticated;
grant execute on function public.undo_triage_verdict(text) to authenticated;
grant execute on function public.create_thread(jsonb) to authenticated;
grant execute on function public.delete_thread(text) to authenticated;
grant execute on function public.send_thread_reply(text, jsonb) to authenticated;
grant execute on function public.delete_thread_reply(text, text) to authenticated;
grant execute on function public.restore_thread_reply(text, jsonb) to authenticated;
grant execute on function public.assign_thread(text, jsonb) to authenticated;
grant execute on function public.unassign_thread(text) to authenticated;
grant execute on function public.restore_thread_assignment(text, jsonb) to authenticated;
grant execute on function public.assigned_threads(text) to authenticated;
grant execute on function public.register_client(jsonb) to authenticated;
grant execute on function public.update_client(text, jsonb) to authenticated;
grant execute on function public.undo_register_client(text) to authenticated;
grant execute on function public.add_visit_note(text, jsonb) to authenticated;
grant execute on function public.update_visit_note(text, text, jsonb) to authenticated;
grant execute on function public.delete_visit_note(text, text) to authenticated;
grant execute on function public.add_medical_record(text, text, jsonb) to authenticated;
grant execute on function public.delete_medical_record(text, text, text) to authenticated;
grant execute on function public.create_reminder(jsonb) to authenticated;
grant execute on function public.send_reminder(text) to authenticated;
grant execute on function public.reopen_reminder(text) to authenticated;
grant execute on function public.delete_reminder(text) to authenticated;
grant execute on function public.restore_reminder(jsonb) to authenticated;
grant execute on function public.generate_reminders() to authenticated;
grant execute on function public.create_message_template(jsonb) to authenticated;
grant execute on function public.update_message_template(text, jsonb) to authenticated;
grant execute on function public.delete_message_template(text) to authenticated;
grant execute on function public.restore_message_template(jsonb) to authenticated;
grant execute on function public.announcement_audience_count(text) to authenticated;
grant execute on function public.save_announcement_draft(jsonb) to authenticated;
grant execute on function public.schedule_announcement(text, jsonb) to authenticated;
grant execute on function public.unschedule_announcement(text) to authenticated;
grant execute on function public.send_announcement(text) to authenticated;
grant execute on function public.undo_send_announcement(text) to authenticated;
grant execute on function public.delete_announcement(text) to authenticated;
grant execute on function public.restore_announcement(jsonb) to authenticated;
grant execute on function public.mark_notification_read(text) to authenticated;
grant execute on function public.unmark_notification_read(text) to authenticated;
grant execute on function public.mark_all_notifications_read() to authenticated;
grant execute on function public.restore_notifications_unread(jsonb) to authenticated;

commit;
