-- CarePaws Phase 3: read path — bootstrap() RPC.
-- NOT applied live in this phase (local proof only; see
-- docs/supabase-pure-phase3-preapply.md).
--
-- Returns the exact JSONB shape of NestJS GET /bootstrap
-- (backend/src/bootstrap/bootstrap.service.ts): 35 collections, same
-- row shapes the frontend mappers (lib/mappers.ts via lib/remote.ts)
-- already consume, same capability gating:
--   * gated collections are [] / null when can(capability) is false
--     (live permission_overrides included via can());
--   * triage/billing collections empty without triageConfirm/billing
--     (NestJS maps their internal 403 to empty hydration);
--   * leave: teamManage sees all, others only their own rows;
--   * notifications: visibility rules + per-user prefs filter, as in
--     NotificationsService.list;
--   * services: inactive rows only with settingsClinic;
--   * settings/branches/notificationPrefs ungated for active profiles
--     (matches their NestJS endpoints: any authenticated role).
-- Caller identity: auth.uid() -> profiles (ACTIVE only) ->
-- legacy_user_id. No profile / deactivated / anon: exception 42501.
-- SECURITY DEFINER + pinned search_path; anon revoked. Direct table
-- RLS (Phase 2) is unchanged — this RPC is the one-request read path,
-- PostgREST table selects remain policy-gated as before.

begin;

-- ---------------------------------------------------------------------------
-- Helpers (internal; not granted to anyone — called by bootstrap only,
-- which runs as definer).
-- ---------------------------------------------------------------------------

-- Manila today as a date (batch expiry derivations).
create or replace function public._manila_today()
returns date language sql stable
set search_path = public, pg_temp
as $$ select (now() at time zone 'Asia/Manila')::date $$;

-- ProductBatch row + derived expiry fields (InventoryService.mapBatch).
create or replace function public._batch_json(b public."ProductBatch")
returns jsonb language sql stable
set search_path = public, pg_temp
as $$
  select to_jsonb(b) || jsonb_build_object(
    'daysUntilExpiry', (b.expiry::date - public._manila_today()),
    'expiryStatus', case
      when (b.expiry::date - public._manila_today()) < 0 then 'expired'
      when (b.expiry::date - public._manila_today()) <= 30 then 'expiring'
      else 'ok' end)
$$;

-- Pet record aggregate (PetsService.record): pet + owner + ordered
-- medical collections. Null when the pet does not exist.
create or replace function public._pet_record_json(pid text)
returns jsonb language sql stable security definer
set search_path = public, pg_temp
as $$
  select to_jsonb(p) || jsonb_build_object(
    'owner', (select to_jsonb(c) from public."Client" c where c.id = p."ownerId"),
    'visits', coalesce((select jsonb_agg(to_jsonb(v) order by v.date desc, v."createdAt" desc)
      from public."VisitNote" v where v."petId" = p.id), '[]'::jsonb),
    'vaccinations', coalesce((select jsonb_agg(to_jsonb(v) order by v."dueDate" asc)
      from public."Vaccination" v where v."petId" = p.id), '[]'::jsonb),
    'labResults', coalesce((select jsonb_agg(to_jsonb(v) order by v.date desc)
      from public."LabResult" v where v."petId" = p.id), '[]'::jsonb),
    'prescriptions', coalesce((select jsonb_agg(to_jsonb(v) order by v.date desc)
      from public."Prescription" v where v."petId" = p.id), '[]'::jsonb),
    'weightHistory', coalesce((select jsonb_agg(to_jsonb(v) order by v.date asc)
      from public."WeightEntry" v where v."petId" = p.id), '[]'::jsonb),
    'allergyFlags', coalesce((select jsonb_agg(to_jsonb(v) order by v.allergen asc)
      from public."AllergyFlag" v where v."petId" = p.id), '[]'::jsonb),
    'timeline', coalesce((select jsonb_agg(to_jsonb(v) order by v.date desc)
      from public."TimelineEntry" v where v."petId" = p.id), '[]'::jsonb),
    'reminders', coalesce((select jsonb_agg(to_jsonb(v) order by v."createdAt" desc)
      from public."Reminder" v where v."petId" = p.id), '[]'::jsonb))
  from public."Pet" p where p.id = pid
