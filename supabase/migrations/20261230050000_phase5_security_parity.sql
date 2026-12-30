-- CarePaws Phase 5 Slice C: parity + security re-audit gaps (LOCAL ONLY,
-- not applied live in this slice; apply only on Lester's approval).
--
-- Contents:
--   1. Postgres rate limiter for creation / auth-adjacent RPCs, replacing
--      the NestJS @Throttle(30/min creation, 10/min auth-adjacent) layer
--      that pure Supabase otherwise loses (plan section 3 row 20).
--   2. Bootstrap prefs/profile migration: profiles becomes the primary
--      store for notification prefs, appearance and contact phone;
--      legacy "User" stays as fallback + dual-write target during the
--      transition so the NestJS rollback path keeps seeing the same
--      state. Backfill is idempotent and never overwrites profiles.
--   3. bootstrap() + _own_prefs() + update_own_profile() re-issued with
--      profiles-primary reads (bootstrap body otherwise byte-identical
--      to the Phase 3 migration; update_own_profile gains the missing
--      profiles.contact write so profile-only accounts keep their phone).
--
-- Rate-limit design:
--   * Fixed window, one row per (actor, bucket, window). The upsert is
--     a single atomic statement, so parallel sessions cannot both slip
--     under the limit (row lock on conflict). Known fixed-window trait:
--     a burst straddling a window boundary can reach 2x the limit
--     across the boundary; acceptable at clinic scale, same class as
--     the NestJS in-memory throttler it replaces.
--   * Keyed by auth.uid() (per staff account), not IP: PostgREST does
--     not reliably expose client IP to SQL, and every wrapped RPC
--     already requires an ACTIVE profile. Login itself is NOT limited
--     here — Supabase Auth owns login rate limits + Turnstile captcha
--     (dashboard config, see docs/SECURITY-AUDIT.md Phase 5 section).
--   * Wrapper pattern: each wrapped RPC is renamed to <name>_impl
--     (execute revoked from authenticated) and re-created under its
--     original name/signature as a thin SECURITY DEFINER wrapper that
--     counts the hit first, then delegates. PostgREST surface is
--     unchanged. To wrap another RPC, add one row to the values list
--     in section 1b.
--   * Honest limit: the hit is counted in the caller's transaction, so
--     a call whose impl raises rolls its hit back — only successful
--     calls consume budget. That fully bounds resource creation (the
--     NestJS 30/min creation throttles' purpose), but failed
--     verify_pickup_code guesses are NOT counted (the code is visible
--     to ordersAdvance staff in bootstrap anyway; it is a handoff
--     check, not a staff secret). Counting failed attempts needs an
--     autonomous transaction (Edge Function front door or an
--     error-envelope contract change) — residual risk in
--     docs/SECURITY-AUDIT.md, not silently claimed here.
--   * Old windows are pruned opportunistically for the calling
--     actor+bucket, so the table stays tiny without pg_cron.

begin;

-- ===========================================================================
-- 1a. Rate limiter table + counting function
-- ===========================================================================

create table if not exists public.rpc_rate_limits (
  actor        uuid not null,
  bucket       text not null,
  window_start timestamptz not null,
  hits         int not null default 0 check (hits >= 0),
  primary key (actor, bucket, window_start)
);

alter table public.rpc_rate_limits enable row level security;
revoke all on public.rpc_rate_limits from public, anon, authenticated;
-- No policies: only SECURITY DEFINER functions (owner) touch this table.

create or replace function public._rate_limit(
  p_bucket text, p_limit int, p_window_seconds int default 60)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_window timestamptz;
  v_hits int;
begin
  if v_actor is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_limit is null or p_limit < 1
     or p_window_seconds is null or p_window_seconds < 1 then
    raise exception 'invalid rate limit' using errcode = '22023';
  end if;
  v_window := to_timestamp(
    floor(extract(epoch from clock_timestamp()) / p_window_seconds)
    * p_window_seconds);
  insert into public.rpc_rate_limits (actor, bucket, window_start, hits)
  values (v_actor, p_bucket, v_window, 1)
  on conflict (actor, bucket, window_start)
  do update set hits = public.rpc_rate_limits.hits + 1
  returning hits into v_hits;
  -- Opportunistic prune of this actor+bucket's expired windows.
  delete from public.rpc_rate_limits
   where actor = v_actor and bucket = p_bucket
     and window_start < v_window - make_interval(secs => p_window_seconds);
  if v_hits > p_limit then
    raise exception 'Too many requests. Please wait a minute and try again.'
      using errcode = 'P0429';
  end if;
end $$;
revoke all on function public._rate_limit(text, int, int)
  from public, anon, authenticated;

-- ===========================================================================
-- 1b. Wrap creation (30/min, NestJS parity) and auth-adjacent /
--     guessable-code (10/min) RPCs.
--     (name, identity args, wrapper arg declarations, call args, limit)
-- ===========================================================================

do $$
declare
  w record;
begin
  for w in
    select * from (values
      -- creation endpoints: NestJS @Throttle 30/min
      ('create_appointment',      'jsonb',          'payload jsonb',              'payload',              30),
      ('join_waitlist',           'jsonb',          'payload jsonb',              'payload',              30),
      ('create_recurring_rule',   'jsonb',          'payload jsonb',              'payload',              30),
      ('create_triage_case',      'jsonb',          'payload jsonb',              'payload',              30),
      ('create_thread',           'jsonb',          'payload jsonb',              'payload',              30),
      ('send_thread_reply',       'text, jsonb',    'p_thread_id text, payload jsonb', 'p_thread_id, payload', 30),
      ('register_client',         'jsonb',          'payload jsonb',              'payload',              30),
      ('add_visit_note',          'text, jsonb',    'p_pet_id text, payload jsonb',    'p_pet_id, payload',    30),
      ('add_medical_record',      'text, text, jsonb', 'p_pet_id text, p_kind text, payload jsonb', 'p_pet_id, p_kind, payload', 30),
      ('create_reminder',         'jsonb',          'payload jsonb',              'payload',              30),
      ('generate_reminders',      '',               '',                           '',                     30),
      ('create_message_template', 'jsonb',          'payload jsonb',              'payload',              30),
      ('save_announcement_draft', 'jsonb',          'payload jsonb',              'payload',              30),
      ('create_order',            'jsonb',          'payload jsonb',              'payload',              30),
      ('add_product',             'jsonb',          'payload jsonb',              'payload',              30),
      ('create_purchase_order',   'jsonb',          'payload jsonb',              'payload',              30),
      ('create_supplier',         'jsonb',          'payload jsonb',              'payload',              30),
      ('create_service',          'jsonb',          'payload jsonb',              'payload',              30),
      ('create_leave_request',    'jsonb',          'payload jsonb',              'payload',              30),
      -- auth-adjacent / guessable code: NestJS auth @Throttle 10/min
      ('create_invite_record',    'jsonb',          'payload jsonb',              'payload',              10),
      ('resend_invite',           'text',           'p_id text',                  'p_id',                 10),
      ('verify_pickup_code',      'text, jsonb',    'p_id text, payload jsonb',    'p_id, payload',        10)
    ) as t(name, id_args, decl_args, call_args, lim)
  loop
    -- Idempotent: only rename once. If <name>_impl already exists this
    -- migration (or its wrapper) has already been applied.
    if to_regprocedure(format('public.%I_impl(%s)', w.name, w.id_args)) is null then
      execute format('alter function public.%I(%s) rename to %I',
                     w.name, w.id_args, w.name || '_impl');
    end if;
    execute format(
      'revoke all on function public.%I_impl(%s) from public, anon, authenticated',
      w.name, w.id_args);
    execute format($fmt$
      create or replace function public.%I(%s)
      returns jsonb language plpgsql security definer
      set search_path = public, pg_temp
      as $body$
      begin
        perform public._rate_limit(%L, %s, 60);
        return public.%I_impl(%s);
      end $body$;
      $fmt$, w.name, w.decl_args, w.name, w.lim, w.name, w.call_args);
    execute format(
      'revoke all on function public.%I(%s) from public, anon',
      w.name, w.id_args);
    execute format(
      'grant execute on function public.%I(%s) to authenticated',
      w.name, w.id_args);
  end loop;
end $$;

-- ===========================================================================
-- 2. Prefs/profile migration: legacy "User" -> profiles (profiles primary)
-- ===========================================================================

alter table public.profiles
  add column if not exists contact text;
alter table public.profiles
  add column if not exists notification_prefs jsonb;

-- Least privilege: the foundation grant was table-wide SELECT on
-- profiles (team directory). Now that private prefs + contact live on
-- the row, narrow authenticated SELECT to directory columns only —
-- notification_prefs/contact are read via bootstrap()/RPCs
-- (SECURITY DEFINER), never by direct PostgREST select.
revoke select on public.profiles from authenticated;
grant select (id, email, name, access_role, clinical_role, status,
              appearance, legacy_user_id, created_at, updated_at)
  on public.profiles to authenticated;

-- Idempotent backfill: fills only empty profile fields from the linked
-- legacy row, so re-running (or running after staff already changed a
-- pref under the Supabase flag) never overwrites profiles. Returns the
-- number of profiles touched. service_role/owner only — not an RPC.
create or replace function public.migrate_legacy_prefs_to_profiles()
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare n int;
begin
  update public.profiles p set
    notification_prefs = coalesce(p.notification_prefs, u."notificationPrefs"),
    appearance = coalesce(p.appearance,
                          lower(u.appearance::text)),
    contact = coalesce(p.contact, u.contact),
    name = case when btrim(p.name) = '' then u.name else p.name end,
    email = case when btrim(p.email) = '' then u.email else p.email end,
    updated_at = now()
  from public."User" u
  where u.id = p.legacy_user_id
    and (p.notification_prefs is null and u."notificationPrefs" is not null
         or p.appearance is null and u.appearance is not null
         or p.contact is null and u.contact is not null
         or btrim(p.name) = '' or btrim(p.email) = '');
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.migrate_legacy_prefs_to_profiles()
  from public, anon, authenticated;

select public.migrate_legacy_prefs_to_profiles();

-- _own_prefs: profiles primary, legacy fallback (was legacy primary).
create or replace function public._own_prefs(me public.profiles)
returns jsonb language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare raw jsonb;
begin
  raw := me.notification_prefs;
  if raw is null and me.legacy_user_id is not null then
    select u."notificationPrefs" into raw from public."User" u
     where u.id = me.legacy_user_id;
  end if;
  return public._prefs_normalized(coalesce(raw, '{}'::jsonb));
end $$;
revoke all on function public._own_prefs(public.profiles)
  from public, anon, authenticated;
-- _save_own_prefs already dual-writes profiles + legacy (Phase 4c), so
-- the NestJS rollback path keeps seeing pref changes. Unchanged.

-- ===========================================================================
-- 3. bootstrap() re-issued: prefs + profile read profiles first
--    (rest byte-identical to 20261230030000_phase3_bootstrap.sql)
-- ===========================================================================

create or replace function public.bootstrap()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  legacy_id text;
  prefs jsonb;
  staff_json jsonb;
  pets_json jsonb;
  threads_json jsonb;
begin
  select p.* into me from public.profiles p
   where p.id = auth.uid() and p.status = 'ACTIVE';
  if me.id is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  legacy_id := me.legacy_user_id;

  -- Notification prefs (Phase 5): profiles.notification_prefs is the
  -- primary store; legacy "User"."notificationPrefs" is only a fallback
  -- for profiles not yet backfilled (normalizePrefs: known kinds only,
  -- default true).
  prefs := me.notification_prefs;
  if prefs is null and legacy_id is not null then
    select u."notificationPrefs" into prefs
      from public."User" u where u.id = legacy_id;
  end if;
  prefs := coalesce(prefs, '{}'::jsonb);
  prefs := jsonb_build_object(
    'booking', coalesce((prefs->>'booking')::boolean, true),
    'triage', coalesce((prefs->>'triage')::boolean, true),
    'inbox', coalesce((prefs->>'inbox')::boolean, true),
    'order', coalesce((prefs->>'order')::boolean, true),
    'inventory', coalesce((prefs->>'inventory')::boolean, true),
    'reminder', coalesce((prefs->>'reminder')::boolean, true),
    'announcement', coalesce((prefs->>'announcement')::boolean, true),
    'team', coalesce((prefs->>'team')::boolean, true));

  -- Staff/team (teamView): public user view + profile fields.
  staff_json := case when public.can('teamView') then coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', u.id, 'email', u.email, 'name', u.name, 'role', u.role,
      'clinicalRole', u."clinicalRole", 'status', u.status,
      'initials', u.initials, 'photoUrl', u."photoUrl",
      'focus', u.focus, 'years', u.years, 'bio', u.bio,
      'contact', u.contact, 'deactivatedAt', u."deactivatedAt")
      order by u.role asc, u.name asc)
    from public."User" u), '[]'::jsonb) else '[]'::jsonb end;

  pets_json := case when public.can('patients') then coalesce((
    select jsonb_agg(to_jsonb(p) || jsonb_build_object('owner',
        (select jsonb_build_object('id', c.id, 'name', c.name)
           from public."Client" c where c.id = p."ownerId"))
      order by p.name asc)
    from public."Pet" p), '[]'::jsonb) else '[]'::jsonb end;

  threads_json := case when public.can('inbox') then coalesce((
    select jsonb_agg(public._thread_json(t, false) order by t."createdAt" asc)
    from public."Thread" t), '[]'::jsonb) else '[]'::jsonb end;

  return jsonb_build_object(
    'staff', staff_json,
    'pets', pets_json,
    'petRecords', case when public.can('patients') then coalesce((
      select jsonb_agg(public._pet_record_json(p.id) order by p.name asc)
      from public."Pet" p), '[]'::jsonb) else '[]'::jsonb end,

    'appointments', case when public.can('schedule') then coalesce((
      select jsonb_agg(to_jsonb(a) || jsonb_build_object(
          'pet', (select jsonb_build_object('id', p.id, 'name', p.name, 'petCode', p."petCode")
                    from public."Pet" p where p.id = a."petId"),
          'staff', (select jsonb_build_object('id', u.id, 'name', u.name, 'role', u.role)
                    from public."User" u where u.id = a."staffId"))
        order by a.start asc)
      from public."Appointment" a), '[]'::jsonb) else '[]'::jsonb end,

    'queue', case when public.can('checkin') then coalesce((
      select jsonb_agg(to_jsonb(w) || jsonb_build_object('appointment',
          (select to_jsonb(a) || jsonb_build_object(
              'pet', (select jsonb_build_object('id', p.id, 'name', p.name, 'petCode', p."petCode")
                        from public."Pet" p where p.id = a."petId"),
              'staff', (select jsonb_build_object('id', u.id, 'name', u.name, 'role', u.role)
                        from public."User" u where u.id = a."staffId"))
             from public."Appointment" a where a.id = w."appointmentId"))
        order by w."queueNumber" asc)
      from public."WaitingEntry" w), '[]'::jsonb) else '[]'::jsonb end,

    'waitlist', case when public.can('bookings') then coalesce((
      select jsonb_agg(to_jsonb(w) order by w."addedAt" asc)
      from public."WaitlistEntry" w), '[]'::jsonb) else '[]'::jsonb end,

    'recurringRules', case when public.can('schedule') then coalesce((
      select jsonb_agg(to_jsonb(r) || jsonb_build_object(
          'pet', (select jsonb_build_object('id', p.id, 'name', p.name, 'petCode', p."petCode")
                    from public."Pet" p where p.id = r."petId"),
          'staff', (select jsonb_build_object('id', u.id, 'name', u.name, 'role', u.role)
                    from public."User" u where u.id = r."staffId"))
        order by r.label asc)
      from public."RecurringRule" r), '[]'::jsonb) else '[]'::jsonb end,

    'clients', case when public.can('clients') then coalesce((
      select jsonb_agg(to_jsonb(c) || jsonb_build_object('pets',
          coalesce((select jsonb_agg(to_jsonb(p) order by p.name asc)
                      from public."Pet" p where p."ownerId" = c.id), '[]'::jsonb))
        order by c.name asc)
      from public."Client" c), '[]'::jsonb) else '[]'::jsonb end,

    'reminders', case when public.can('reminders') then coalesce((
      select jsonb_agg(to_jsonb(r) || jsonb_build_object('pet',
          (select jsonb_build_object('id', p.id, 'name', p.name, 'petCode', p."petCode")
             from public."Pet" p where p.id = r."petId"))
        order by (r.status <> 'PENDING') asc,
                 case when r.status = 'PENDING' then r."dueAt" end asc,
                 case when r.status <> 'PENDING' then r."createdAt" end desc)
      from public."Reminder" r), '[]'::jsonb) else '[]'::jsonb end,

    -- Triage: NEW first by urgency rank, REVIEWED by verdictAt desc
    -- (TriageService.sortQueue over createdAt-asc input).
    'triage', case when public.can('triageConfirm') then coalesce((
      select jsonb_agg(to_jsonb(t) || jsonb_build_object('pet',
          (select jsonb_build_object('id', p.id, 'name', p.name,
              'petCode', p."petCode", 'species', p.species, 'breed', p.breed,
              'ownerId', p."ownerId", 'ownerName', p."ownerName",
              'owner', (select jsonb_build_object('id', c.id, 'name', c.name,
                          'phone', c.phone, 'email', c.email)
                          from public."Client" c where c.id = p."ownerId"))
             from public."Pet" p where p.id = t."petId"))
        order by (t."reviewStatus" <> 'NEW') asc,
                 case when t."reviewStatus" = 'NEW' then
                   case t.urgency when 'URGENT' then 0 when 'HIGH' then 1
                                  when 'MODERATE' then 2 else 3 end end asc,
                 t."createdAt" asc,
                 case when t."reviewStatus" <> 'NEW' then t."verdictAt" end desc nulls last)
      from public."TriageCase" t), '[]'::jsonb) else '[]'::jsonb end,

    'threads', threads_json,
    'threadDetails', case when public.can('inbox') then coalesce((
      select jsonb_agg(public._thread_json(t, true) order by t."createdAt" asc)
      from public."Thread" t), '[]'::jsonb) else '[]'::jsonb end,

    'products', case when public.can('inventoryManage') then coalesce((
      select jsonb_agg((to_jsonb(p) || jsonb_build_object(
          'price', p."priceCentavos" / 100.0,
          'signoff', case when p."signoffById" is not null and p."signoffAt" is not null
            then jsonb_build_object('by', p."signoffById", 'at', p."signoffAt")
            else null end,
          'lowStock', p.stock > 0 and p.stock <= 6,
          'outOfStock', p.stock = 0,
          'batches', coalesce((select jsonb_agg(public._batch_json(b) order by b.expiry asc)
                                 from public."ProductBatch" b
                                where b."productId" = p.id), '[]'::jsonb)))
        order by p."createdAt" asc)
      from public."Product" p), '[]'::jsonb) else '[]'::jsonb end,

    'batches', case when public.can('inventoryManage') then coalesce((
      select jsonb_agg(public._batch_json(b) || jsonb_build_object('product',
          (select jsonb_build_object('id', p.id, 'name', p.name)
             from public."Product" p where p.id = b."productId"))
        order by b.expiry asc)
      from public."ProductBatch" b), '[]'::jsonb) else '[]'::jsonb end,

    'suppliers', case when public.can('inventoryManage') then coalesce((
      select jsonb_agg(to_jsonb(s) || jsonb_build_object('productIds',
          coalesce((select jsonb_agg(sp."productId")
                      from public."SupplierProduct" sp
                     where sp."supplierId" = s.id), '[]'::jsonb))
        order by s."createdAt" asc)
      from public."Supplier" s), '[]'::jsonb) else '[]'::jsonb end,

    'purchaseOrders', case when public.can('inventoryManage') then coalesce((
      select jsonb_agg(to_jsonb(po) || jsonb_build_object(
          'supplier', (select jsonb_build_object('id', s.id, 'name', s.name)
                         from public."Supplier" s where s.id = po."supplierId"),
          'lines', coalesce((select jsonb_agg(to_jsonb(l) || jsonb_build_object(
                                'unitPrice', l."unitPriceCentavos" / 100.0))
                               from public."PurchaseOrderLine" l
                              where l."purchaseOrderId" = po.id), '[]'::jsonb),
          'totalCentavos', coalesce((select sum(l.qty * l."unitPriceCentavos")
                               from public."PurchaseOrderLine" l
                              where l."purchaseOrderId" = po.id), 0),
          'total', coalesce((select sum(l.qty * l."unitPriceCentavos")
                               from public."PurchaseOrderLine" l
                              where l."purchaseOrderId" = po.id), 0) / 100.0)
        order by po."createdAt" desc)
      from public."PurchaseOrder" po), '[]'::jsonb) else '[]'::jsonb end,

    'orders', case when public.can('ordersAdvance') then coalesce((
      select jsonb_agg(to_jsonb(o) || jsonb_build_object(
          'lines', coalesce((select jsonb_agg(to_jsonb(l) || jsonb_build_object(
                                'unitPrice', l."unitPriceCentavos" / 100.0))
                               from public."OrderLine" l
                              where l."orderId" = o.id), '[]'::jsonb),
          'subtotalCentavos', coalesce((select sum(l.qty * l."unitPriceCentavos")
                               from public."OrderLine" l
                              where l."orderId" = o.id), 0),
          'discountCentavos', coalesce(o."discountCentavos", 0),
          'totalCentavos', coalesce(o."totalCentavos",
              greatest(0, coalesce((select sum(l.qty * l."unitPriceCentavos")
                               from public."OrderLine" l
                              where l."orderId" = o.id), 0)
                          - coalesce(o."discountCentavos", 0))),
          'total', coalesce(o."totalCentavos",
              greatest(0, coalesce((select sum(l.qty * l."unitPriceCentavos")
                               from public."OrderLine" l
                              where l."orderId" = o.id), 0)
                          - coalesce(o."discountCentavos", 0))) / 100.0)
        order by o."placedAt" desc)
      from public."Order" o), '[]'::jsonb) else '[]'::jsonb end,

    -- Billing: open by dueAt asc, paid by paidAt desc (sortInvoices);
    -- amountCentavos + effectiveStatus/isOverdue derived (mapInvoice).
    'invoices', case when public.can('billing') then coalesce((
      select jsonb_agg(to_jsonb(i) || jsonb_build_object(
          'amountCentavos', i.amount * 100,
          'effectiveStatus', case when i.status <> 'PAID' and i."dueAt" < now()
                                  then 'OVERDUE' else i.status::text end,
          'isOverdue', i.status <> 'PAID' and i."dueAt" < now())
        order by (i.status = 'PAID') asc,
                 case when i.status <> 'PAID' then i."dueAt" end asc,
                 case when i.status = 'PAID' then i."paidAt" end desc nulls last)
      from public."Invoice" i), '[]'::jsonb) else '[]'::jsonb end,

    'refunds', case when public.can('billing') then coalesce((
      select jsonb_agg(to_jsonb(r) || jsonb_build_object(
          'amount', r."amountCentavos" / 100.0)
        order by r.at desc)
      from public."Refund" r), '[]'::jsonb) else '[]'::jsonb end,

    'dayClose', case when public.can('billing') then
      (select to_jsonb(d) from public."DayClose" d where d.id = 'current')
      else null end,

    'announcements', case when public.can('announcements') then coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', a.id, 'title', a.title, 'body', a.body,
          'audience', case a.audience when 'ALL' then 'all'
                        when 'AWAITING_PICKUP' then 'awaiting-pickup'
                        else 'app-users' end,
          'channel', case coalesce(a.channel, 'IN_APP') when 'SMS' then 'sms'
                        when 'EMAIL' then 'email' when 'PUSH' then 'push'
                        else 'in-app' end,
          'status', lower(a.status::text),
          'createdAt', a."createdAt", 'sentAt', a."sentAt",
          'scheduledFor', a."scheduledFor", 'audienceCount', a."audienceCount")
        order by a."createdAt" asc)
      from public."Announcement" a), '[]'::jsonb) else '[]'::jsonb end,

    -- Notifications: visibility + prefs filter (NotificationsService).
    'notifications', case when public.can('notifications') then coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', n.id, 'kind', lower(n.kind::text), 'title', n.title,
          'body', n.body, 'at', n.at, 'read', n.read, 'href', n.href,
          'urgent', n.urgent,
          'reminderScope', lower(n."reminderScope"::text),
          'actorId', n."actorId", 'recipientUserId', n."recipientUserId",
          'recipientRole', case n."recipientRole"
            when 'SUPER_ADMIN' then 'superAdmin' when 'ADMIN' then 'admin'
            when 'DOCTOR' then 'vet' when 'STAFF_GROOMER' then 'staffGroomer'
            else null end,
          'sourceRef', n."sourceRef", 'event', n.event)
        order by n.at desc)
      from public."ClinicNotification" n
      where coalesce((prefs->>lower(n.kind::text))::boolean, true)
        and (
          me.access_role in ('SUPER_ADMIN', 'ADMIN')
          or (n."recipientUserId" is not null and n."recipientUserId" = legacy_id)
          or (n."recipientUserId" is null
              and (n."actorId" is null or n."actorId" <> legacy_id)
              and case
                when n."recipientRole" is not null
                  then n."recipientRole"::text = me.access_role::text
                when n.kind = 'BOOKING' then me.access_role = 'DOCTOR'
                when n.kind = 'TRIAGE'
                  then me.access_role = 'DOCTOR' and n.urgent is true
                when n.kind = 'INBOX' then true
                when n.kind in ('ORDER', 'INVENTORY')
                  then me.access_role = 'STAFF_GROOMER'
                when n.kind = 'REMINDER' then
                  (me.access_role = 'DOCTOR' and n."reminderScope" = 'CLINICAL')
                  or (me.access_role = 'STAFF_GROOMER' and n."reminderScope" = 'GROOMING')
                when n.kind = 'ANNOUNCEMENT' then true
                else false end))
      ), '[]'::jsonb) else '[]'::jsonb end,

    'templates', case when public.can('reminders') then coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', t.id, 'name', t.name,
          'channel', case t.channel when 'SMS' then 'SMS'
                        when 'PUSH' then 'Push' else 'Both' end,
          'category', t.category, 'body', t.body)
        order by t."createdAt" asc)
      from public."MessageTemplate" t), '[]'::jsonb) else '[]'::jsonb end,

    -- Leave: teamManage all, others own (listLeaveFor + mapLeave).
    'leaveRequests', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', l.id, 'memberId', l."memberId", 'memberName', l."memberName",
          'kind', case l.kind when 'LEAVE' then 'leave' else 'shiftSwap' end,
          'startDate', l."startDate", 'endDate', l."endDate",
          'reason', l.reason, 'status', lower(l.status::text),
          'decidedBy', l."decidedBy", 'decidedAt', l."decidedAt")
        order by (l.status <> 'PENDING') asc, l."startDate" desc)
      from public."LeaveRequest" l
      where public.can('teamManage') or l."memberId" = legacy_id),
      '[]'::jsonb),

    'branches', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', b.id, 'name', b.name, 'address', b.address,
          'phone', b.phone, 'hours', b.hours)
        order by b."sortOrder" asc, b.name asc)
      from public."Branch" b), '[]'::jsonb),

    'feedback', case when public.can('analytics') then jsonb_build_object(
        'feedback', coalesce((
          select jsonb_agg(jsonb_build_object(
              'id', f.id, 'ownerId', f."ownerId", 'petName', f."petName",
              'rating', f.rating, 'comment', f.comment,
              'createdAt', f."createdAt", 'serviceId', f."serviceId")
            order by f."createdAt" desc)
          from public."Feedback" f), '[]'::jsonb),
        'summary', jsonb_build_object(
          'total', (select count(*) from public."Feedback"),
          'average', coalesce((select round(avg(rating)::numeric, 1)
                                  from public."Feedback"), 0),
          'distribution', jsonb_build_object(
            '1', (select count(*) from public."Feedback" where rating = 1),
            '2', (select count(*) from public."Feedback" where rating = 2),
            '3', (select count(*) from public."Feedback" where rating = 3),
            '4', (select count(*) from public."Feedback" where rating = 4),
            '5', (select count(*) from public."Feedback" where rating = 5))))
      else '[]'::jsonb end,

    'audit', case when public.can('auditLog') then jsonb_build_object(
        'total', (select count(*) from public."AuditEntry"),
        'limit', 200, 'offset', 0,
        'entries', coalesce((
          select jsonb_agg(e order by e_at desc) from (
            select jsonb_build_object(
              'id', a.id, 'at', a.at, 'actorId', a."actorId",
              'actor', a."actorName", 'action', a.action,
              'target', a.target, 'detail', a.detail) as e, a.at as e_at
            from public."AuditEntry" a order by a.at desc limit 200) s),
          '[]'::jsonb))
      else '[]'::jsonb end,

    -- Settings: mapped view, defaults when no row (mapSettings).
    'settings', (
      select jsonb_build_object(
        'notifications', jsonb_build_object(
          'bookingRequests', coalesce(s."notifBookingRequests", true),
          'triageAlerts', coalesce(s."notifTriageAlerts", true),
          'pickupReady', coalesce(s."notifPickupReady", true)),
        'clinic', jsonb_build_object(
          'name', coalesce(s."clinicName", 'CarePaws Veterinary Clinic'),
          'phone', coalesce(s."clinicPhone", '+63 2 8712 4409'),
          'address', coalesce(s."clinicAddress",
            'Unit 12, Greenhills Shopping Centre, Shaw Blvd'),
          'hours', coalesce(s."clinicHours", 'Mon–Sat, 9:00 AM – 6:00 PM')),
        'booking', jsonb_build_object(
          'slotMinutes', coalesce(s."slotMinutes", 30),
          'reminderLeadHours', coalesce(s."reminderLeadHours", 24)),
        'appearance', coalesce(s.appearance, 'system'))
      from (select 1) one
      left join public."ClinicSettings" s on s.id = 'current'),

    -- Permissions: overrides from permission_overrides (Phase 2 store;
    -- NestJS read ClinicSettings.permissionOverrides JSON — same shape).
    'permissions', case when public.can('rolesEditor') then jsonb_build_object(
        'overrides', coalesce((
          select jsonb_object_agg(cap, cell) from (
            select o.capability as cap,
                   jsonb_object_agg(o.role::text, o.allowed) as cell
            from public.permission_overrides o group by o.capability) g),
          '{}'::jsonb))
      else null end,

    'notificationPrefs', prefs,

    'profile', case when public.can('settingsSelf') then (
      select jsonb_build_object(
        'name', me.name, 'email', me.email,
        'phone', coalesce(me.contact, u.contact, ''),
        'appearance', coalesce(me.appearance,
          lower(coalesce(u.appearance::text, 'SYSTEM'))))
      from (select 1) one
      left join public."User" u on u.id = legacy_id)
      else null end,

    'services', coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', s.id, 'name', s.name,
          'durationMinutes', s."durationMinutes",
          'priceCentavos', s."priceCentavos",
          'price', s."priceCentavos" / 100.0,
          'role', s.role,
          'serviceKind', case s.role when 'GROOMER' then 'GROOMING'
                           else 'CLINICAL' end,
          'active', s.active, 'sortOrder', s."sortOrder")
        order by s."sortOrder" asc, s.id asc)
      from public."Service" s
      where s.active or public.can('settingsClinic')), '[]'::jsonb),

    'promoCodes', case when public.can('billing') then coalesce((
      select jsonb_agg(jsonb_build_object(
          'id', p.id, 'code', p.code, 'label', p.label, 'detail', p.detail,
          'active', p.active, 'sortOrder', p."sortOrder",
          'discountType', p."discountType", 'discountValue', p."discountValue",
          'serviceId', p."serviceId", 'oncePerPet', p."oncePerPet",
          'usageLimit', p."usageLimit", 'remainingUses', p."remainingUses",
          'expiresAt', p."expiresAt")
        order by p."sortOrder" asc, p.code asc)
      from public."PromoCode" p where p.active), '[]'::jsonb)
      else '[]'::jsonb end,

    -- Availability for clinical staff (from staff list; empty week when
    -- unset — BootstrapService fan-out parity).
    'availability', case when public.can('teamView') then coalesce((
      select jsonb_agg(jsonb_build_object(
          'staffId', u.id,
          'days', coalesce(a.days, (
            select jsonb_agg(jsonb_build_object(
                     'day', d, 'enabled', false, 'blocks', '[]'::jsonb)
                     order by d)
            from generate_series(0, 6) d)))
        order by u.role asc, u.name asc)
      from public."User" u
      left join public."StaffAvailability" a on a."staffId" = u.id
      where u.role not in ('ADMIN', 'SUPER_ADMIN')), '[]'::jsonb)
      else '[]'::jsonb end
  );
end $$;

revoke all on function public.bootstrap() from public, anon;
grant execute on function public.bootstrap() to authenticated;

-- ===========================================================================
-- 4. update_own_profile re-issued: phone now also persists to
--    profiles.contact (was legacy-only; profile-only accounts lost it)
-- ===========================================================================

create or replace function public.update_own_profile(payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  legacy public."User";
  v_appearance text;
  v_name text;
  v_email text;
  v_phone text;
begin
  perform public._require_cap('settingsSelf');
  me := public._actor();
  perform public._reject_unknown_keys(payload,
    array['name', 'email', 'phone', 'appearance']);
  perform public._payload_text(payload, 'name', 0, 120, false);
  perform public._payload_text(payload, 'email', 0, 200, false);
  perform public._payload_text(payload, 'phone', 0, 60, false);
  perform public._payload_enum(payload, 'appearance',
    array['system', 'light', 'dark', 'SYSTEM', 'LIGHT', 'DARK'], false);
  v_appearance := lower(payload ->> 'appearance');
  if me.legacy_user_id is not null then
    select u.* into legacy from public."User" u
     where u.id = me.legacy_user_id for update;
  end if;
  if v_appearance is not null
     and not (payload ? 'name') and not (payload ? 'email')
     and not (payload ? 'phone') then
    if legacy.id is not null then
      update public."User"
         set appearance = upper(v_appearance)::public."Appearance",
             "updatedAt" = public._now_utc()
       where id = legacy.id returning * into legacy;
    end if;
    update public.profiles set appearance = v_appearance, updated_at = now()
     where id = me.id;
    perform public.audit_write('Updated appearance', me.access_role::text,
      'Appearance set to ' || v_appearance || ' in Settings.');
    return jsonb_build_object(
      'name', coalesce(legacy.name, me.name),
      'email', coalesce(legacy.email, me.email),
      'phone', coalesce(me.contact, legacy.contact, ''),
      'appearance', v_appearance);
  end if;
  v_name := case when payload ? 'name' then btrim(payload ->> 'name')
                 else coalesce(legacy.name, me.name) end;
  v_email := lower(case when payload ? 'email'
                        then btrim(payload ->> 'email')
                        else coalesce(legacy.email, me.email) end);
  v_phone := case when payload ? 'phone' then btrim(payload ->> 'phone')
                  else coalesce(me.contact, legacy.contact, '') end;
  if v_name = '' then
    raise exception 'Enter your name.' using errcode = '22023';
  end if;
  if v_email !~ '^\S+@\S+\.\S+$' then
    raise exception 'Enter a valid email address.' using errcode = '22023';
  end if;
  if v_phone = '' then
    raise exception 'Enter your phone number.' using errcode = '22023';
  end if;
  if exists (select 1 from public."User" u
              where u.email = v_email
                and u.id is distinct from me.legacy_user_id)
     or exists (select 1 from public.profiles p
                 where lower(p.email) = v_email and p.id <> me.id) then
    raise exception 'That email is already in use.' using errcode = '22023';
  end if;
  if legacy.id is not null then
    update public."User" set
      name = v_name, email = v_email, contact = v_phone,
      appearance = coalesce(
        upper(v_appearance)::public."Appearance", appearance),
      "updatedAt" = public._now_utc()
    where id = legacy.id returning * into legacy;
  end if;
  update public.profiles set
    name = v_name, email = v_email, contact = v_phone,
    appearance = coalesce(v_appearance, appearance), updated_at = now()
  where id = me.id;
  perform public.audit_write('Updated own profile', me.access_role::text,
    'Name, email, or phone changed in Settings.');
  return jsonb_build_object(
    'name', v_name, 'email', v_email, 'phone', v_phone,
    'appearance', coalesce(v_appearance,
      lower(coalesce(legacy.appearance::text, me.appearance, 'SYSTEM'))));
end $$;

revoke all on function public.update_own_profile(jsonb) from public, anon;
grant execute on function public.update_own_profile(jsonb) to authenticated;

commit;