$$;

-- Thread row + pet/assignee selects + lastMessage (InboxService list/get).
create or replace function public._thread_json(t public."Thread", with_messages boolean)
returns jsonb language sql stable security definer
set search_path = public, pg_temp
as $$
  select to_jsonb(t) || jsonb_build_object(
    'pet', (select jsonb_build_object('id', p.id, 'name', p.name, 'petCode', p."petCode")
      from public."Pet" p where p.id = t."petId"),
    'assignee', (select jsonb_build_object('id', u.id, 'name', u.name,
        'role', u.role, 'clinicalRole', u."clinicalRole")
      from public."User" u where u.id = t."assigneeId"),
    'lastMessage', (select to_jsonb(m) from public."ThreadMessage" m
      where m."threadId" = t.id order by m.at desc limit 1))
    || case when with_messages then jsonb_build_object('messages',
        coalesce((select jsonb_agg(to_jsonb(m) order by m.at asc)
          from public."ThreadMessage" m where m."threadId" = t.id), '[]'::jsonb))
      else '{}'::jsonb end
$$;

revoke all on function public._manila_today() from public, anon, authenticated;
revoke all on function public._batch_json(public."ProductBatch") from public, anon, authenticated;
revoke all on function public._pet_record_json(text) from public, anon, authenticated;
revoke all on function public._thread_json(public."Thread", boolean) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Supporting read RPCs (parity with the former fan-out endpoints).
-- ---------------------------------------------------------------------------

create or replace function public.pet_record(pid text)
returns jsonb language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare result jsonb;
begin
  if not public.can('patients') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  result := public._pet_record_json(pid);
  if result is null then
    raise exception 'Pet not found.' using errcode = 'P0002';
  end if;
  return result;
end $$;

create or replace function public.thread_detail(tid text)
returns jsonb language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare result jsonb;
begin
  if not public.can('inbox') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select public._thread_json(t, true) into result
    from public."Thread" t where t.id = tid;
  if result is null then
    raise exception 'Unknown thread %', tid using errcode = 'P0002';
  end if;
  return result;
end $$;

create or replace function public.staff_availability(sid text)
returns jsonb language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare result jsonb;
begin
  if public.current_role() is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not exists (select 1 from public."User" u where u.id = sid) then
    raise exception 'Unknown staff %', sid using errcode = 'P0002';
  end if;
  select jsonb_build_object('staffId', sid, 'days', a.days) into result
    from public."StaffAvailability" a where a."staffId" = sid;
  if result is null then
    raise exception 'No availability for staff %.', sid using errcode = 'P0002';
  end if;
  return result;
end $$;

revoke all on function public.pet_record(text) from public, anon;
revoke all on function public.thread_detail(text) from public, anon;
revoke all on function public.staff_availability(text) from public, anon;
grant execute on function public.pet_record(text) to authenticated;
grant execute on function public.thread_detail(text) to authenticated;
grant execute on function public.staff_availability(text) to authenticated;

-- ---------------------------------------------------------------------------
-- bootstrap(): one-request hydration aggregate.
-- ---------------------------------------------------------------------------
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

  -- Notification prefs: legacy User row is the store during transition
  -- (normalizePrefs: known kinds only, default true).
  select coalesce(u."notificationPrefs", '{}'::jsonb) into prefs
    from public."User" u where u.id = legacy_id;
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
        'name', u.name, 'email', u.email,
        'phone', coalesce(u.contact, ''),
        'appearance', lower(coalesce(u.appearance::text, 'SYSTEM')))
      from public."User" u where u.id = legacy_id)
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

commit;
