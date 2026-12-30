-- CarePaws Phase 4 Slice C: commerce + admin write RPCs (pure Supabase).
-- LOCAL ONLY — not applied live in this slice. Completes Phase 4: every
-- lib/api-actions.ts mutation now has a Supabase RPC behind
-- CAREPAWS_BACKEND=supabase (default nest, zero behavior change).
--
-- Parity spec: backend/src/commerce (orders/inventory/billing + DTOs +
-- money), backend/src/services (catalog CRUD + promo), backend/src/admin
-- (team invite/clinical-role/permissions/leave/branches/settings),
-- backend/src/staff (deactivate/reactivate), backend/src/comms
-- notification prefs + stock-crossing notifications.
--
-- Same contract as Slices A/B: SECURITY DEFINER, pinned search_path,
-- can(capability) FIRST (method-level cap overrides class-level, NestJS
-- CapabilityGuard parity), anon/public revoked, authenticated granted,
-- DTO bounds + payload whitelist, integer centavos for commerce money
-- (Invoice.amount / Client.lifetimeSpend stay whole pesos), audit +
-- notification emit/retract in the same transaction, row locks where a
-- check-then-write must serialize (order status, stock, promo claim,
-- invoice exactly-once counter, leave overlap, permission replace).
--
-- Dual-write during transition: team/profile/prefs writes update the
-- legacy "User" row AND the linked profiles row (when one exists), and
-- save_permissions writes permission_overrides (can() store) AND
-- ClinicSettings.permissionOverrides JSON (NestJS store), so flipping
-- back to NestJS (rollback) sees the same state.
--
-- Invite boundary (honest): create_invite_record / resend_invite mint
-- the same hashed-token record NestJS does (SHA-256 hash only, 7-day
-- expiry, plaintext returned once) on the legacy User row — during
-- transition the NestJS accept-invite path can still redeem it. Creating
-- the Supabase Auth user + invite link (service_role) is the Phase 5
-- invite-staff Edge Function; a profile-only invite (no legacy row)
-- cannot be resent from SQL and raises that boundary explicitly.
-- revoke_invite deletes legacy + profile rows; deleting the orphan
-- auth.users row also needs the Edge Function (a profile-less auth user
-- has can() = false everywhere, so access is already dead).
--
-- Sessions: deactivate revokes legacy RefreshToken rows (NestJS parity)
-- and flips profiles.status so can() denies immediately; killing the
-- Supabase Auth refresh session itself (admin ban) is Phase 5 Edge.
--
-- Feedback has no mutation in NestJS or lib/api-actions.ts (analytics
-- read only, already in bootstrap) — none invented here. CSV exports
-- are read-side (frontend builds CSV from hydrated rows); the only
-- server touch was the audit-log capability probe, replaced under the
-- supabase flag by audit_log_access().

begin;

-- Per-user notification prefs for profile-only accounts (legacy
-- User.notificationPrefs stays the transition store bootstrap reads;
-- prefs RPCs dual-write both when both rows exist).
alter table public.profiles
  add column if not exists notification_prefs jsonb;

-- ===========================================================================
-- Internal helpers (Slice C)
-- ===========================================================================

-- Peso amount -> centavos (money.ts pesosToCentavos): null when the
-- value is absent or not centavo-exact (service turns that into its
-- { ok: false } message); DTO type/range violations raise.
create or replace function public._payload_pesos_centavos(
  payload jsonb, key text, required boolean)
returns int language plpgsql immutable
set search_path = public, pg_temp
as $$
declare v jsonb := payload -> key; n numeric; c numeric;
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
  if n < 0 or n > 1000000 then
    raise exception '% is invalid', key using errcode = '22023';
  end if;
  c := n * 100;
  if c <> trunc(c) then
    return null; -- sub-centavo: rejected, never rounded (money.ts)
  end if;
  return c::int;
end $$;

-- notifications.service stockLevel (LOW_STOCK_AT = 6).
create or replace function public._stock_level(stock int)
returns text language sql immutable
set search_path = public, pg_temp
as $$ select case when stock <= 0 then 'out'
                  when stock <= 6 then 'low' else 'ok' end $$;

-- NotificationsService.checkStockCrossing parity, in-transaction.
create or replace function public._check_stock_crossing(
  p_product_id text, p_name text, p_prev int, p_next int, p_actor text)
returns void language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  prev_level text := case when p_prev is null then 'ok'
                          else public._stock_level(p_prev) end;
  next_level text := public._stock_level(p_next);
begin
  if prev_level = next_level then return; end if;
  if next_level = 'ok' then
    perform public.notify_retract(jsonb_build_object(
      'sourceRef', 'product:' || p_product_id,
      'events', jsonb_build_array('low-stock', 'out-of-stock')));
    return;
  end if;
  perform public.notify_retract(jsonb_build_object(
    'sourceRef', 'product:' || p_product_id,
    'event', case when next_level = 'out'
                  then 'low-stock' else 'out-of-stock' end));
  perform public.notify_emit(jsonb_build_object(
    'kind', 'INVENTORY',
    'title', case when next_level = 'out'
                  then 'Out of stock: ' || p_name
                  else 'Low stock: ' || p_name end,
    'body', case when next_level = 'out'
                 then p_name || ' is out of stock — reorder soon.'
                 else p_next || ' unit'
                      || case when p_next = 1 then '' else 's' end
                      || ' left — running low.' end,
    'href', '/inventory',
    'actorId', p_actor,
    'sourceRef', 'product:' || p_product_id,
    'event', case when next_level = 'out'
                  then 'out-of-stock' else 'low-stock' end,
    'dedupeKey', 'inventory:' || p_product_id || ':' || next_level));
end $$;

-- ---------------------------------------------------------------------------
-- Row -> NestJS JSON shapes
-- ---------------------------------------------------------------------------

create or replace function public._product_batch_json(
  b public."ProductBatch")
returns jsonb language sql stable
set search_path = public, pg_temp
as $$
  select to_jsonb(b) || jsonb_build_object(
    'createdAt', public._iso_z(b."createdAt"),
    'updatedAt', public._iso_z(b."updatedAt"),
    'daysUntilExpiry',
      (b.expiry::date - (now() at time zone 'Asia/Manila')::date),
    'expiryStatus', case
      when (b.expiry::date - (now() at time zone 'Asia/Manila')::date) < 0
        then 'expired'
      when (b.expiry::date - (now() at time zone 'Asia/Manila')::date) <= 30
        then 'expiring'
      else 'ok' end)
$$;

-- InventoryService.mapProduct; batches only when the Nest call included
-- them (addProduct returns the first batch separately).
create or replace function public._product_json(
  p public."Product", with_batches boolean)
returns jsonb language sql stable security definer
set search_path = public, pg_temp
as $$
  select to_jsonb(p) || jsonb_build_object(
    'price', p."priceCentavos" / 100.0,
    'signoff', case when p."signoffById" is not null
                     and p."signoffAt" is not null
               then jsonb_build_object('by', p."signoffById",
                                       'at', public._iso_z(p."signoffAt"))
               else null end,
    'signoffAt', public._iso_z(p."signoffAt"),
    'lowStock', p.stock > 0 and p.stock <= 6,
    'outOfStock', p.stock = 0,
    'createdAt', public._iso_z(p."createdAt"),
    'updatedAt', public._iso_z(p."updatedAt"))
    || case when with_batches then jsonb_build_object('batches',
         coalesce((select jsonb_agg(public._product_batch_json(b)
                                     order by b.expiry asc)
                     from public."ProductBatch" b
                    where b."productId" = p.id), '[]'::jsonb))
       else '{}'::jsonb end
$$;

create or replace function public._supplier_json(s public."Supplier")
returns jsonb language sql stable security definer
set search_path = public, pg_temp
as $$
  select to_jsonb(s) || jsonb_build_object(
    'productIds', coalesce((select jsonb_agg(sp."productId"
                                              order by sp."productId")
                              from public."SupplierProduct" sp
                             where sp."supplierId" = s.id), '[]'::jsonb),
    'createdAt', public._iso_z(s."createdAt"),
    'updatedAt', public._iso_z(s."updatedAt"))
$$;

create or replace function public._po_json(po public."PurchaseOrder")
returns jsonb language sql stable security definer
set search_path = public, pg_temp
as $$
  select to_jsonb(po) || jsonb_build_object(
    'supplier', (select jsonb_build_object('id', s.id, 'name', s.name)
                   from public."Supplier" s where s.id = po."supplierId"),
    'lines', coalesce((select jsonb_agg(to_jsonb(l) || jsonb_build_object(
                                'unitPrice', l."unitPriceCentavos" / 100.0)
                               order by l.id)
                         from public."PurchaseOrderLine" l
                        where l."purchaseOrderId" = po.id), '[]'::jsonb),
    'totalCentavos', coalesce((select sum(l.qty * l."unitPriceCentavos")
                                 from public."PurchaseOrderLine" l
                                where l."purchaseOrderId" = po.id), 0),
    'total', coalesce((select sum(l.qty * l."unitPriceCentavos")
                         from public."PurchaseOrderLine" l
                        where l."purchaseOrderId" = po.id), 0) / 100.0,
    'createdAt', public._iso_z(po."createdAt"),
    'updatedAt', public._iso_z(po."updatedAt"))
$$;

-- OrdersService.payableCentavos.
create or replace function public._order_payable(o public."Order")
returns int language sql stable security definer
set search_path = public, pg_temp
as $$
  select coalesce(o."totalCentavos",
    greatest(0, coalesce((select sum(l.qty * l."unitPriceCentavos")
                            from public."OrderLine" l
                           where l."orderId" = o.id), 0)
                - coalesce(o."discountCentavos", 0)))
$$;

create or replace function public._order_json(o public."Order")
returns jsonb language sql stable security definer
set search_path = public, pg_temp
as $$
  select to_jsonb(o) || jsonb_build_object(
    'lines', coalesce((select jsonb_agg(to_jsonb(l) || jsonb_build_object(
                                'unitPrice', l."unitPriceCentavos" / 100.0)
                               order by l.id)
                         from public."OrderLine" l
                        where l."orderId" = o.id), '[]'::jsonb),
    'subtotalCentavos', coalesce((select sum(l.qty * l."unitPriceCentavos")
                                    from public."OrderLine" l
                                   where l."orderId" = o.id), 0),
    'discountCentavos', coalesce(o."discountCentavos", 0),
    'totalCentavos', public._order_payable(o),
    'total', public._order_payable(o) / 100.0,
    'placedAt', public._iso_z(o."placedAt"),
    'paidAt', public._iso_z(o."paidAt"),
    'createdAt', public._iso_z(o."createdAt"),
    'updatedAt', public._iso_z(o."updatedAt"))
$$;

create or replace function public._refund_json(r public."Refund")
returns jsonb language sql stable
set search_path = public, pg_temp
as $$
  select to_jsonb(r) || jsonb_build_object(
    'amount', r."amountCentavos" / 100.0,
    'at', public._iso_z(r.at),
    'createdAt', public._iso_z(r."createdAt"))
$$;

-- BillingService.mapInvoice (Slice A _invoice_json + derived fields).
create or replace function public._billing_invoice_json(
  i public."Invoice")
returns jsonb language sql stable
set search_path = public, pg_temp
as $$
  select public._invoice_json(i) || jsonb_build_object(
    'amountCentavos', i.amount * 100,
    'effectiveStatus', case when i.status <> 'PAID'
                              and i."dueAt" < public._now_utc()
                            then 'OVERDUE' else i.status::text end,
    'isOverdue', i.status <> 'PAID' and i."dueAt" < public._now_utc())
$$;

-- catalog.ts mapServiceRow.
create or replace function public._service_json(s public."Service")
returns jsonb language sql immutable
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', s.id, 'name', s.name,
    'durationMinutes', s."durationMinutes",
    'priceCentavos', s."priceCentavos",
    'price', s."priceCentavos" / 100.0,
    'role', s.role,
    'serviceKind', case when s.role = 'GROOMER'
                        then 'GROOMING' else 'CLINICAL' end,
    'active', s.active, 'sortOrder', s."sortOrder")
$$;

-- settings.service mapSettings (defaults when the singleton is absent).
create or replace function public._settings_json(s public."ClinicSettings")
returns jsonb language sql immutable
set search_path = public, pg_temp
as $$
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
$$;

create or replace function public._ensure_settings()
returns public."ClinicSettings"
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare row_out public."ClinicSettings";
begin
  insert into public."ClinicSettings"
    (id, "clinicName", "clinicPhone", "clinicAddress", "clinicHours",
     "slotMinutes", "reminderLeadHours", "notifBookingRequests",
     "notifTriageAlerts", "notifPickupReady", appearance,
     "createdAt", "updatedAt")
  values
    ('current', 'CarePaws Veterinary Clinic', '+63 2 8712 4409',
     'Unit 12, Greenhills Shopping Centre, Shaw Blvd',
     'Mon–Sat, 9:00 AM – 6:00 PM', 30, 24, true, true, true, 'system',
     public._now_utc(), public._now_utc())
  on conflict (id) do nothing;
  select s.* into row_out from public."ClinicSettings" s
   where s.id = 'current' for update;
  return row_out;
end $$;

-- admin.service mapLeave / mapBranch.
create or replace function public._leave_json(l public."LeaveRequest")
returns jsonb language sql stable
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', l.id, 'memberId', l."memberId", 'memberName', l."memberName",
    'kind', case when l.kind = 'LEAVE' then 'leave' else 'shiftSwap' end,
    'startDate', l."startDate", 'endDate', l."endDate",
    'reason', l.reason, 'status', lower(l.status::text),
    'decidedBy', l."decidedBy",
    'decidedAt', public._iso_z(l."decidedAt"))
$$;

create or replace function public._branch_json(b public."Branch")
returns jsonb language sql immutable
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', b.id, 'name', b.name, 'address', b.address,
    'phone', b.phone, 'hours', b.hours)
$$;

-- toPublicUser + staff view fields (admin/staff services). Never
-- passwordHash / inviteTokenHash.
create or replace function public._team_member_json(u public."User")
returns jsonb language sql stable
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', u.id, 'email', u.email, 'name', u.name, 'role', u.role,
    'clinicalRole', u."clinicalRole", 'status', u.status,
    'initials', u.initials, 'photoUrl', u."photoUrl",
    'focus', u.focus, 'years', u.years, 'bio', u.bio,
    'contact', u.contact,
    'invitedAt', public._iso_z(u."invitedAt"),
    'deactivatedAt', public._iso_z(u."deactivatedAt"))
$$;

-- Profile-only team member (no legacy row yet): same shape, id is the
-- profile uuid text.
create or replace function public._profile_member_json(p public.profiles)
returns jsonb language sql stable
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', coalesce(p.legacy_user_id, p.id::text),
    'email', p.email, 'name', p.name, 'role', p.access_role,
    'clinicalRole', case p.clinical_role
                      when 'vet' then 'VET'
                      when 'groomer' then 'GROOMER'
                      when 'staff' then 'VET_ASSISTANT' end,
    'status', p.status, 'initials', null, 'photoUrl', null,
    'focus', null, 'years', null, 'bio', null, 'contact', p.email,
    'invitedAt', null, 'deactivatedAt', null)
$$;

revoke all on function public._payload_pesos_centavos(jsonb, text, boolean) from public, anon, authenticated;
revoke all on function public._stock_level(int) from public, anon, authenticated;
revoke all on function public._check_stock_crossing(text, text, int, int, text) from public, anon, authenticated;
revoke all on function public._product_batch_json(public."ProductBatch") from public, anon, authenticated;
revoke all on function public._product_json(public."Product", boolean) from public, anon, authenticated;
revoke all on function public._supplier_json(public."Supplier") from public, anon, authenticated;
revoke all on function public._po_json(public."PurchaseOrder") from public, anon, authenticated;
revoke all on function public._order_payable(public."Order") from public, anon, authenticated;
revoke all on function public._order_json(public."Order") from public, anon, authenticated;
revoke all on function public._refund_json(public."Refund") from public, anon, authenticated;
revoke all on function public._billing_invoice_json(public."Invoice") from public, anon, authenticated;
revoke all on function public._service_json(public."Service") from public, anon, authenticated;
revoke all on function public._settings_json(public."ClinicSettings") from public, anon, authenticated;
revoke all on function public._ensure_settings() from public, anon, authenticated;
revoke all on function public._leave_json(public."LeaveRequest") from public, anon, authenticated;
revoke all on function public._branch_json(public."Branch") from public, anon, authenticated;
revoke all on function public._team_member_json(public."User") from public, anon, authenticated;
revoke all on function public._profile_member_json(public.profiles) from public, anon, authenticated;

-- ===========================================================================
-- Orders (ordersAdvance all-role; cancel/refund ordersCancelRefund)
-- ===========================================================================

create or replace function public._order_must_find(p_id text)
returns public."Order" language plpgsql security definer
set search_path = public, pg_temp
as $$
declare o public."Order";
begin
  select x.* into o from public."Order" x where x.id = p_id for update;
  if o.id is null then
    raise exception 'Unknown order %', p_id using errcode = 'P0002';
  end if;
  return o;
end $$;

-- Promo claim for orders (services/promo.ts claimPromo, no serviceId /
-- petId: service-scoped and once-per-pet codes reject with the same
-- messages; discount is exact centavos, no whole-peso floor).
-- Returns claim jsonb or null when no code supplied.
create or replace function public._promo_claim_order(
  p_code text, p_total_centavos int)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_code text := upper(btrim(coalesce(p_code, '')));
  promo public."PromoCode";
  discount int;
  claimed int;
begin
  if v_code = '' then return null; end if;
  select pc.* into promo from public."PromoCode" pc where pc.code = v_code;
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
  if promo."serviceId" is not null then
    raise exception '% only applies to %.', v_code,
      coalesce((select s.name || ' bookings' from public."Service" s
                 where s.id = promo."serviceId"),
               'a specific service booking')
      using errcode = '22023';
  end if;
  if promo."oncePerPet" then
    raise exception '% is one use per pet — apply it on a booking for that pet.',
      v_code using errcode = '22023';
  end if;
  discount := case promo."discountType"
    when 'PERCENT' then (p_total_centavos * promo."discountValue") / 100
    else least(promo."discountValue", p_total_centavos) end;
  discount := greatest(0, least(discount, p_total_centavos));
  if discount <= 0 then
    raise exception 'That promo code doesn''t discount this total.'
      using errcode = '22023';
  end if;
  -- Atomic claim (Slice A semantics): conditional decrement serializes
  -- concurrent redemptions on the row; used-up rejects the whole order.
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
  return jsonb_build_object(
    'promoCodeId', promo.id, 'code', v_code,
    'discountCentavos', discount,
    'totalBeforeCentavos', p_total_centavos,
    'totalAfterCentavos', p_total_centavos - discount,
    'oncePerPet', promo."oncePerPet");
end $$;

-- releasePromo for orders (undo-of-create delete only; cancel keeps the
-- use consumed — the discount was honored).
create or replace function public._promo_release_order(p_order_id text)
returns boolean language plpgsql security definer
set search_path = public, pg_temp
as $$
declare redemption public."PromoRedemption";
begin
  select r.* into redemption from public."PromoRedemption" r
   where r."orderId" = p_order_id for update;
  if redemption.id is null then return false; end if;
  delete from public."PromoRedemption" where id = redemption.id;
  update public."PromoCode"
     set "remainingUses" = "remainingUses" + 1,
         "updatedAt" = public._now_utc()
   where id = redemption."promoCodeId" and "remainingUses" is not null;
  return true;
end $$;

-- Stock deduct at pickup: floored at 0, unknown products skipped and
-- reported (OrdersService.deduct). Product rows locked in id order.
create or replace function public._order_deduct(
  p_order_id text, p_actor text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  line record;
  product public."Product";
  next_stock int;
  deducted jsonb := '[]'::jsonb;
  skipped jsonb := '[]'::jsonb;
begin
  for line in
    select l."productId", l.qty from public."OrderLine" l
     where l."orderId" = p_order_id order by l."productId"
  loop
    select p.* into product from public."Product" p
     where p.id = line."productId" for update;
    if product.id is null then
      skipped := skipped || to_jsonb(line."productId");
      continue;
    end if;
    next_stock := greatest(0, product.stock - line.qty);
    update public."Product"
       set stock = next_stock, "updatedAt" = public._now_utc()
     where id = product.id;
    perform public._check_stock_crossing(
      product.id, product.name, product.stock, next_stock, p_actor);
    deducted := deducted || jsonb_build_object(
      'productId', product.id, 'name', product.name, 'qty', line.qty);
  end loop;
  return jsonb_build_object('deducted', deducted, 'skipped', skipped);
end $$;

-- Restock full line quantities (frontend asymmetry preserved: a clamped
-- deduction still restocks in full).
create or replace function public._order_restock(
  p_order_id text, p_actor text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  line record;
  product public."Product";
  next_stock int;
  restocked jsonb := '[]'::jsonb;
begin
  for line in
    select l."productId", l.qty from public."OrderLine" l
     where l."orderId" = p_order_id order by l."productId"
  loop
    select p.* into product from public."Product" p
     where p.id = line."productId" for update;
    if product.id is null then continue; end if;
    next_stock := product.stock + line.qty;
    update public."Product"
       set stock = next_stock, "updatedAt" = public._now_utc()
     where id = product.id;
    perform public._check_stock_crossing(
      product.id, product.name, product.stock, next_stock, p_actor);
    restocked := restocked || jsonb_build_object(
      'productId', product.id, 'name', product.name, 'qty', line.qty);
  end loop;
  return restocked;
end $$;

-- Preparing / ready rows; ready gated by the clinic pickupReady toggle.
create or replace function public._notify_order_status(
  me public.profiles, o public."Order", p_status text)
returns void language plpgsql security definer
set search_path = public, pg_temp
as $$
declare ready boolean := p_status = 'READY_FOR_PICKUP';
begin
  perform public.notify_emit(jsonb_build_object(
    'kind', 'ORDER',
    'title', case when ready
                  then 'Order ' || o."pickupCode" || ' ready for pickup'
                  else 'Order ' || o."pickupCode" || ' being prepared' end,
    'body', case when ready
                 then 'Order ' || o.id || ' is ready — pickup code '
                      || o."pickupCode" || '.'
                 else 'Order ' || o.id || ' is being prepared by '
                      || me.name || '.' end,
    'href', '/orders',
    'actorId', me.legacy_user_id,
    'sourceRef', 'order:' || o.id,
    'event', case when ready then 'order-ready' else 'order-preparing' end,
    'dedupeKey', 'order:' || o.id || ':'
                 || case when ready then 'ready' else 'preparing' end)
    || case when ready then jsonb_build_object('gate', 'pickupReady')
            else '{}'::jsonb end);
end $$;

-- Shared pickup completion (advance into PICKED_UP / verify code).
create or replace function public._complete_pickup(
  me public.profiles, o public."Order", p_action text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  result jsonb;
  updated public."Order";
begin
  result := public._order_deduct(o.id, me.legacy_user_id);
  update public."Order"
     set status = 'PICKED_UP', "previousStatus" = o.status,
         "updatedAt" = public._now_utc()
   where id = o.id returning * into updated;
  perform public.audit_write(p_action, o.id,
    'Order ' || o.id || ' picked up; stock deducted by ' || me.name || '.');
  perform public.notify_retract(jsonb_build_object(
    'sourceRef', 'order:' || o.id,
    'events', jsonb_build_array('order-preparing', 'order-ready')));
  perform public.notify_emit(jsonb_build_object(
    'kind', 'ORDER',
    'title', 'Order ' || o."pickupCode" || ' picked up',
    'body', 'Order ' || o.id || ' was picked up; stock deducted by '
            || me.name || '.',
    'href', '/orders', 'actorId', me.legacy_user_id,
    'sourceRef', 'order:' || o.id, 'event', 'order-picked-up',
    'dedupeKey', 'order:' || o.id || ':picked-up'));
  return jsonb_build_object(
    'order', public._order_json(updated),
    'deducted', result -> 'deducted',
    'skipped', result -> 'skipped');
end $$;

revoke all on function public._order_must_find(text) from public, anon, authenticated;
revoke all on function public._promo_claim_order(text, int) from public, anon, authenticated;
revoke all on function public._promo_release_order(text) from public, anon, authenticated;
revoke all on function public._order_deduct(text, text) from public, anon, authenticated;
revoke all on function public._order_restock(text, text) from public, anon, authenticated;
revoke all on function public._notify_order_status(public.profiles, public."Order", text) from public, anon, authenticated;
revoke all on function public._complete_pickup(public.profiles, public."Order", text) from public, anon, authenticated;

-- create_order(payload): server prices from product rows (client price/
-- total keys rejected by whitelist), duplicate lines merged, stock
-- checked NOT deducted, restricted needs sign-off, promo claim in-tx,
-- PENDING_PAYMENT + PC-XXXX pickup code unique among open orders.
create or replace function public.create_order(payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  client public."Client";
  raw_line jsonb;
  merged jsonb := '{}'::jsonb;
  product_id text;
  qty int;
  product public."Product";
  lines jsonb := '[]'::jsonb;
  subtotal int := 0;
  pickup_code text;
  attempt int;
  claim jsonb;
  created public."Order";
  line jsonb;
begin
  perform public._require_cap('ordersAdvance');
  me := public._actor();
  perform public._reject_unknown_keys(payload,
    array['clientId', 'promoCode', 'lines']);
  perform public._payload_text(payload, 'clientId', 1, 64, false);
  perform public._payload_text(payload, 'promoCode', 0, 32, false);
  if jsonb_typeof(payload -> 'lines') is distinct from 'array'
     or jsonb_array_length(payload -> 'lines') < 1
     or jsonb_array_length(payload -> 'lines') > 50 then
    raise exception 'lines is invalid' using errcode = '22023';
  end if;
  if payload ->> 'clientId' is not null then
    select c.* into client from public."Client" c
     where c.id = payload ->> 'clientId';
    if client.id is null then
      raise exception 'Unknown client %.', payload ->> 'clientId'
        using errcode = 'P0002';
    end if;
  end if;
  for raw_line in select value from jsonb_array_elements(payload -> 'lines')
  loop
    perform public._reject_unknown_keys(raw_line,
      array['productId', 'qty']);
    product_id := public._payload_text(raw_line, 'productId', 1, 64, true);
    qty := public._payload_int(raw_line, 'qty', 1, 1000, true);
    merged := jsonb_set(merged, array[product_id],
      to_jsonb(coalesce((merged ->> product_id)::int, 0) + qty));
  end loop;
  -- Lock products in id order: stock check serializes vs pickup deduct.
  for product_id in select key from jsonb_object_keys(merged) as key
                    order by key
  loop
    qty := (merged ->> product_id)::int;
    select p.* into product from public."Product" p
     where p.id = product_id for update;
    if product.id is null then
      raise exception 'Unknown product %.', product_id
        using errcode = 'P0002';
    end if;
    if product.restricted and product."signoffById" is null then
      raise exception '% is restricted and needs a vet sign-off in Inventory before it can be sold.',
        product.name using errcode = '22023';
    end if;
    if qty > product.stock then
      raise exception 'Only % × % in stock.', product.stock, product.name
        using errcode = '22023';
    end if;
    lines := lines || jsonb_build_object(
      'productId', product_id, 'qty', qty,
      'unitPriceCentavos', product."priceCentavos");
    subtotal := subtotal + qty * product."priceCentavos";
  end loop;
  -- Pickup code minting serializes so open-order uniqueness holds.
  perform pg_advisory_xact_lock(hashtext('carepaws:pickup-code'));
  pickup_code := null;
  for attempt in 1..20 loop
    pickup_code := 'PC-' || lpad(
      (floor(random() * 10000))::int::text, 4, '0');
    exit when not exists (
      select 1 from public."Order" o
       where o."pickupCode" = pickup_code
         and o.status not in ('PICKED_UP', 'CANCELLED'));
    pickup_code := null;
  end loop;
  if pickup_code is null then
    raise exception 'Could not assign a pickup code — try again.'
      using errcode = '22023';
  end if;
  claim := public._promo_claim_order(payload ->> 'promoCode', subtotal);
  insert into public."Order"
    (id, "placedAt", status, "pickupCode", method, "clientId",
     "clientName", "promoCode", "discountCentavos", "totalCentavos",
     "createdAt", "updatedAt")
  values
    (public._new_id(), public._now_utc(), 'PENDING_PAYMENT', pickup_code,
     'Cash', client.id, client.name,
     claim ->> 'code',
     coalesce((claim ->> 'discountCentavos')::int, 0),
     coalesce((claim ->> 'totalAfterCentavos')::int, subtotal),
     public._now_utc(), public._now_utc())
  returning * into created;
  for line in select value from jsonb_array_elements(lines)
  loop
    insert into public."OrderLine"
      (id, "orderId", "productId", qty, "unitPriceCentavos")
    values
      (public._new_id(), created.id, line ->> 'productId',
       (line ->> 'qty')::int, (line ->> 'unitPriceCentavos')::int);
  end loop;
  if claim is not null then
    insert into public."PromoRedemption"
      (id, "promoCodeId", code, "appointmentId", "orderId", "clientId",
       "petId", "oncePerPet", "discountCentavos",
       "totalBeforeCentavos", "totalAfterCentavos", "createdAt")
    values
      (public._new_id(), claim ->> 'promoCodeId', claim ->> 'code',
       null, created.id, client.id, null,
       (claim ->> 'oncePerPet')::boolean,
       (claim ->> 'discountCentavos')::int,
       (claim ->> 'totalBeforeCentavos')::int,
       (claim ->> 'totalAfterCentavos')::int, public._now_utc());
  end if;
  perform public.audit_write('Created order', created.id,
    'Order ' || created.id || ' (' || pickup_code || ') created by '
    || me.name
    || case when client.id is not null
            then ' for ' || client.name else '' end
    || '; awaiting payment.'
    || case when claim is not null then
         ' Promo ' || (claim ->> 'code') || ' redeemed: '
         || (claim ->> 'discountCentavos') || ' centavos off, payable '
         || (claim ->> 'totalAfterCentavos') || ' centavos.'
       else '' end);
  perform public.notify_emit(jsonb_build_object(
    'kind', 'ORDER',
    'title', 'Order ' || pickup_code || ' awaiting payment',
    'body', 'Order ' || created.id || ' was created by ' || me.name
            || case when client.id is not null
                    then ' for ' || client.name else '' end
            || ' and is awaiting payment.',
    'href', '/orders', 'actorId', me.legacy_user_id,
    'sourceRef', 'order:' || created.id,
    'event', 'order-awaiting-payment',
    'dedupeKey', 'order:' || created.id || ':awaiting-payment'));
  return jsonb_build_object('order', public._order_json(created));
end $$;

-- record_order_payment: PENDING_PAYMENT -> PAID, method allowlist.
-- Shop orders never move Client.lifetimeSpend (billing invoices do).
create or replace function public.record_order_payment(
  p_id text, payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  o public."Order";
  v_method text;
  updated public."Order";
begin
  perform public._require_cap('ordersAdvance');
  me := public._actor();
  perform public._reject_unknown_keys(payload, array['method']);
  perform public._payload_text(payload, 'method', 1, 16, true);
  v_method := case payload ->> 'method'
    when 'cash' then 'Cash' when 'CASH' then 'Cash' when 'Cash' then 'Cash'
    when 'card' then 'Card' when 'CARD' then 'Card' when 'Card' then 'Card'
    when 'gcash' then 'GCash' when 'GCASH' then 'GCash'
    when 'GCash' then 'GCash' end;
  if v_method is null then
    raise exception 'Pick a payment method.' using errcode = '22023';
  end if;
  o := public._order_must_find(p_id);
  if o.status <> 'PENDING_PAYMENT' then
    raise exception 'Order % cannot take payment from %', p_id, o.status
      using errcode = '22023';
  end if;
  update public."Order"
     set status = 'PAID', method = v_method, "paidAt" = public._now_utc(),
         "updatedAt" = public._now_utc()
   where id = p_id returning * into updated;
  perform public.audit_write('Recorded order payment', p_id,
    'Order ' || p_id || ' paid via ' || v_method || ' ('
    || (public._order_payable(o) / 100.0) || ' pesos) by '
    || me.name || '.');
  perform public.notify_retract(jsonb_build_object(
    'dedupeKey', 'order:' || p_id || ':awaiting-payment'));
  perform public.notify_emit(jsonb_build_object(
    'kind', 'ORDER',
    'title', 'Order ' || o."pickupCode" || ' paid',
    'body', 'Order ' || p_id || ' was paid via ' || v_method
            || '; recorded by ' || me.name || '.',
    'href', '/orders', 'actorId', me.legacy_user_id,
    'sourceRef', 'order:' || p_id, 'event', 'order-paid',
    'dedupeKey', 'order:' || p_id || ':paid'));
  return jsonb_build_object('order', public._order_json(updated));
end $$;

create or replace function public.unrecord_order_payment(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles; o public."Order"; updated public."Order";
begin
  perform public._require_cap('ordersAdvance');
  me := public._actor();
  o := public._order_must_find(p_id);
  if o.status <> 'PAID' or o."paidAt" is null then
    raise exception 'Order % has no recorded payment to undo.', p_id
      using errcode = '22023';
  end if;
  update public."Order"
     set status = 'PENDING_PAYMENT', "paidAt" = null,
         "updatedAt" = public._now_utc()
   where id = p_id returning * into updated;
  perform public.audit_write('Undid order payment', p_id,
    'Order ' || p_id || ' returned to awaiting payment by '
    || me.name || '.');
  perform public.notify_retract(jsonb_build_object(
    'dedupeKey', 'order:' || p_id || ':paid'));
  perform public.notify_emit(jsonb_build_object(
    'kind', 'ORDER',
    'title', 'Order ' || o."pickupCode" || ' awaiting payment',
    'body', 'Order ' || p_id || ' payment was undone by ' || me.name
            || '; awaiting payment again.',
    'href', '/orders', 'actorId', me.legacy_user_id,
    'sourceRef', 'order:' || p_id,
    'event', 'order-awaiting-payment',
    'dedupeKey', 'order:' || p_id || ':awaiting-payment'));
  return jsonb_build_object('order', public._order_json(updated));
end $$;

-- delete_order: undo-of-create, unpaid only; promo use released.
create or replace function public.delete_order(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles; o public."Order"; released boolean;
begin
  perform public._require_cap('ordersAdvance');
  me := public._actor();
  o := public._order_must_find(p_id);
  if o.status <> 'PENDING_PAYMENT' then
    raise exception 'Order % cannot be deleted from %; cancel it instead.',
      p_id, o.status using errcode = '22023';
  end if;
  released := public._promo_release_order(p_id);
  delete from public."Order" where id = p_id;
  perform public.audit_write('Deleted order', p_id,
    'Unpaid order ' || p_id || ' deleted by ' || me.name
    || ' (undo of create).'
    || case when released and o."promoCode" is not null
            then ' Promo ' || o."promoCode" || ' use released.'
            else '' end);
  perform public.notify_retract(jsonb_build_object(
    'dedupeKey', 'order:' || p_id || ':awaiting-payment'));
  return jsonb_build_object('ok', true, 'id', p_id);
end $$;

-- advance_order: PAID -> PREPARING -> READY_FOR_PICKUP -> PICKED_UP.
-- Unpaid/cancelled/picked-up refuse (outside the flow).
create or replace function public.advance_order(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  o public."Order";
  flow text[] := array['PAID', 'PREPARING', 'READY_FOR_PICKUP', 'PICKED_UP'];
  idx int;
  nxt text;
  updated public."Order";
begin
  perform public._require_cap('ordersAdvance');
  me := public._actor();
  o := public._order_must_find(p_id);
  idx := array_position(flow, o.status::text);
  if idx is null or idx >= array_length(flow, 1) then
    raise exception 'Order % cannot advance from %', p_id, o.status
      using errcode = '22023';
  end if;
  nxt := flow[idx + 1];
  if nxt = 'PICKED_UP' then
    return public._complete_pickup(me, o, 'Advanced order');
  end if;
  update public."Order"
     set status = nxt::public."OrderStatus",
         "updatedAt" = public._now_utc()
   where id = p_id returning * into updated;
  perform public.audit_write('Advanced order', p_id,
    'Order ' || p_id || ' advanced to ' || nxt || ' by '
    || me.name || '.');
  if nxt = 'READY_FOR_PICKUP' then
    perform public.notify_retract(jsonb_build_object(
      'dedupeKey', 'order:' || p_id || ':preparing'));
  end if;
  perform public._notify_order_status(me, o, nxt);
  return jsonb_build_object(
    'order', public._order_json(updated),
    'deducted', '[]'::jsonb, 'skipped', '[]'::jsonb);
end $$;

create or replace function public.step_back_order(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  o public."Order";
  flow text[] := array['PAID', 'PREPARING', 'READY_FOR_PICKUP', 'PICKED_UP'];
  idx int;
  updated public."Order";
begin
  perform public._require_cap('ordersAdvance');
  me := public._actor();
  o := public._order_must_find(p_id);
  idx := array_position(flow, o.status::text);
  if idx is null or idx <= 1 then
    raise exception 'Order % cannot step back from %', p_id, o.status
      using errcode = '22023';
  end if;
  if o.status = 'PICKED_UP' then
    raise exception 'Use undoPickupOrder for a picked-up order so stock is restored.'
      using errcode = '22023';
  end if;
  update public."Order"
     set status = flow[idx - 1]::public."OrderStatus",
         "updatedAt" = public._now_utc()
   where id = p_id returning * into updated;
  perform public.audit_write('Stepped back order', p_id,
    'Order ' || p_id || ' stepped back to ' || flow[idx - 1]
    || ' by ' || me.name || '.');
  perform public.notify_retract(jsonb_build_object(
    'dedupeKey', 'order:' || p_id || ':'
      || case when o.status = 'READY_FOR_PICKUP'
              then 'ready' else 'preparing' end));
  if flow[idx - 1] = 'PREPARING' then
    perform public._notify_order_status(me, o, 'PREPARING');
  end if;
  return jsonb_build_object('order', public._order_json(updated));
end $$;

create or replace function public.verify_pickup_code(
  p_id text, payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles; o public."Order"; code text;
begin
  perform public._require_cap('ordersAdvance');
  me := public._actor();
  perform public._reject_unknown_keys(payload, array['code']);
  code := public._payload_text(payload, 'code', 1, 32, true);
  o := public._order_must_find(p_id);
  if o.status in ('PICKED_UP', 'CANCELLED') then
    raise exception 'Order % is already %', p_id, o.status
      using errcode = '22023';
  end if;
  if o.status = 'PENDING_PAYMENT' then
    raise exception 'Record payment before pickup.' using errcode = '22023';
  end if;
  if upper(btrim(code)) <> upper(o."pickupCode") then
    raise exception 'That code does not match this order.'
      using errcode = '22023';
  end if;
  return public._complete_pickup(me, o, 'Verified order pickup');
end $$;

create or replace function public.undo_pickup_order(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  o public."Order";
  deducted jsonb;
  restored text;
  updated public."Order";
begin
  perform public._require_cap('ordersAdvance');
  me := public._actor();
  o := public._order_must_find(p_id);
  if o.status <> 'PICKED_UP' then
    raise exception 'Order % is not picked up.', p_id
      using errcode = '22023';
  end if;
  deducted := public._order_restock(p_id, me.legacy_user_id);
  restored := coalesce(o."previousStatus"::text, 'READY_FOR_PICKUP');
  update public."Order"
     set status = restored::public."OrderStatus",
         "previousStatus" = null, "updatedAt" = public._now_utc()
   where id = p_id returning * into updated;
  perform public.audit_write('Undid order pickup', p_id,
    'Order ' || p_id || ' pickup undone by ' || me.name
    || '; stock restored.');
  perform public.notify_retract(jsonb_build_object(
    'dedupeKey', 'order:' || p_id || ':picked-up'));
  if restored in ('READY_FOR_PICKUP', 'PREPARING') then
    perform public._notify_order_status(me, o, restored);
  end if;
  return jsonb_build_object(
    'order', public._order_json(updated), 'deducted', deducted);
end $$;

-- cancel_order (Admin/Super only): refund payable total when paid,
-- restock when picked up, promo use stays consumed.
create or replace function public.cancel_order(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  o public."Order";
  was_picked_up boolean;
  was_paid boolean;
  restocked boolean := false;
  refund public."Refund";
  updated public."Order";
begin
  perform public._require_cap('ordersCancelRefund');
  me := public._actor();
  o := public._order_must_find(p_id);
  if o.status = 'CANCELLED' then
    raise exception 'Order % cannot be cancelled from %', p_id, o.status
      using errcode = '22023';
  end if;
  was_picked_up := o.status = 'PICKED_UP';
  was_paid := o.status <> 'PENDING_PAYMENT';
  if was_picked_up then
    restocked := jsonb_array_length(
      public._order_restock(p_id, me.legacy_user_id)) > 0;
  end if;
  if was_paid then
    insert into public."Refund"
      (id, "orderId", "amountCentavos", reason, at, by, "createdAt")
    values
      (public._new_id(), p_id, public._order_payable(o),
       'Order ' || p_id || ' cancelled and refunded',
       public._now_utc(), me.name, public._now_utc())
    returning * into refund;
  end if;
  update public."Order"
     set status = 'CANCELLED',
         "cancelPreviousStatus" = o.status,
         "cancelRestocked" = restocked,
         "cancelRefundId" = refund.id,
         "updatedAt" = public._now_utc()
   where id = p_id returning * into updated;
  perform public.audit_write('Cancelled order', p_id,
    case when was_paid then
      'Order ' || p_id || ' cancelled and refunded by ' || me.name
      || case when restocked then '; items restocked' else '' end || '.'
    else
      'Unpaid order ' || p_id || ' cancelled by ' || me.name
      || '; no refund posted.' end);
  perform public.notify_retract(jsonb_build_object(
    'sourceRef', 'order:' || p_id,
    'events', jsonb_build_array('order-preparing', 'order-ready',
                                'order-picked-up', 'order-restored')));
  perform public.notify_emit(jsonb_build_object(
    'kind', 'ORDER',
    'title', 'Order ' || o."pickupCode" || ' cancelled',
    'body', case when was_paid then
              'Order ' || p_id || ' was cancelled and refunded by '
              || me.name || '.'
            else
              'Unpaid order ' || p_id || ' was cancelled by '
              || me.name || '.' end,
    'href', '/orders', 'actorId', me.legacy_user_id,
    'sourceRef', 'order:' || p_id, 'event', 'order-cancelled',
    'dedupeKey', 'order:' || p_id || ':cancelled'));
  return jsonb_build_object(
    'refund', case when refund.id is not null
                   then public._refund_json(refund) else null end,
    'order', public._order_json(updated));
end $$;

-- undo_cancel_order (Admin/Super only): stale state returns
-- { ok: false }, never throws (seed-refund parity).
create or replace function public.undo_cancel_order(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  o public."Order";
  prev_status text;
  updated public."Order";
begin
  perform public._require_cap('ordersCancelRefund');
  me := public._actor();
  select x.* into o from public."Order" x where x.id = p_id for update;
  if o.id is null then
    return jsonb_build_object(
      'ok', false, 'error', 'That order could not be found.');
  end if;
  if o.status <> 'CANCELLED' then
    return jsonb_build_object('ok', false, 'error',
      'This refund cannot be undone — the order is not cancelled.');
  end if;
  prev_status := coalesce(o."cancelPreviousStatus"::text, 'PAID');
  if o."cancelRestocked" then
    perform public._order_deduct(p_id, me.legacy_user_id);
  end if;
  if o."cancelRefundId" is not null then
    delete from public."Refund" where id = o."cancelRefundId";
  end if;
  update public."Order"
     set status = prev_status::public."OrderStatus",
         "cancelPreviousStatus" = null, "cancelRestocked" = false,
         "cancelRefundId" = null, "updatedAt" = public._now_utc()
   where id = p_id returning * into updated;
  perform public.audit_write('Undid order cancel', p_id,
    'Order ' || p_id || ' restored to ' || prev_status || ' by '
    || me.name || '; refund removed.');
  perform public.notify_retract(jsonb_build_object(
    'dedupeKey', 'order:' || p_id || ':cancelled'));
  perform public.notify_emit(jsonb_build_object(
    'kind', 'ORDER',
    'title', 'Order ' || o."pickupCode" || ' restored',
    'body', 'Order ' || p_id || ' is back to '
            || replace(lower(prev_status), '_', ' ')
            || ' after ' || me.name || ' undid the cancellation.',
    'href', '/orders', 'actorId', me.legacy_user_id,
    'sourceRef', 'order:' || p_id, 'event', 'order-restored',
    'dedupeKey', 'order:' || p_id || ':restored'));
  return jsonb_build_object(
    'ok', true, 'status', prev_status,
    'order', public._order_json(updated),
    'refundId', o."cancelRefundId");
end $$;

-- ===========================================================================
-- Inventory: products (inventoryManage), sign-off (inventorySignoff),
-- purchase orders (inventoryManage), suppliers (settingsClinic)
-- ===========================================================================

-- lib/data.ts resolveProductCategory.
create or replace function public._resolve_product_category(
  p_need text, p_category text)
returns text language sql immutable
set search_path = public, pg_temp
as $$
  select coalesce(nullif(btrim(coalesce(p_category, '')), ''),
    case btrim(p_need)
      when 'Food' then 'food'
      when 'Medicine' then 'vaccines'
      when 'Grooming' then 'shampoo & grooming'
      when 'Toys' then 'toys'
      when 'Accessories' then 'toys'
      else 'food' end)
$$;
revoke all on function public._resolve_product_category(text, text)
  from public, anon, authenticated;

create or replace function public.add_product(payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  price_centavos int;
  stock int;
  expiry text;
  created public."Product";
  batch public."ProductBatch";
begin
  perform public._require_cap('inventoryManage');
  me := public._actor();
  perform public._reject_unknown_keys(payload,
    array['name', 'need', 'category', 'price', 'stock', 'expiry']);
  perform public._payload_text(payload, 'name', 0, 200, true);
  perform public._payload_text(payload, 'need', 0, 100, true);
  perform public._payload_text(payload, 'category', 0, 100, false);
  perform public._payload_text(payload, 'expiry', 0, 10, false);
  if btrim(payload ->> 'name') = '' then
    return jsonb_build_object('ok', false, 'error', 'Enter a product name.');
  end if;
  if btrim(payload ->> 'need') = '' then
    return jsonb_build_object('ok', false, 'error', 'Pick a category.');
  end if;
  price_centavos := public._payload_pesos_centavos(payload, 'price', true);
  if price_centavos is null then
    return jsonb_build_object('ok', false, 'error', 'Enter a valid price.');
  end if;
  stock := public._payload_int(payload, 'stock', 0, 1000000, true);
  expiry := nullif(payload ->> 'expiry', '');
  if expiry is not null and expiry !~ '^\d{4}-\d{2}-\d{2}$' then
    return jsonb_build_object(
      'ok', false, 'error', 'Enter a valid expiry date.');
  end if;
  insert into public."Product"
    (id, name, "priceCentavos", stock, restricted, need, category,
     "createdAt", "updatedAt")
  values
    (public._new_id(), btrim(payload ->> 'name'), price_centavos, stock,
     false, btrim(payload ->> 'need'),
     public._resolve_product_category(
       payload ->> 'need', payload ->> 'category'),
     public._now_utc(), public._now_utc())
  returning * into created;
  if expiry is not null then
    insert into public."ProductBatch"
      (id, "productId", "batchCode", expiry, qty, "createdAt", "updatedAt")
    values
      (public._new_id(), created.id,
       'B-' || replace(expiry, '-', '') || '-' || right(created.id, 6),
       expiry, stock, public._now_utc(), public._now_utc())
    returning * into batch;
  end if;
  perform public.audit_write('Added product', created.name,
    'Product added by ' || me.name || ' with stock ' || stock || '.');
  perform public._check_stock_crossing(
    created.id, created.name, null, stock, me.legacy_user_id);
  return jsonb_build_object('ok', true,
    'product', public._product_json(created, false))
    || case when batch.id is not null then jsonb_build_object(
         'batch', public._product_batch_json(batch))
       else '{}'::jsonb end;
end $$;

create or replace function public.update_product(
  p_id text, payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  existing public."Product";
  price_centavos int;
  updated public."Product";
begin
  perform public._require_cap('inventoryManage');
  me := public._actor();
  perform public._reject_unknown_keys(payload,
    array['name', 'price', 'stock', 'need', 'category']);
  perform public._payload_text(payload, 'name', 0, 200, false);
  perform public._payload_text(payload, 'need', 0, 100, false);
  perform public._payload_text(payload, 'category', 0, 100, false);
  select p.* into existing from public."Product" p
   where p.id = p_id for update;
  if existing.id is null then
    return jsonb_build_object(
      'ok', false, 'error', 'Unknown product ' || p_id || '.');
  end if;
  if payload ? 'name' and btrim(coalesce(payload ->> 'name', '')) = '' then
    return jsonb_build_object('ok', false, 'error', 'Enter a product name.');
  end if;
  if payload ? 'price' then
    price_centavos := public._payload_pesos_centavos(payload, 'price', true);
    if price_centavos is null then
      return jsonb_build_object(
        'ok', false, 'error', 'Enter a valid price.');
    end if;
  end if;
  if payload ? 'stock' then
    perform public._payload_int(payload, 'stock', 0, 1000000, true);
  end if;
  update public."Product" set
    name = case when payload ? 'name'
                then btrim(payload ->> 'name') else name end,
    "priceCentavos" = coalesce(price_centavos, "priceCentavos"),
    stock = case when payload ? 'stock'
                 then (payload ->> 'stock')::int else stock end,
    need = case when payload ? 'need'
                then payload ->> 'need' else need end,
    category = case when payload ? 'category'
                    then payload ->> 'category' else category end,
    "updatedAt" = public._now_utc()
  where id = p_id returning * into updated;
  perform public.audit_write('Updated product', updated.name,
    'Product updated by ' || me.name || '.');
  if payload ? 'stock' then
    perform public._check_stock_crossing(
      p_id, updated.name, existing.stock, updated.stock,
      me.legacy_user_id);
  end if;
  return jsonb_build_object(
    'ok', true, 'product', public._product_json(updated, true));
end $$;

-- adjust_stock: floored at 0 (never negative); appliedDelta is what
-- undo must reverse.
create or replace function public.adjust_stock(
  p_id text, payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  existing public."Product";
  delta int;
  next_stock int;
  updated public."Product";
begin
  perform public._require_cap('inventoryManage');
  me := public._actor();
  perform public._reject_unknown_keys(payload, array['delta']);
  select p.* into existing from public."Product" p
   where p.id = p_id for update;
  if existing.id is null then
    return jsonb_build_object(
      'ok', false, 'error', 'Unknown product ' || p_id || '.');
  end if;
  if jsonb_typeof(payload -> 'delta') is distinct from 'number'
     or (payload ->> 'delta')::numeric
        <> trunc((payload ->> 'delta')::numeric)
     or abs((payload ->> 'delta')::numeric) > 1000000 then
    return jsonb_build_object('ok', false,
      'error', 'Stock changes must be whole numbers.');
  end if;
  delta := (payload ->> 'delta')::int;
  next_stock := greatest(0, existing.stock + delta);
  update public."Product"
     set stock = next_stock, "updatedAt" = public._now_utc()
   where id = p_id returning * into updated;
  perform public.audit_write('Adjusted stock', updated.name,
    'Stock ' || existing.stock || ' -> ' || next_stock || ' by '
    || me.name || '.');
  perform public._check_stock_crossing(
    p_id, updated.name, existing.stock, next_stock, me.legacy_user_id);
  return jsonb_build_object('ok', true,
    'product', public._product_json(updated, true),
    'appliedDelta', next_stock - existing.stock);
end $$;

-- delete_product: undo of add; referenced products refused (NestJS
-- hard-deletes the unreferenced row + batches — parity, not soft).
create or replace function public.delete_product(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles; existing public."Product";
begin
  perform public._require_cap('inventoryManage');
  me := public._actor();
  select p.* into existing from public."Product" p
   where p.id = p_id for update;
  if existing.id is null then
    return jsonb_build_object(
      'ok', false, 'error', 'Unknown product ' || p_id || '.');
  end if;
  if exists (select 1 from public."OrderLine" l
              where l."productId" = p_id)
     or exists (select 1 from public."PurchaseOrderLine" l
                 where l."productId" = p_id) then
    return jsonb_build_object('ok', false, 'error',
      existing.name || ' is on existing orders and cannot be deleted.');
  end if;
  delete from public."ProductBatch" where "productId" = p_id;
  delete from public."SupplierProduct" where "productId" = p_id;
  delete from public."Product" where id = p_id;
  perform public.notify_retract(jsonb_build_object(
    'sourceRef', 'product:' || p_id,
    'events', jsonb_build_array('low-stock', 'out-of-stock')));
  perform public.audit_write('Deleted product', existing.name,
    'Product and its batches deleted by ' || me.name || '.');
  return jsonb_build_object('ok', true);
end $$;

-- sign_off_product: Admin/Doctor caller, signer must be a vet.
create or replace function public.sign_off_product(
  p_id text, payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  signer public."User";
  product public."Product";
  updated public."Product";
begin
  perform public._require_cap('inventorySignoff');
  me := public._actor();
  perform public._reject_unknown_keys(payload, array['staffId']);
  perform public._payload_text(payload, 'staffId', 1, 64, true);
  select u.* into signer from public."User" u
   where u.id = payload ->> 'staffId';
  if signer.id is null or signer."clinicalRole" is distinct from 'VET' then
    raise exception 'Sign-off must come from a vet.' using errcode = '22023';
  end if;
  select p.* into product from public."Product" p
   where p.id = p_id for update;
  if product.id is null then
    raise exception 'Unknown product %', p_id using errcode = 'P0002';
  end if;
  if not product.restricted then
    raise exception '% is not restricted', product.name
      using errcode = '22023';
  end if;
  update public."Product"
     set "signoffById" = signer.id, "signoffAt" = public._now_utc(),
         "updatedAt" = public._now_utc()
   where id = p_id returning * into updated;
  perform public.audit_write('Signed off product', updated.name,
    'Restricted product released by vet ' || signer.name || '.');
  return public._product_json(updated, true);
end $$;

create or replace function public.undo_sign_off_product(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles; product public."Product";
  updated public."Product";
begin
  perform public._require_cap('inventorySignoff');
  me := public._actor();
  select p.* into product from public."Product" p
   where p.id = p_id for update;
  if product.id is null then
    return jsonb_build_object(
      'ok', false, 'error', 'Unknown product ' || p_id || '.');
  end if;
  if product."signoffById" is null then
    return jsonb_build_object('ok', false, 'error',
      product.name || ' is not signed off.');
  end if;
  update public."Product"
     set "signoffById" = null, "signoffAt" = null,
         "updatedAt" = public._now_utc()
   where id = p_id returning * into updated;
  perform public.audit_write('Undid product sign-off', updated.name,
    'Sign-off removed by ' || me.name
    || '; product is restricted again.');
  return jsonb_build_object(
    'ok', true, 'product', public._product_json(updated, true));
end $$;

-- ---------------------------------------------------------------------------
-- Purchase orders
-- ---------------------------------------------------------------------------

-- Shared PO line validation (create + restore): returns lines jsonb
-- with centavo prices, or { ok:false, error }.
create or replace function public._po_lines_validated(
  p_lines jsonb, p_restore boolean)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  raw_line jsonb;
  lines jsonb := '[]'::jsonb;
  unit_centavos int;
begin
  if jsonb_typeof(p_lines) is distinct from 'array'
     or jsonb_array_length(p_lines) > 100 then
    raise exception 'lines is invalid' using errcode = '22023';
  end if;
  for raw_line in select value from jsonb_array_elements(p_lines)
  loop
    perform public._reject_unknown_keys(raw_line,
      case when p_restore
           then array['productId', 'qty', 'unitPrice', 'unitPriceCentavos']
           else array['productId', 'qty', 'unitPrice'] end);
    perform public._payload_text(raw_line, 'productId', 1, 64, true);
    if not exists (select 1 from public."Product" p
                    where p.id = raw_line ->> 'productId') then
      return jsonb_build_object('ok', false,
        'error', 'One of the lines has an unknown product.');
    end if;
    if jsonb_typeof(raw_line -> 'qty') is distinct from 'number'
       or (raw_line ->> 'qty')::numeric
          <> trunc((raw_line ->> 'qty')::numeric)
       or (raw_line ->> 'qty')::numeric < 1
       or (raw_line ->> 'qty')::numeric > 100000 then
      return jsonb_build_object('ok', false,
        'error', 'Line quantities must be at least 1.');
    end if;
    if p_restore and raw_line ? 'unitPriceCentavos'
       and raw_line -> 'unitPriceCentavos' <> 'null'::jsonb then
      unit_centavos := public._payload_int(
        raw_line, 'unitPriceCentavos', 0, 100000000, true);
    elsif raw_line ? 'unitPrice'
       and raw_line -> 'unitPrice' <> 'null'::jsonb then
      unit_centavos := public._payload_pesos_centavos(
        raw_line, 'unitPrice', true);
    else
      unit_centavos := null;
    end if;
    if unit_centavos is null then
      return jsonb_build_object(
        'ok', false, 'error', 'Enter a valid unit price.');
    end if;
    lines := lines || jsonb_build_object(
      'productId', raw_line ->> 'productId',
      'qty', (raw_line ->> 'qty')::int,
      'unitPriceCentavos', unit_centavos);
  end loop;
  return jsonb_build_object('ok', true, 'lines', lines);
end $$;
revoke all on function public._po_lines_validated(jsonb, boolean)
  from public, anon, authenticated;

create or replace function public._po_insert_lines(
  p_po_id text, p_lines jsonb)
returns void language plpgsql security definer
set search_path = public, pg_temp
as $$
declare line jsonb;
begin
  for line in select value from jsonb_array_elements(p_lines)
  loop
    insert into public."PurchaseOrderLine"
      (id, "purchaseOrderId", "productId", qty, "unitPriceCentavos")
    values
      (public._new_id(), p_po_id, line ->> 'productId',
       (line ->> 'qty')::int, (line ->> 'unitPriceCentavos')::int);
  end loop;
end $$;
revoke all on function public._po_insert_lines(text, jsonb)
  from public, anon, authenticated;

-- Supplier gate shared by PO create/restore.
create or replace function public._po_supplier_error(p_supplier_id text)
returns text language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare supplier public."Supplier";
begin
  select s.* into supplier from public."Supplier" s
   where s.id = p_supplier_id;
  if supplier.id is null then return 'Choose a supplier.'; end if;
  if supplier.active = false then
    return supplier.name
      || ' is deactivated — reactivate the supplier before ordering.';
  end if;
  return null;
end $$;
revoke all on function public._po_supplier_error(text)
  from public, anon, authenticated;

create or replace function public.create_purchase_order(payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  err text;
  validated jsonb;
  created public."PurchaseOrder";
  supplier_name text;
begin
  perform public._require_cap('inventoryManage');
  me := public._actor();
  perform public._reject_unknown_keys(payload,
    array['supplierId', 'lines']);
  perform public._payload_text(payload, 'supplierId', 1, 64, true);
  err := public._po_supplier_error(payload ->> 'supplierId');
  if err is not null then
    return jsonb_build_object('ok', false, 'error', err);
  end if;
  validated := public._po_lines_validated(payload -> 'lines', false);
  if not (validated ->> 'ok')::boolean then return validated; end if;
  if jsonb_array_length(validated -> 'lines') = 0 then
    return jsonb_build_object(
      'ok', false, 'error', 'Add at least one line item.');
  end if;
  insert into public."PurchaseOrder"
    (id, "supplierId", status, "createdAt", "updatedAt")
  values
    (public._new_id(), payload ->> 'supplierId', 'DRAFT',
     public._now_utc(), public._now_utc())
  returning * into created;
  perform public._po_insert_lines(created.id, validated -> 'lines');
  select s.name into supplier_name from public."Supplier" s
   where s.id = created."supplierId";
  perform public.audit_write('Created purchase order', created.id,
    'Draft PO to ' || supplier_name || ' created by ' || me.name || '.');
  return jsonb_build_object('ok', true, 'po', public._po_json(created));
end $$;

create or replace function public._po_must_find(p_id text)
returns public."PurchaseOrder" language plpgsql security definer
set search_path = public, pg_temp
as $$
declare po public."PurchaseOrder";
begin
  select x.* into po from public."PurchaseOrder" x
   where x.id = p_id for update;
  return po;
end $$;
revoke all on function public._po_must_find(text)
  from public, anon, authenticated;

create or replace function public._po_set_status(
  me public.profiles, p_id text, p_status text, p_action text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare updated public."PurchaseOrder";
begin
  update public."PurchaseOrder"
     set status = p_status::public."PurchaseOrderStatus",
         "updatedAt" = public._now_utc()
   where id = p_id returning * into updated;
  perform public.audit_write(p_action, p_id,
    'PO ' || p_id || ' '
    || case when p_status = 'SENT' then 'sent to supplier'
            else 'returned to draft' end
    || ' by ' || me.name || '.');
  return public._po_json(updated);
end $$;
revoke all on function public._po_set_status(
  public.profiles, text, text, text) from public, anon, authenticated;

create or replace function public.send_purchase_order(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles; po public."PurchaseOrder";
begin
  perform public._require_cap('inventoryManage');
  me := public._actor();
  po := public._po_must_find(p_id);
  if po.id is null then
    return jsonb_build_object('ok', false,
      'error', 'Unknown purchase order ' || p_id || '.');
  end if;
  if po.status <> 'DRAFT' then
    return jsonb_build_object(
      'ok', false, 'error', 'Only draft orders can be sent.');
  end if;
  return jsonb_build_object('ok', true, 'po',
    public._po_set_status(me, p_id, 'SENT', 'Sent purchase order'));
end $$;

create or replace function public.unsend_purchase_order(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles; po public."PurchaseOrder";
begin
  perform public._require_cap('inventoryManage');
  me := public._actor();
  po := public._po_must_find(p_id);
  if po.id is null then
    return jsonb_build_object('ok', false,
      'error', 'Unknown purchase order ' || p_id || '.');
  end if;
  if po.status <> 'SENT' then
    return jsonb_build_object(
      'ok', false, 'error', 'That order is no longer sent.');
  end if;
  return jsonb_build_object('ok', true, 'po',
    public._po_set_status(me, p_id, 'DRAFT', 'Unsent purchase order'));
end $$;

-- Shared receive (+1) / unreceive (-1): all products validated before
-- any stock moves; duplicate lines apply sequentially on locked rows.
create or replace function public._po_apply_receipt(
  me public.profiles, po public."PurchaseOrder", p_direction int)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  line record;
  product public."Product";
  prev_stock int;
  next_stock int;
  touched jsonb := '[]'::jsonb;
  updated public."PurchaseOrder";
begin
  for line in
    select l."productId" from public."PurchaseOrderLine" l
     where l."purchaseOrderId" = po.id
  loop
    if not exists (select 1 from public."Product" p
                    where p.id = line."productId") then
      return jsonb_build_object('ok', false, 'error',
        'Unknown product ' || line."productId" || ' on this order.');
    end if;
  end loop;
  for line in
    select l."productId", l.qty from public."PurchaseOrderLine" l
     where l."purchaseOrderId" = po.id order by l."productId", l.id
  loop
    select p.* into product from public."Product" p
     where p.id = line."productId" for update;
    prev_stock := product.stock;
    next_stock := case when p_direction = 1
                       then product.stock + line.qty
                       else greatest(0, product.stock - line.qty) end;
    update public."Product"
       set stock = next_stock, "updatedAt" = public._now_utc()
     where id = product.id returning * into product;
    perform public._check_stock_crossing(
      product.id, product.name, prev_stock, next_stock,
      me.legacy_user_id);
    touched := touched || public._product_json(product, false);
  end loop;
  update public."PurchaseOrder"
     set status = case when p_direction = 1 then 'RECEIVED'::public."PurchaseOrderStatus"
                       else 'SENT'::public."PurchaseOrderStatus" end,
         "updatedAt" = public._now_utc()
   where id = po.id returning * into updated;
  perform public.audit_write(
    case when p_direction = 1 then 'Received purchase order'
         else 'Undid purchase order receipt' end,
    po.id,
    case when p_direction = 1 then
      'PO ' || po.id || ' received — stock updated by ' || me.name || '.'
    else
      'PO ' || po.id || ' receipt undone by ' || me.name
      || '; stock subtracted.' end);
  return jsonb_build_object('ok', true,
    'po', public._po_json(updated), 'products', touched);
end $$;
revoke all on function public._po_apply_receipt(
  public.profiles, public."PurchaseOrder", int)
  from public, anon, authenticated;

create or replace function public.mark_purchase_order_received(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles; po public."PurchaseOrder";
begin
  perform public._require_cap('inventoryManage');
  me := public._actor();
  po := public._po_must_find(p_id);
  if po.id is null then
    return jsonb_build_object('ok', false,
      'error', 'Unknown purchase order ' || p_id || '.');
  end if;
  if po.status <> 'SENT' then
    return jsonb_build_object('ok', false,
      'error', 'Only sent orders can be marked received.');
  end if;
  return public._po_apply_receipt(me, po, 1);
end $$;

create or replace function public.unmark_purchase_order_received(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles; po public."PurchaseOrder";
begin
  perform public._require_cap('inventoryManage');
  me := public._actor();
  po := public._po_must_find(p_id);
  if po.id is null then
    return jsonb_build_object('ok', false,
      'error', 'Unknown purchase order ' || p_id || '.');
  end if;
  if po.status <> 'RECEIVED' then
    return jsonb_build_object(
      'ok', false, 'error', 'That order is not marked received.');
  end if;
  return public._po_apply_receipt(me, po, -1);
end $$;

create or replace function public.delete_purchase_order(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles; po public."PurchaseOrder"; snapshot jsonb;
begin
  perform public._require_cap('inventoryManage');
  me := public._actor();
  po := public._po_must_find(p_id);
  if po.id is null then
    return jsonb_build_object('ok', false,
      'error', 'Unknown purchase order ' || p_id || '.');
  end if;
  if po.status = 'SENT' then
    return jsonb_build_object('ok', false, 'error',
      'That order was already sent — unsend it before deleting.');
  end if;
  if po.status = 'RECEIVED' then
    return jsonb_build_object('ok', false, 'error',
      'That order was already received — undo the receipt before deleting.');
  end if;
  snapshot := public._po_json(po);
  delete from public."PurchaseOrderLine" where "purchaseOrderId" = p_id;
  delete from public."PurchaseOrder" where id = p_id;
  perform public.audit_write('Deleted purchase order', p_id,
    'Draft PO deleted by ' || me.name || '.');
  return jsonb_build_object('ok', true, 'po', snapshot);
end $$;

create or replace function public.restore_purchase_order(payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  err text;
  validated jsonb;
  created public."PurchaseOrder";
begin
  perform public._require_cap('inventoryManage');
  me := public._actor();
  perform public._reject_unknown_keys(payload,
    array['id', 'supplierId', 'lines', 'status']);
  perform public._payload_text(payload, 'id', 1, 64, true);
  perform public._payload_text(payload, 'supplierId', 1, 64, true);
  perform public._payload_enum(payload, 'status',
    array['DRAFT', 'SENT', 'RECEIVED'], false);
  if exists (select 1 from public."PurchaseOrder" po
              where po.id = payload ->> 'id') then
    return jsonb_build_object(
      'ok', false, 'error', 'That purchase order is already there.');
  end if;
  if payload ->> 'status' is not null
     and payload ->> 'status' <> 'DRAFT' then
    return jsonb_build_object('ok', false,
      'error', 'Only draft purchase orders can be restored.');
  end if;
  err := public._po_supplier_error(payload ->> 'supplierId');
  if err is not null then
    return jsonb_build_object('ok', false, 'error', err);
  end if;
  validated := public._po_lines_validated(payload -> 'lines', true);
  if not (validated ->> 'ok')::boolean then return validated; end if;
  insert into public."PurchaseOrder"
    (id, "supplierId", status, "createdAt", "updatedAt")
  values
    (payload ->> 'id', payload ->> 'supplierId', 'DRAFT',
     public._now_utc(), public._now_utc())
  returning * into created;
  perform public._po_insert_lines(created.id, validated -> 'lines');
  perform public.audit_write('Restored purchase order', created.id,
    'Draft PO restored by ' || me.name || '.');
  return jsonb_build_object('ok', true, 'po', public._po_json(created));
end $$;

-- ---------------------------------------------------------------------------
-- Suppliers (settingsClinic — locked admin-only; reads stay bootstrap)
-- ---------------------------------------------------------------------------

create or replace function public._supplier_fields(
  p_name text, p_contact text, p_phone text, p_email text)
returns jsonb language plpgsql immutable
set search_path = public, pg_temp
as $$
begin
  if length(btrim(coalesce(p_name, ''))) < 2 then
    raise exception 'Enter the supplier name.' using errcode = '22023';
  end if;
  if btrim(coalesce(p_contact, '')) = '' then
    raise exception 'Enter the contact person.' using errcode = '22023';
  end if;
  if length(public._digits(p_phone)) < 7 then
    raise exception 'Enter a valid phone number.' using errcode = '22023';
  end if;
  if btrim(coalesce(p_email, '')) !~ '^\S+@\S+\.\S+$' then
    raise exception 'Enter a valid email address.' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'name', btrim(p_name), 'contact', btrim(p_contact),
    'phone', btrim(p_phone), 'email', btrim(p_email));
end $$;
revoke all on function public._supplier_fields(text, text, text, text)
  from public, anon, authenticated;

-- Validate + dedupe productIds; null when the key is absent.
create or replace function public._supplier_product_ids(payload jsonb)
returns text[] language plpgsql security definer
set search_path = public, pg_temp
as $$
declare ids text[]; pid text;
begin
  if not (payload ? 'productIds')
     or payload -> 'productIds' = 'null'::jsonb then
    return null;
  end if;
  if jsonb_typeof(payload -> 'productIds') <> 'array'
     or jsonb_array_length(payload -> 'productIds') > 100 then
    raise exception 'productIds is invalid' using errcode = '22023';
  end if;
  select coalesce(array_agg(distinct value), array[]::text[])
    into ids
    from jsonb_array_elements_text(payload -> 'productIds');
  foreach pid in array ids loop
    if not exists (select 1 from public."Product" p where p.id = pid) then
      raise exception 'Unknown product %.', pid using errcode = '22023';
    end if;
  end loop;
  return ids;
end $$;
revoke all on function public._supplier_product_ids(jsonb)
  from public, anon, authenticated;

create or replace function public.create_supplier(payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  fields jsonb;
  product_ids text[];
  created public."Supplier";
  pid text;
begin
  perform public._require_cap('settingsClinic');
  me := public._actor();
  perform public._reject_unknown_keys(payload,
    array['name', 'contact', 'phone', 'email', 'productIds']);
  perform public._payload_text(payload, 'name', 0, 120, true);
  perform public._payload_text(payload, 'contact', 0, 120, true);
  perform public._payload_text(payload, 'phone', 0, 32, true);
  perform public._payload_text(payload, 'email', 0, 160, true);
  fields := public._supplier_fields(payload ->> 'name',
    payload ->> 'contact', payload ->> 'phone', payload ->> 'email');
  product_ids := coalesce(public._supplier_product_ids(payload),
                          array[]::text[]);
  insert into public."Supplier"
    (id, name, contact, phone, email, active, "createdAt", "updatedAt")
  values
    (public._new_id(), fields ->> 'name', fields ->> 'contact',
     fields ->> 'phone', fields ->> 'email', true,
     public._now_utc(), public._now_utc())
  returning * into created;
  foreach pid in array product_ids loop
    insert into public."SupplierProduct" ("supplierId", "productId")
    values (created.id, pid);
  end loop;
  perform public.audit_write('Created supplier',
    (fields ->> 'name') || ' · ' || created.id,
    'Supplier ' || (fields ->> 'name') || ' created by ' || me.name
    || ' (' || coalesce(array_length(product_ids, 1), 0) || ' product link(s)).');
  return public._supplier_json(created);
end $$;

create or replace function public.update_supplier(
  p_id text, payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  existing public."Supplier";
  fields jsonb;
  product_ids text[];
  updated public."Supplier";
  pid text;
begin
  perform public._require_cap('settingsClinic');
  me := public._actor();
  perform public._reject_unknown_keys(payload,
    array['name', 'contact', 'phone', 'email', 'productIds', 'active']);
  perform public._payload_text(payload, 'name', 0, 120, false);
  perform public._payload_text(payload, 'contact', 0, 120, false);
  perform public._payload_text(payload, 'phone', 0, 32, false);
  perform public._payload_text(payload, 'email', 0, 160, false);
  perform public._payload_bool(payload, 'active', false);
  select s.* into existing from public."Supplier" s
   where s.id = p_id for update;
  if existing.id is null then
    raise exception 'Unknown supplier %', p_id using errcode = 'P0002';
  end if;
  fields := public._supplier_fields(
    coalesce(payload ->> 'name', existing.name),
    coalesce(payload ->> 'contact', existing.contact),
    coalesce(payload ->> 'phone', existing.phone),
    coalesce(payload ->> 'email', existing.email));
  product_ids := public._supplier_product_ids(payload);
  update public."Supplier" set
    name = fields ->> 'name', contact = fields ->> 'contact',
    phone = fields ->> 'phone', email = fields ->> 'email',
    active = case when payload ? 'active'
                  then (payload ->> 'active')::boolean else active end,
    "updatedAt" = public._now_utc()
  where id = p_id returning * into updated;
  if product_ids is not null then
    delete from public."SupplierProduct" where "supplierId" = p_id;
    foreach pid in array product_ids loop
      insert into public."SupplierProduct" ("supplierId", "productId")
      values (p_id, pid);
    end loop;
  end if;
  perform public.audit_write(
    case when (payload ->> 'active')::boolean = false and existing.active
         then 'Deactivated supplier' else 'Updated supplier' end,
    (fields ->> 'name') || ' · ' || p_id,
    'Supplier ' || (fields ->> 'name') || ' (' || p_id
    || ') updated by ' || me.name || '.');
  return public._supplier_json(updated);
end $$;

-- Soft-deactivate; undo = update_supplier { active: true }.
create or replace function public.deactivate_supplier(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles; existing public."Supplier";
  updated public."Supplier";
begin
  perform public._require_cap('settingsClinic');
  me := public._actor();
  select s.* into existing from public."Supplier" s
   where s.id = p_id for update;
  if existing.id is null then
    raise exception 'Unknown supplier %', p_id using errcode = 'P0002';
  end if;
  updated := existing;
  if existing.active then
    update public."Supplier"
       set active = false, "updatedAt" = public._now_utc()
     where id = p_id returning * into updated;
    perform public.audit_write('Deactivated supplier',
      existing.name || ' · ' || p_id,
      'Supplier ' || existing.name || ' (' || p_id
      || ') deactivated by ' || me.name
      || '; purchase-order history is kept.');
  end if;
  return public._supplier_json(updated);
end $$;

-- ===========================================================================
-- Services catalog (settingsClinic; centavo whole-peso, 5–480 min,
-- sv-<8 hex> ids, soft-deactivate)
-- ===========================================================================

create or replace function public._service_role_of(input text)
returns text language sql immutable
set search_path = public, pg_temp
as $$
  select case input
    when 'VET' then 'VET' when 'vet' then 'VET'
    when 'VET_ASSISTANT' then 'VET_ASSISTANT'
    when 'vetAssistant' then 'VET_ASSISTANT'
    when 'GROOMER' then 'GROOMER' when 'groomer' then 'GROOMER' end
$$;
revoke all on function public._service_role_of(text)
  from public, anon, authenticated;

create or replace function public._service_validated(payload jsonb)
returns void language plpgsql immutable
set search_path = public, pg_temp
as $$
begin
  perform public._reject_unknown_keys(payload, array[
    'name', 'durationMinutes', 'priceCentavos', 'role',
    'sortOrder', 'active']);
  perform public._payload_text(payload, 'name', 0, 120, false);
  perform public._payload_int(payload, 'durationMinutes', 5, 480, false);
  perform public._payload_int(payload, 'priceCentavos', 0, 10000000, false);
  perform public._payload_text(payload, 'role', 1, 32, false);
  perform public._payload_int(payload, 'sortOrder', 0, 9999, false);
  perform public._payload_bool(payload, 'active', false);
end $$;
revoke all on function public._service_validated(jsonb)
  from public, anon, authenticated;

create or replace function public._service_assert_name_free(
  p_name text, p_except_id text)
returns void language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare clash public."Service";
begin
  select s.* into clash from public."Service" s
   where lower(s.name) = lower(p_name) limit 1;
  if clash.id is not null and clash.id is distinct from p_except_id then
    raise exception 'A service named “%” already exists (%).',
      clash.name, clash.id using errcode = '23505';
  end if;
end $$;
revoke all on function public._service_assert_name_free(text, text)
  from public, anon, authenticated;

create or replace function public.create_service(payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  v_name text;
  v_role text;
  v_sort int;
  v_id text;
  attempt int;
  created public."Service";
begin
  perform public._require_cap('settingsClinic');
  me := public._actor();
  perform public._service_validated(payload);
  v_name := btrim(coalesce(payload ->> 'name', ''));
  if length(v_name) < 2 then
    raise exception 'Enter the service name.' using errcode = '22023';
  end if;
  if not (payload ? 'priceCentavos')
     or (payload ->> 'priceCentavos')::int % 100 <> 0 then
    raise exception 'Service prices must be whole pesos — booking and invoice totals are whole-peso amounts.'
      using errcode = '22023';
  end if;
  if not (payload ? 'durationMinutes') then
    raise exception 'Duration must be between 5 and 480 minutes.'
      using errcode = '22023';
  end if;
  perform public._service_assert_name_free(v_name, null);
  v_role := public._service_role_of(payload ->> 'role');
  if v_role is null then
    raise exception 'Pick who performs this service.'
      using errcode = '22023';
  end if;
  v_sort := coalesce((payload ->> 'sortOrder')::int,
    (select coalesce(max(s."sortOrder"), 0) + 1
       from public."Service" s));
  v_id := null;
  for attempt in 1..10 loop
    v_id := 'sv-' || substr(
      replace(gen_random_uuid()::text, '-', ''), 1, 8);
    exit when not exists (
      select 1 from public."Service" s where s.id = v_id);
    v_id := null;
  end loop;
  if v_id is null then
    raise exception 'Could not mint a service id — try again.'
      using errcode = '23505';
  end if;
  insert into public."Service"
    (id, name, "durationMinutes", "priceCentavos", role, active,
     "sortOrder", "createdAt", "updatedAt")
  values
    (v_id, v_name, (payload ->> 'durationMinutes')::int,
     (payload ->> 'priceCentavos')::int,
     v_role::public."ClinicalRole",
     coalesce((payload ->> 'active')::boolean, true), v_sort,
     public._now_utc(), public._now_utc())
  returning * into created;
  perform public.audit_write('Created service',
    v_name || ' · ' || created.id,
    'Service ' || v_name || ' (' || created.id || ') created by '
    || me.name || ': ' || created."durationMinutes" || ' min, '
    || created."priceCentavos" || ' centavos, ' || v_role || '.');
  return public._service_json(created);
end $$;

create or replace function public.update_service(
  p_id text, payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  existing public."Service";
  v_name text;
  v_role text;
  changed text[] := array[]::text[];
  updated public."Service";
begin
  perform public._require_cap('settingsClinic');
  me := public._actor();
  perform public._service_validated(payload);
  select s.* into existing from public."Service" s
   where s.id = p_id for update;
  if existing.id is null then
    raise exception 'Unknown service %.', p_id using errcode = 'P0002';
  end if;
  if payload ? 'name' then
    v_name := btrim(coalesce(payload ->> 'name', ''));
    if length(v_name) < 2 then
      raise exception 'Enter the service name.' using errcode = '22023';
    end if;
    if lower(v_name) <> lower(existing.name) then
      perform public._service_assert_name_free(v_name, p_id);
    end if;
    changed := array_append(changed, 'name');
  end if;
  if payload ? 'durationMinutes' then
    changed := array_append(changed, 'durationMinutes');
  end if;
  if payload ? 'priceCentavos' then
    if (payload ->> 'priceCentavos')::int % 100 <> 0 then
      raise exception 'Service prices must be whole pesos — booking and invoice totals are whole-peso amounts.'
        using errcode = '22023';
    end if;
    changed := array_append(changed, 'priceCentavos');
  end if;
  if payload ? 'role' then
    v_role := public._service_role_of(payload ->> 'role');
    if v_role is null then
      raise exception 'Pick who performs this service.'
        using errcode = '22023';
    end if;
    changed := array_append(changed, 'role');
  end if;
  if payload ? 'sortOrder' then changed := array_append(changed, 'sortOrder'); end if;
  if payload ? 'active' then changed := array_append(changed, 'active'); end if;
  if array_length(changed, 1) is null then
    raise exception 'Nothing to update.' using errcode = '22023';
  end if;
  update public."Service" set
    name = coalesce(v_name, name),
    "durationMinutes" = case when payload ? 'durationMinutes'
      then (payload ->> 'durationMinutes')::int
      else "durationMinutes" end,
    "priceCentavos" = case when payload ? 'priceCentavos'
      then (payload ->> 'priceCentavos')::int else "priceCentavos" end,
    role = coalesce(v_role::public."ClinicalRole", role),
    "sortOrder" = case when payload ? 'sortOrder'
      then (payload ->> 'sortOrder')::int else "sortOrder" end,
    active = case when payload ? 'active'
      then (payload ->> 'active')::boolean else active end,
    "updatedAt" = public._now_utc()
  where id = p_id returning * into updated;
  perform public.audit_write(
    case when updated.active = false and existing.active
         then 'Deactivated service' else 'Updated service' end,
    updated.name || ' · ' || p_id,
    'Service ' || updated.name || ' (' || p_id || ') updated by '
    || me.name || ': ' || array_to_string(changed, ', ') || '.');
  return public._service_json(updated);
end $$;

create or replace function public.deactivate_service(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles; existing public."Service";
  updated public."Service";
begin
  perform public._require_cap('settingsClinic');
  me := public._actor();
  select s.* into existing from public."Service" s
   where s.id = p_id for update;
  if existing.id is null then
    raise exception 'Unknown service %.', p_id using errcode = 'P0002';
  end if;
  updated := existing;
  if existing.active then
    update public."Service"
       set active = false, "updatedAt" = public._now_utc()
     where id = p_id returning * into updated;
    perform public.audit_write('Deactivated service',
      existing.name || ' · ' || p_id,
      'Service ' || existing.name || ' (' || p_id
      || ') deactivated by ' || me.name
      || '; existing bookings keep their snapshots.');
  end if;
  return public._service_json(updated);
end $$;

-- ===========================================================================
-- Billing (billing cap: Admin/Doctor/Super; staff denied)
-- ===========================================================================

create or replace function public._billing_summary()
returns jsonb language sql stable security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'outstanding', coalesce((select sum(i.amount) from public."Invoice" i
                              where i.status <> 'PAID'), 0),
    'outstandingCentavos', coalesce(
      (select sum(i.amount) from public."Invoice" i
        where i.status <> 'PAID'), 0) * 100,
    'collected', coalesce((select sum(i.amount) from public."Invoice" i
                            where i.status = 'PAID'), 0),
    'collectedCentavos', coalesce(
      (select sum(i.amount) from public."Invoice" i
        where i.status = 'PAID'), 0) * 100,
    'paymentSplit', jsonb_build_object(
      'cash', coalesce((select sum(i.amount) from public."Invoice" i
                         where i.status = 'PAID' and i.method = 'CASH'), 0),
      'card', coalesce((select sum(i.amount) from public."Invoice" i
                         where i.status = 'PAID' and i.method = 'CARD'), 0),
      'gcash', coalesce((select sum(i.amount) from public."Invoice" i
                          where i.status = 'PAID' and i.method = 'GCASH'), 0)),
    'paymentSplitCentavos', jsonb_build_object(
      'cash', coalesce((select sum(i.amount) from public."Invoice" i
                         where i.status = 'PAID' and i.method = 'CASH'), 0) * 100,
      'card', coalesce((select sum(i.amount) from public."Invoice" i
                         where i.status = 'PAID' and i.method = 'CARD'), 0) * 100,
      'gcash', coalesce((select sum(i.amount) from public."Invoice" i
                          where i.status = 'PAID' and i.method = 'GCASH'), 0) * 100),
    'refundsTotal', coalesce(
      (select sum(r."amountCentavos") from public."Refund" r), 0) / 100.0,
    'refundsTotalCentavos', coalesce(
      (select sum(r."amountCentavos") from public."Refund" r), 0),
    'invoiceCount', (select count(*) from public."Invoice"),
    'openInvoiceCount', (select count(*) from public."Invoice" i
                          where i.status <> 'PAID'),
    'dayClose', (select to_jsonb(d) || jsonb_build_object(
                          'at', public._iso_z(d.at),
                          'createdAt', public._iso_z(d."createdAt"))
                   from public."DayClose" d where d.id = 'current'))
$$;
revoke all on function public._billing_summary()
  from public, anon, authenticated;

-- mark_invoice_paid: lifetimeSpend exactly-once (status guard + row
-- lock + spendCountedAt stamp in the same transaction).
create or replace function public.mark_invoice_paid(
  p_id text, payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  invoice public."Invoice";
  v_method text;
  owner_id text;
  updated public."Invoice";
begin
  perform public._require_cap('billing');
  me := public._actor();
  perform public._reject_unknown_keys(
    coalesce(payload, '{}'::jsonb), array['method']);
  perform public._payload_text(payload, 'method', 1, 16, false);
  v_method := case coalesce(payload ->> 'method', 'cash')
    when 'cash' then 'CASH' when 'CASH' then 'CASH'
    when 'card' then 'CARD' when 'CARD' then 'CARD'
    when 'gcash' then 'GCASH' when 'GCASH' then 'GCASH' end;
  if v_method is null then
    return jsonb_build_object(
      'ok', false, 'error', 'Pick a payment method.');
  end if;
  select i.* into invoice from public."Invoice" i
   where i.id = p_id for update;
  if invoice.id is null then
    raise exception 'Unknown invoice %', p_id using errcode = 'P0002';
  end if;
  if invoice.status = 'PAID' then
    return jsonb_build_object(
      'ok', false, 'error', 'That invoice is already paid.');
  end if;
  owner_id := invoice."ownerId";
  if owner_id is null then
    select p."ownerId" into owner_id
      from public."WaitingEntry" w
      join public."Appointment" a on a.id = w."appointmentId"
      join public."Pet" p on p.id = a."petId"
     where w."invoiceId" = p_id;
  end if;
  update public."Invoice" set
    status = 'PAID', "paidAt" = public._now_utc(),
    method = v_method::public."PaymentMethod",
    "ownerId" = owner_id,
    "spendCountedAt" = case when owner_id is not null
                            then public._now_utc() else null end,
    "updatedAt" = public._now_utc()
  where id = p_id returning * into updated;
  if owner_id is not null then
    update public."Client"
       set "lifetimeSpend" = "lifetimeSpend" + invoice.amount,
           "updatedAt" = public._now_utc()
     where id = owner_id;
  end if;
  perform public.audit_write('Marked invoice paid', p_id,
    'Invoice ' || p_id || ' marked paid (' || lower(v_method)
    || ') by ' || me.name || '.');
  return jsonb_build_object(
    'ok', true, 'invoice', public._billing_invoice_json(updated));
end $$;

create or replace function public.unmark_invoice_paid(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  invoice public."Invoice";
  counted_owner text;
  updated public."Invoice";
begin
  perform public._require_cap('billing');
  me := public._actor();
  select i.* into invoice from public."Invoice" i
   where i.id = p_id for update;
  if invoice.id is null then
    raise exception 'Unknown invoice %', p_id using errcode = 'P0002';
  end if;
  if invoice.status <> 'PAID' then
    raise exception 'That invoice is not paid.' using errcode = '22023';
  end if;
  counted_owner := case when invoice."spendCountedAt" is not null
                        then invoice."ownerId" end;
  update public."Invoice" set
    status = 'UNPAID', "paidAt" = null, method = null,
    "spendCountedAt" = null, "updatedAt" = public._now_utc()
  where id = p_id returning * into updated;
  if counted_owner is not null then
    -- Floored parity: subtract only when the counter covers it.
    update public."Client"
       set "lifetimeSpend" = "lifetimeSpend" - invoice.amount,
           "updatedAt" = public._now_utc()
     where id = counted_owner and "lifetimeSpend" >= invoice.amount;
  end if;
  perform public.audit_write('Unmarked invoice paid', p_id,
    'Invoice ' || p_id || ' returned to unpaid by ' || me.name || '.');
  return public._billing_invoice_json(updated);
end $$;

create or replace function public.close_day()
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles; created public."DayClose";
begin
  perform public._require_cap('billing');
  me := public._actor();
  if exists (select 1 from public."DayClose" d where d.id = 'current') then
    return jsonb_build_object(
      'ok', false, 'error', 'The day is already closed.');
  end if;
  insert into public."DayClose" (id, at, by, "createdAt")
  values ('current', public._now_utc(), me.name, public._now_utc())
  returning * into created;
  perform public.audit_write('Closed the day', 'Billing',
    'Day closed by ' || me.name || '.');
  return jsonb_build_object('ok', true,
    'dayClose', to_jsonb(created) || jsonb_build_object(
      'at', public._iso_z(created.at),
      'createdAt', public._iso_z(created."createdAt")),
    'summary', public._billing_summary());
end $$;

create or replace function public.reopen_day()
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles;
begin
  perform public._require_cap('billing');
  me := public._actor();
  if not exists (select 1 from public."DayClose" d
                  where d.id = 'current') then
    return jsonb_build_object(
      'ok', false, 'error', 'The day is not closed.');
  end if;
  delete from public."DayClose" where id = 'current';
  perform public.audit_write('Reopened the day', 'Billing',
    'Day reopened by ' || me.name || '.');
  return jsonb_build_object('ok', true);
end $$;

-- ===========================================================================
-- Notification prefs (settingsSelf; own row only — no IDOR surface)
-- ===========================================================================

create or replace function public._prefs_normalized(raw jsonb)
returns jsonb language sql immutable
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'booking', coalesce((raw ->> 'booking')::boolean, true),
    'triage', coalesce((raw ->> 'triage')::boolean, true),
    'inbox', coalesce((raw ->> 'inbox')::boolean, true),
    'order', coalesce((raw ->> 'order')::boolean, true),
    'inventory', coalesce((raw ->> 'inventory')::boolean, true),
    'reminder', coalesce((raw ->> 'reminder')::boolean, true),
    'announcement', coalesce((raw ->> 'announcement')::boolean, true),
    'team', coalesce((raw ->> 'team')::boolean, true))
$$;
revoke all on function public._prefs_normalized(jsonb)
  from public, anon, authenticated;

create or replace function public._own_prefs(me public.profiles)
returns jsonb language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare raw jsonb;
begin
  if me.legacy_user_id is not null then
    select u."notificationPrefs" into raw from public."User" u
     where u.id = me.legacy_user_id;
  end if;
  if raw is null then raw := me.notification_prefs; end if;
  return public._prefs_normalized(coalesce(raw, '{}'::jsonb));
end $$;
revoke all on function public._own_prefs(public.profiles)
  from public, anon, authenticated;

create or replace function public._save_own_prefs(
  me public.profiles, prefs jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  if me.legacy_user_id is not null then
    update public."User"
       set "notificationPrefs" = prefs, "updatedAt" = public._now_utc()
     where id = me.legacy_user_id;
  end if;
  update public.profiles
     set notification_prefs = prefs, updated_at = now()
   where id = me.id;
  perform public.audit_write(
    'Updated notification preferences', me.name,
    'Notification type preferences changed in Settings.');
  return prefs;
end $$;
revoke all on function public._save_own_prefs(public.profiles, jsonb)
  from public, anon, authenticated;

create or replace function public.update_notification_pref(payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles; kind text; prefs jsonb;
begin
  perform public._require_cap('settingsSelf');
  me := public._actor();
  perform public._reject_unknown_keys(payload, array['kind', 'value']);
  kind := public._payload_text(payload, 'kind', 1, 32, true);
  perform public._payload_bool(payload, 'value', true);
  if kind not in ('booking', 'triage', 'inbox', 'order', 'inventory',
                  'reminder', 'announcement', 'team') then
    raise exception 'Unknown notification type %', kind
      using errcode = '22023';
  end if;
  prefs := jsonb_set(public._own_prefs(me), array[kind],
                     payload -> 'value');
  return public._save_own_prefs(me, prefs);
end $$;

create or replace function public.reset_notification_prefs()
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles;
begin
  perform public._require_cap('settingsSelf');
  me := public._actor();
  return public._save_own_prefs(
    me, public._prefs_normalized('{}'::jsonb));
end $$;

create or replace function public.restore_notification_prefs(
  payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles; kind text; prefs jsonb := '{}'::jsonb;
begin
  perform public._require_cap('settingsSelf');
  me := public._actor();
  perform public._reject_unknown_keys(payload, array[
    'booking', 'triage', 'inbox', 'order', 'inventory', 'reminder',
    'announcement', 'team']);
  foreach kind in array array['booking', 'triage', 'inbox', 'order',
      'inventory', 'reminder', 'announcement', 'team'] loop
    if jsonb_typeof(payload -> kind) is distinct from 'boolean' then
      raise exception 'Invalid preference for %.', kind
        using errcode = '22023';
    end if;
    prefs := jsonb_set(prefs, array[kind], payload -> kind);
  end loop;
  return public._save_own_prefs(me, prefs);
end $$;

-- ===========================================================================
-- Settings: clinic / booking / legacy notification toggles
-- (settingsClinic), own profile + appearance (settingsSelf)
-- ===========================================================================

create or replace function public.update_clinic_profile(payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles; row_out public."ClinicSettings";
begin
  perform public._require_cap('settingsClinic');
  me := public._actor();
  perform public._reject_unknown_keys(payload,
    array['name', 'phone', 'address', 'hours']);
  perform public._payload_text(payload, 'name', 0, 200, false);
  perform public._payload_text(payload, 'phone', 0, 60, false);
  perform public._payload_text(payload, 'address', 0, 300, false);
  perform public._payload_text(payload, 'hours', 0, 200, false);
  perform public._ensure_settings();
  update public."ClinicSettings" set
    "clinicName" = case when payload ? 'name'
                        then payload ->> 'name' else "clinicName" end,
    "clinicPhone" = case when payload ? 'phone'
                         then payload ->> 'phone' else "clinicPhone" end,
    "clinicAddress" = case when payload ? 'address'
                           then payload ->> 'address'
                           else "clinicAddress" end,
    "clinicHours" = case when payload ? 'hours'
                         then payload ->> 'hours' else "clinicHours" end,
    "updatedAt" = public._now_utc()
  where id = 'current' returning * into row_out;
  perform public.audit_write('Updated clinic profile', 'Settings',
    'Clinic profile updated.');
  return public._settings_json(row_out);
end $$;

create or replace function public.update_booking_prefs(payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles; row_out public."ClinicSettings";
begin
  perform public._require_cap('settingsClinic');
  me := public._actor();
  perform public._reject_unknown_keys(payload,
    array['slotMinutes', 'reminderLeadHours']);
  perform public._payload_int(payload, 'slotMinutes', 5, 240, false);
  perform public._payload_int(payload, 'reminderLeadHours', 0, 720, false);
  perform public._ensure_settings();
  update public."ClinicSettings" set
    "slotMinutes" = case when payload ? 'slotMinutes'
                         then (payload ->> 'slotMinutes')::int
                         else "slotMinutes" end,
    "reminderLeadHours" = case when payload ? 'reminderLeadHours'
                               then (payload ->> 'reminderLeadHours')::int
                               else "reminderLeadHours" end,
    "updatedAt" = public._now_utc()
  where id = 'current' returning * into row_out;
  perform public.audit_write('Updated booking preferences', 'Settings',
    'Booking preferences updated.');
  return public._settings_json(row_out);
end $$;

create or replace function public.update_clinic_notification(
  payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles; row_out public."ClinicSettings";
  key text; value boolean;
begin
  perform public._require_cap('settingsClinic');
  me := public._actor();
  perform public._reject_unknown_keys(payload, array['key', 'value']);
  key := public._payload_enum(payload, 'key',
    array['bookingRequests', 'triageAlerts', 'pickupReady'], true);
  value := public._payload_bool(payload, 'value', true);
  perform public._ensure_settings();
  update public."ClinicSettings" set
    "notifBookingRequests" = case when key = 'bookingRequests'
                                  then value
                                  else "notifBookingRequests" end,
    "notifTriageAlerts" = case when key = 'triageAlerts'
                               then value else "notifTriageAlerts" end,
    "notifPickupReady" = case when key = 'pickupReady'
                              then value else "notifPickupReady" end,
    "updatedAt" = public._now_utc()
  where id = 'current' returning * into row_out;
  perform public.audit_write('Updated notification setting', 'Settings',
    key || ' set to ' || case when value then 'on' else 'off' end || '.');
  return public._settings_json(row_out);
end $$;

-- Own profile: row is always the caller (legacy id + profile), never a
-- client-sent id. Appearance-only writes skip profile-field validation.
-- Email changes update User + profiles; the Supabase Auth email itself
-- is Phase 5 (Auth owns it) — see preapply doc.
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
      'phone', coalesce(legacy.contact, ''),
      'appearance', v_appearance);
  end if;
  v_name := case when payload ? 'name' then btrim(payload ->> 'name')
                 else coalesce(legacy.name, me.name) end;
  v_email := lower(case when payload ? 'email'
                        then btrim(payload ->> 'email')
                        else coalesce(legacy.email, me.email) end);
  v_phone := case when payload ? 'phone' then btrim(payload ->> 'phone')
                  else coalesce(legacy.contact, '') end;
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
    name = v_name, email = v_email,
    appearance = coalesce(v_appearance, appearance), updated_at = now()
  where id = me.id;
  perform public.audit_write('Updated own profile', me.access_role::text,
    'Name, email, or phone changed in Settings.');
  return jsonb_build_object(
    'name', v_name, 'email', v_email, 'phone', v_phone,
    'appearance', coalesce(v_appearance,
      lower(coalesce(legacy.appearance::text, me.appearance, 'SYSTEM'))));
end $$;

-- ===========================================================================
-- Team: deactivate / reactivate / clinical role (teamManage).
-- Super Admin protected from everyone; the single Admin manageable
-- only by the Super Admin. Dual-write User + profiles.
-- ===========================================================================

-- Resolve a team target by legacy id, profile legacy link, or profile
-- uuid text. Returns legacy row (null fields when profile-only) and
-- sets the profile via the second helper below.
create or replace function public._team_target_user(p_id text)
returns public."User" language plpgsql security definer
set search_path = public, pg_temp
as $$
declare u public."User";
begin
  select x.* into u from public."User" x where x.id = p_id for update;
  if u.id is null then
    select x.* into u from public."User" x
     join public.profiles p on p.legacy_user_id = x.id
     where p.id::text = p_id
     for update of x;
  end if;
  return u;
end $$;
revoke all on function public._team_target_user(text)
  from public, anon, authenticated;

create or replace function public._team_target_profile(
  p_id text, p_legacy_id text)
returns public.profiles language plpgsql security definer
set search_path = public, pg_temp
as $$
declare p public.profiles;
begin
  select x.* into p from public.profiles x
   where x.id::text = p_id
      or (p_legacy_id is not null and x.legacy_user_id = p_legacy_id)
   for update;
  return p;
end $$;
revoke all on function public._team_target_profile(text, text)
  from public, anon, authenticated;

create or replace function public._notify_team_status(
  me public.profiles, p_target_id text, p_name text, p_status text)
returns void language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  perform public.notify_emit(jsonb_build_object(
    'kind', 'TEAM',
    'title', 'Team member ' || p_status || ': ' || p_name,
    'body', p_name || ' was ' || p_status || ' by ' || me.name || '.',
    'href', '/admin/team', 'actorId', me.legacy_user_id,
    'recipientRole', 'ADMIN',
    'sourceRef', 'user:' || p_target_id,
    'event', 'member-' || p_status,
    'dedupeKey', 'team:' || p_status || ':' || p_target_id || ':'
      || (extract(epoch from now()) * 1000)::bigint));
end $$;
revoke all on function public._notify_team_status(
  public.profiles, text, text, text) from public, anon, authenticated;

create or replace function public.deactivate_staff_member(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  target public."User";
  profile public.profiles;
  target_role text;
  target_status text;
  target_name text;
  target_id text;
begin
  perform public._require_cap('teamManage');
  me := public._actor();
  target := public._team_target_user(p_id);
  profile := public._team_target_profile(p_id, target.id);
  if target.id is null and profile.id is null then
    raise exception 'Staff member not found.' using errcode = 'P0002';
  end if;
  target_role := coalesce(target.role::text, profile.access_role::text);
  target_status := coalesce(target.status::text, profile.status::text);
  target_name := coalesce(target.name, profile.name);
  target_id := coalesce(target.id, profile.legacy_user_id,
                        profile.id::text);
  if target_role = 'SUPER_ADMIN' then
    raise exception 'The super admin account cannot be deactivated.'
      using errcode = '42501';
  end if;
  if target_role = 'ADMIN' and me.access_role <> 'SUPER_ADMIN' then
    raise exception 'The single admin account can only be deactivated by the super admin.'
      using errcode = '42501';
  end if;
  if target_status = 'DEACTIVATED' then
    raise exception '% is already deactivated.', target_name
      using errcode = '22023';
  end if;
  if target_status = 'INVITED' then
    raise exception '% hasn''t accepted their invite yet — revoke the invite instead of deactivating.',
      target_name using errcode = '22023';
  end if;
  if target.id is not null then
    update public."User"
       set status = 'DEACTIVATED', "deactivatedAt" = public._now_utc(),
           "updatedAt" = public._now_utc()
     where id = target.id returning * into target;
    -- Kill live NestJS sessions (parity); can() denies the profile at
    -- once; Auth refresh ban is the Phase 5 Edge Function.
    update public."RefreshToken"
       set "revokedAt" = public._now_utc()
     where "userId" = target.id and "revokedAt" is null;
  end if;
  if profile.id is not null then
    update public.profiles set status = 'DEACTIVATED', updated_at = now()
     where id = profile.id returning * into profile;
  end if;
  perform public.audit_write('Deactivated staff member', target_name,
    me.name || ' deactivated ' || target_name || '.');
  perform public._notify_team_status(me, target_id, target_name,
                                     'deactivated');
  return case when target.id is not null
              then public._team_member_json(target)
              else public._profile_member_json(profile) end;
end $$;

create or replace function public.reactivate_staff_member(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  target public."User";
  profile public.profiles;
  target_role text;
  target_status text;
  target_name text;
  target_id text;
begin
  perform public._require_cap('teamManage');
  me := public._actor();
  target := public._team_target_user(p_id);
  profile := public._team_target_profile(p_id, target.id);
  if target.id is null and profile.id is null then
    raise exception 'Staff member not found.' using errcode = 'P0002';
  end if;
  target_role := coalesce(target.role::text, profile.access_role::text);
  target_status := coalesce(target.status::text, profile.status::text);
  target_name := coalesce(target.name, profile.name);
  target_id := coalesce(target.id, profile.legacy_user_id,
                        profile.id::text);
  if target_role = 'SUPER_ADMIN' then
    raise exception 'The super admin account cannot be reactivated.'
      using errcode = '42501';
  end if;
  if target_role = 'ADMIN' and me.access_role <> 'SUPER_ADMIN' then
    raise exception 'The single admin account can only be reactivated by the super admin.'
      using errcode = '42501';
  end if;
  if target_status = 'ACTIVE' then
    raise exception '% is already active.', target_name
      using errcode = '22023';
  end if;
  if target_status = 'INVITED' then
    raise exception '% hasn''t accepted their invite yet — resend the invite link instead of reactivating.',
      target_name using errcode = '22023';
  end if;
  if target.id is not null then
    update public."User"
       set status = 'ACTIVE', "deactivatedAt" = null,
           "updatedAt" = public._now_utc()
     where id = target.id returning * into target;
  end if;
  if profile.id is not null then
    -- Exactly-one Admin / Super Admin partial unique indexes enforce
    -- themselves here if another holder appeared meanwhile.
    update public.profiles set status = 'ACTIVE', updated_at = now()
     where id = profile.id returning * into profile;
  end if;
  perform public.audit_write('Reactivated staff member', target_name,
    me.name || ' reactivated ' || target_name || '.');
  perform public._notify_team_status(me, target_id, target_name,
                                     'reactivated');
  return case when target.id is not null
              then public._team_member_json(target)
              else public._profile_member_json(profile) end;
end $$;

create or replace function public.update_staff_clinical_role(
  p_id text, payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  target public."User";
  profile public.profiles;
  v_role text;
  prev text;
  target_role text;
  target_name text;
  target_id text;
  label text;
  prev_label text;
begin
  perform public._require_cap('teamManage');
  me := public._actor();
  perform public._reject_unknown_keys(payload, array['role']);
  perform public._payload_enum(payload, 'role', array[
    'vet', 'vetAssistant', 'groomer',
    'VET', 'VET_ASSISTANT', 'GROOMER'], true);
  v_role := public._service_role_of(payload ->> 'role');
  target := public._team_target_user(p_id);
  profile := public._team_target_profile(p_id, target.id);
  if target.id is null and profile.id is null then
    raise exception 'Unknown team member %', p_id using errcode = 'P0002';
  end if;
  target_role := coalesce(target.role::text, profile.access_role::text);
  target_name := coalesce(target.name, profile.name);
  target_id := coalesce(target.id, profile.legacy_user_id,
                        profile.id::text);
  if target_role = 'SUPER_ADMIN' then
    raise exception 'The super admin account cannot be changed here.'
      using errcode = '42501';
  end if;
  if target_role = 'ADMIN' and me.access_role <> 'SUPER_ADMIN' then
    raise exception 'The single admin account can only be changed by the super admin.'
      using errcode = '42501';
  end if;
  prev := coalesce(target."clinicalRole"::text,
    case profile.clinical_role
      when 'vet' then 'VET' when 'groomer' then 'GROOMER'
      when 'staff' then 'VET_ASSISTANT' end);
  if target.id is not null then
    update public."User"
       set "clinicalRole" = v_role::public."ClinicalRole",
           "updatedAt" = public._now_utc()
     where id = target.id returning * into target;
  end if;
  if profile.id is not null then
    update public.profiles set
      clinical_role = case v_role
        when 'VET' then 'vet'::public.clinical_role
        when 'GROOMER' then 'groomer'::public.clinical_role
        else 'staff'::public.clinical_role end,
      updated_at = now()
    where id = profile.id returning * into profile;
  end if;
  label := case v_role when 'VET' then 'Veterinarian'
                       when 'VET_ASSISTANT' then 'Vet Assistant'
                       else 'Groomer' end;
  prev_label := case prev when 'VET' then 'Veterinarian'
                          when 'VET_ASSISTANT' then 'Vet Assistant'
                          when 'GROOMER' then 'Groomer'
                          else '—' end;
  perform public.audit_write('Updated clinical role', target_name,
    prev_label || ' → ' || label || '.');
  perform public.notify_emit(jsonb_build_object(
    'kind', 'TEAM',
    'title', 'Clinical role updated: ' || target_name,
    'body', target_name || ' is now ' || label || ' (was '
            || prev_label || '), changed by ' || me.name || '.',
    'href', '/admin/team', 'actorId', me.legacy_user_id,
    'recipientRole', 'ADMIN',
    'sourceRef', 'user:' || target_id,
    'event', 'clinical-role-updated',
    'dedupeKey', 'team:clinical-role:' || target_id || ':'
      || (extract(epoch from now()) * 1000)::bigint));
  return (case when target.id is not null
               then public._team_member_json(target)
               else public._profile_member_json(profile) end)
    || jsonb_build_object('previousClinicalRole', prev);
end $$;

-- ===========================================================================
-- Invite lifecycle (teamManage). Hashed-token record parity; the
-- Supabase Auth user + link are Phase 5 Edge Function (service_role).
-- ===========================================================================

create or replace function public._initials_for(p_name text)
returns text language sql immutable
set search_path = public, pg_temp
as $$
  select upper(left(coalesce(
    (select string_agg(left(w, 1), '')
       from unnest(string_to_array(btrim(p_name), ' ')) as w
      where w <> ''), ''), 2))
$$;
revoke all on function public._initials_for(text)
  from public, anon, authenticated;

-- 64 hex chars from two uuids; only the SHA-256 hash is stored
-- (auth.service newInviteToken parity: hash of the token string).
create or replace function public._invite_token()
returns text language sql volatile
set search_path = public, pg_temp
as $$
  select replace(gen_random_uuid()::text, '-', '')
      || replace(gen_random_uuid()::text, '-', '')
$$;
revoke all on function public._invite_token()
  from public, anon, authenticated;

create or replace function public._hash_token(p_token text)
returns text language sql immutable
set search_path = public, pg_temp
as $$ select encode(sha256(convert_to(p_token, 'UTF8')), 'hex') $$;
revoke all on function public._hash_token(text)
  from public, anon, authenticated;

-- admin.service resolveInviteRole: Admin/Super Admin never grantable.
create or replace function public._resolve_invite_role(
  p_access text, p_clinical text)
returns jsonb language plpgsql immutable
set search_path = public, pg_temp
as $$
begin
  if p_access in ('superAdmin', 'SUPER_ADMIN', 'super_admin',
                  'admin', 'ADMIN') then
    raise exception 'Role must be Doctor or Staff & Groomer — the admin/super admin role cannot be granted.'
      using errcode = '22023';
  end if;
  if p_access = 'vet' then
    if p_clinical is not null and p_clinical <> 'vet' then
      raise exception 'A Doctor invite must have the Veterinarian clinical role.'
        using errcode = '22023';
    end if;
    return jsonb_build_object('role', 'DOCTOR', 'clinicalRole', 'VET',
      'focus', 'Veterinarian', 'label', 'Doctor');
  end if;
  if p_access in ('staffGroomer', 'groomer') then
    if coalesce(p_clinical,
                case when p_access = 'groomer'
                     then 'groomer' else 'vetAssistant' end) = 'groomer' then
      return jsonb_build_object('role', 'STAFF_GROOMER',
        'clinicalRole', 'GROOMER', 'focus', 'Groomer',
        'label', 'Groomer (Staff & Groomer access)');
    end if;
    if coalesce(p_clinical, 'vetAssistant') = 'vetAssistant'
       and p_access = 'staffGroomer' then
      return jsonb_build_object('role', 'STAFF_GROOMER',
        'clinicalRole', 'VET_ASSISTANT', 'focus', 'Clinic staff',
        'label', 'Staff & Groomer');
    end if;
    raise exception 'Staff & Groomer invites take the Vet Assistant or Groomer clinical role.'
      using errcode = '22023';
  end if;
  raise exception 'Role must be Doctor or Staff & Groomer — the admin/super admin role cannot be granted.'
    using errcode = '22023';
end $$;
revoke all on function public._resolve_invite_role(text, text)
  from public, anon, authenticated;

create or replace function public._notify_invite_pending(
  p_user_id text, p_name text, p_label text, p_email text)
returns void language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  perform public.notify_emit(jsonb_build_object(
    'kind', 'TEAM',
    'title', 'Invite pending: ' || p_name,
    'body', 'Invited as ' || p_label || ' (' || p_email
            || ') — hasn''t accepted yet.',
    'href', '/admin/team', 'actorId', null,
    'recipientRole', 'ADMIN',
    'sourceRef', 'user:' || p_user_id,
    'event', 'invite-pending',
    'dedupeKey', 'team:invite:' || p_user_id));
end $$;
revoke all on function public._notify_invite_pending(text, text, text, text)
  from public, anon, authenticated;

-- create_invite_record: INVITED legacy row + hashed token (7 days),
-- plaintext returned once, no email sent. Unusable password marker —
-- sign-in stays blocked until accept sets a password (Phase 5 Auth;
-- during transition NestJS accept-invite redeems the same token).
create or replace function public.create_invite_record(payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  v_name text;
  v_email text;
  resolved jsonb;
  token text;
  expires timestamp;
  created public."User";
begin
  perform public._require_cap('teamManage');
  me := public._actor();
  perform public._reject_unknown_keys(payload,
    array['name', 'email', 'accessRole', 'clinicalRole']);
  perform public._payload_text(payload, 'name', 0, 120, true);
  perform public._payload_text(payload, 'email', 0, 200, true);
  perform public._payload_text(payload, 'accessRole', 1, 32, true);
  perform public._payload_enum(payload, 'clinicalRole',
    array['vet', 'vetAssistant', 'groomer'], false);
  v_name := btrim(payload ->> 'name');
  v_email := lower(btrim(payload ->> 'email'));
  if v_name = '' then
    raise exception 'Enter the team member’s name.'
      using errcode = '22023';
  end if;
  if v_email !~ '^\S+@\S+\.\S+$' then
    raise exception 'Enter a valid email address.' using errcode = '22023';
  end if;
  resolved := public._resolve_invite_role(
    payload ->> 'accessRole', payload ->> 'clinicalRole');
  if exists (select 1 from public."User" u where u.email = v_email)
     or exists (select 1 from public.profiles p
                 where lower(p.email) = v_email) then
    raise exception 'That email already has an account.'
      using errcode = '22023';
  end if;
  token := public._invite_token();
  expires := public._now_utc() + interval '7 days';
  insert into public."User"
    (id, email, "passwordHash", name, role, "clinicalRole", status,
     initials, focus, years, bio, contact, "invitedAt",
     "inviteTokenHash", "inviteExpiresAt", "createdAt", "updatedAt")
  values
    (public._new_id(), v_email, '!invite-pending-no-password', v_name,
     (resolved ->> 'role')::public."AccessRole",
     (resolved ->> 'clinicalRole')::public."ClinicalRole",
     'INVITED', public._initials_for(v_name),
     resolved ->> 'focus', 0, '', v_email, public._now_utc(),
     public._hash_token(token), expires,
     public._now_utc(), public._now_utc())
  returning * into created;
  perform public.audit_write('Invited team member', v_name,
    'Invited as ' || (resolved ->> 'label') || ' (' || v_email
    || '). Accept link expires in 7 days; no email sent.');
  perform public._notify_invite_pending(
    created.id, v_name, resolved ->> 'label', v_email);
  return public._team_member_json(created) || jsonb_build_object(
    'inviteToken', token,
    'inviteExpiresAt', public._iso_z(expires));
end $$;

-- resend_invite: rotate the hashed token (old link dies at once).
-- Profile-only invites have no legacy token to rotate — minting a
-- Supabase Auth link needs service_role (Phase 5 Edge), said plainly.
create or replace function public.resend_invite(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  target public."User";
  profile public.profiles;
  token text;
  expires timestamp;
  label text;
begin
  perform public._require_cap('teamManage');
  me := public._actor();
  target := public._team_target_user(p_id);
  profile := public._team_target_profile(p_id, target.id);
  if target.id is null and profile.id is null then
    raise exception 'Unknown team member %', p_id using errcode = 'P0002';
  end if;
  if coalesce(target.role::text, profile.access_role::text)
       in ('SUPER_ADMIN', 'ADMIN') then
    raise exception 'Admin and super admin accounts cannot be invited or revoked here.'
      using errcode = '42501';
  end if;
  if coalesce(target.status::text, profile.status::text) <> 'INVITED' then
    raise exception 'Only pending invites can be resent.'
      using errcode = '22023';
  end if;
  if target.id is null then
    raise exception 'Resending this invite needs the invite Edge Function (Phase 5) — no legacy invite record exists for this account.'
      using errcode = '22023';
  end if;
  token := public._invite_token();
  expires := public._now_utc() + interval '7 days';
  update public."User" set
    "inviteTokenHash" = public._hash_token(token),
    "inviteExpiresAt" = expires, "invitedAt" = public._now_utc(),
    "updatedAt" = public._now_utc()
  where id = target.id returning * into target;
  perform public.audit_write('Resent invite link', target.name,
    'New accept link for ' || target.email
    || '; previous link invalidated. No email sent.');
  perform public.notify_retract(jsonb_build_object(
    'dedupeKey', 'team:invite:' || target.id));
  label := case target.role when 'DOCTOR' then 'Doctor'
                            when 'STAFF_GROOMER' then 'Staff & Groomer'
                            else target.role::text end;
  perform public._notify_invite_pending(
    target.id, target.name, label, target.email);
  return public._team_member_json(target) || jsonb_build_object(
    'inviteToken', token,
    'inviteExpiresAt', public._iso_z(expires));
end $$;

-- revoke_invite: delete legacy + profile rows (undo of invite).
-- Orphan auth.users cleanup is Phase 5 Edge; access is already dead
-- (no profile = can() false everywhere).
create or replace function public.revoke_invite(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  target public."User";
  profile public.profiles;
  target_name text;
  target_email text;
  target_id text;
begin
  perform public._require_cap('teamManage');
  me := public._actor();
  target := public._team_target_user(p_id);
  profile := public._team_target_profile(p_id, target.id);
  if target.id is null and profile.id is null then
    raise exception 'Unknown team member %', p_id using errcode = 'P0002';
  end if;
  if coalesce(target.role::text, profile.access_role::text)
       in ('SUPER_ADMIN', 'ADMIN') then
    raise exception 'Admin and super admin accounts cannot be invited or revoked here.'
      using errcode = '42501';
  end if;
  if coalesce(target.status::text, profile.status::text) <> 'INVITED' then
    raise exception 'Only pending invites can be revoked.'
      using errcode = '22023';
  end if;
  target_name := coalesce(target.name, profile.name);
  target_email := coalesce(target.email, profile.email);
  target_id := coalesce(target.id, profile.legacy_user_id,
                        profile.id::text);
  if profile.id is not null then
    delete from public.profiles where id = profile.id;
  end if;
  if target.id is not null then
    delete from public."User" where id = target.id;
  end if;
  perform public.audit_write('Revoked invite (undo)', target_name,
    'Invite to ' || target_email || ' revoked.');
  perform public.notify_retract(jsonb_build_object(
    'sourceRef', 'user:' || target_id, 'event', 'invite-pending'));
  return jsonb_build_object('ok', true);
end $$;

-- ===========================================================================
-- Permissions (rolesEditor): bulk replace, editable cells only,
-- critical last-holder guard, dual-write both override stores.
-- Phase 2 set_permission_override (single cell) already exists; this
-- is the frontend savePermissions wiring it was missing.
-- ===========================================================================

create or replace function public._cap_base(p_role text, p_cap text)
returns boolean language sql immutable
set search_path = public, pg_temp
as $$
  select case
    when p_role = 'SUPER_ADMIN' then true
    when p_cap in ('overview', 'myWork', 'notifications', 'bookings',
      'schedule', 'checkin', 'patients', 'clients', 'inbox',
      'ordersAdvance', 'inventoryManage', 'reminders', 'announcements',
      'teamView', 'settingsSelf') then true
    when p_cap in ('patientsMedicalEdit', 'triageConfirm',
      'triageOverride', 'billing', 'inventorySignoff', 'analytics')
      then p_role in ('ADMIN', 'DOCTOR')
    when p_cap in ('ordersCancelRefund', 'availabilityOthers',
      'teamManage', 'rolesEditor', 'auditLog', 'settingsClinic')
      then p_role = 'ADMIN'
    when p_cap = 'availabilityOwn'
      then p_role in ('DOCTOR', 'STAFF_GROOMER')
    else false end
$$;
revoke all on function public._cap_base(text, text)
  from public, anon, authenticated;

create or replace function public._permission_editable(
  p_cap text, p_role text)
returns boolean language sql immutable
set search_path = public, pg_temp
as $$
  select case
    when p_cap in ('teamManage', 'rolesEditor', 'auditLog',
      'settingsClinic', 'availabilityOthers') then false
    when p_role = 'STAFF_GROOMER' and p_cap in ('triageConfirm',
      'triageOverride', 'patientsMedicalEdit', 'inventorySignoff')
      then false
    else true end
$$;
revoke all on function public._permission_editable(text, text)
  from public, anon, authenticated;

create or replace function public._cap_label(p_cap text)
returns text language sql immutable
set search_path = public, pg_temp
as $$
  select case p_cap
    when 'overview' then 'Overview / Today'
    when 'myWork' then 'My Work queue'
    when 'notifications' then 'Notifications'
    when 'bookings' then 'Bookings (confirm / decline / reschedule)'
    when 'schedule' then 'Appointments'
    when 'checkin' then 'Check-in & waiting room'
    when 'patients' then 'Patients & pet profiles'
    when 'patientsMedicalEdit' then 'Patients: medical-note edits'
    when 'clients' then 'Clients'
    when 'triageConfirm' then 'Triage: confirm assessment'
    when 'triageOverride' then 'Triage: override urgency'
    when 'inbox' then 'Inbox'
    when 'ordersAdvance' then 'Orders: advance status'
    when 'ordersCancelRefund' then 'Orders: cancel / refund'
    when 'billing' then 'Billing'
    when 'inventoryManage' then 'Inventory: view & manage stock'
    when 'inventorySignoff' then 'Inventory: restricted-product sign-off'
    when 'availabilityOwn' then 'Availability: edit own hours'
    when 'availabilityOthers' then 'Availability: edit others’ hours'
    when 'reminders' then 'Reminders'
    when 'announcements' then 'Announcements'
    when 'analytics' then 'Analytics'
    when 'teamView' then 'Team (view)'
    when 'teamManage' then 'Team management'
    when 'rolesEditor' then 'Role & permission editor'
    when 'auditLog' then 'Activity / audit log'
    when 'settingsClinic' then 'Settings: clinic profile & booking prefs'
    when 'settingsSelf' then 'Settings: personal'
    else p_cap end
$$;
revoke all on function public._cap_label(text)
  from public, anon, authenticated;

create or replace function public._current_overrides_json()
returns jsonb language sql stable security definer
set search_path = public, pg_temp
as $$
  select coalesce((
    select jsonb_object_agg(cap, cell) from (
      select o.capability as cap,
             jsonb_object_agg(o.role::text, o.allowed) as cell
        from public.permission_overrides o
       group by o.capability) g), '{}'::jsonb)
$$;
revoke all on function public._current_overrides_json()
  from public, anon, authenticated;

-- capabilities.ts can(role, cap, overrides): editable overrides first
-- for clinical roles, matrix otherwise.
create or replace function public._can_with_overrides(
  p_role text, p_cap text, p_overrides jsonb)
returns boolean language sql immutable
set search_path = public, pg_temp
as $$
  select case
    when p_role in ('DOCTOR', 'STAFF_GROOMER')
         and public._permission_editable(p_cap, p_role)
         and jsonb_typeof(p_overrides -> p_cap -> p_role) = 'boolean'
      then (p_overrides -> p_cap ->> p_role)::boolean
    else public._cap_base(p_role, p_cap) end
$$;
revoke all on function public._can_with_overrides(text, text, jsonb)
  from public, anon, authenticated;

create or replace function public.save_permissions(payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  input jsonb;
  next_overrides jsonb := '{}'::jsonb;
  current_overrides jsonb;
  v_cap text;
  v_cell jsonb;
  v_role text;
  raw_value jsonb;
  cap_list text[] := array[
    'overview', 'myWork', 'notifications', 'bookings', 'schedule',
    'checkin', 'patients', 'patientsMedicalEdit', 'clients',
    'triageConfirm', 'triageOverride', 'inbox', 'ordersAdvance',
    'ordersCancelRefund', 'billing', 'inventoryManage',
    'inventorySignoff', 'availabilityOwn', 'availabilityOthers',
    'reminders', 'announcements', 'analytics', 'teamView', 'teamManage',
    'rolesEditor', 'auditLog', 'settingsClinic', 'settingsSelf'];
begin
  perform public._require_cap('rolesEditor');
  me := public._actor();
  perform public._reject_unknown_keys(payload,
    array['overrides', 'undo']);
  perform public._payload_bool(payload, 'undo', false);
  input := coalesce(payload -> 'overrides', '{}'::jsonb);
  if jsonb_typeof(input) <> 'object' then
    raise exception 'overrides must be an object' using errcode = '22023';
  end if;
  for v_cap in select jsonb_object_keys(input) loop
    if not (v_cap = any (cap_list)) then
      raise exception 'Unknown capability %', v_cap using errcode = '22023';
    end if;
    v_cell := '{}'::jsonb;
    foreach v_role in array array['DOCTOR', 'STAFF_GROOMER'] loop
      raw_value := coalesce(
        input -> v_cap -> v_role,
        input -> v_cap -> case v_role when 'DOCTOR' then 'vet'
                                  else 'staffGroomer' end);
      if raw_value is null or raw_value = 'null'::jsonb then
        continue;
      end if;
      if jsonb_typeof(raw_value) <> 'boolean' then
        raise exception 'Invalid value for %/%', v_cap,
          case v_role when 'DOCTOR' then 'vet' else 'staffGroomer' end
          using errcode = '22023';
      end if;
      if not public._permission_editable(v_cap, v_role) then
        raise exception '% is not editable for %.',
          public._cap_label(v_cap),
          case v_role when 'DOCTOR' then 'Doctor'
                    else 'Staff & Groomer' end
          using errcode = '22023';
      end if;
      v_cell := jsonb_set(v_cell, array[v_role], raw_value);
    end loop;
    if v_cell <> '{}'::jsonb then
      next_overrides := jsonb_set(next_overrides, array[v_cap], v_cell);
    end if;
  end loop;
  current_overrides := public._current_overrides_json();
  -- Critical last-holder guard (proposed falls back to current can()).
  foreach v_cap in array array['triageOverride', 'ordersCancelRefund'] loop
    if (public._can_with_overrides('DOCTOR', v_cap, current_overrides)
        or public._can_with_overrides(
             'STAFF_GROOMER', v_cap, current_overrides))
       and not (
         coalesce((next_overrides -> v_cap ->> 'DOCTOR')::boolean,
           public._can_with_overrides('DOCTOR', v_cap, current_overrides))
         or coalesce(
           (next_overrides -> v_cap ->> 'STAFF_GROOMER')::boolean,
           public._can_with_overrides(
             'STAFF_GROOMER', v_cap, current_overrides))) then
      raise exception 'Cannot save: no role would keep “%”. At least one of Doctor or Staff & Groomer must hold it.',
        public._cap_label(v_cap) using errcode = '22023';
    end if;
  end loop;
  delete from public.permission_overrides
   where role in ('DOCTOR', 'STAFF_GROOMER');
  insert into public.permission_overrides
    (capability, role, allowed, updated_by, updated_at)
  select c.key, r.key::public.access_role, r.value::boolean,
         me.id, now()
    from jsonb_each(next_overrides) c,
         jsonb_each(c.value) r;
  perform public._ensure_settings();
  update public."ClinicSettings"
     set "permissionOverrides" = next_overrides,
         "updatedAt" = public._now_utc()
   where id = 'current';
  perform public.audit_write(
    case when (payload ->> 'undo')::boolean
         then 'Undid permission change'
         else 'Updated role permissions' end,
    'Roles & permissions',
    case when (payload ->> 'undo')::boolean
         then 'Restored the previous permission set.'
         else 'Saved permission changes for Doctor and Staff & Groomer.'
    end);
  return jsonb_build_object(
    'overrides', next_overrides, 'previous', current_overrides);
end $$;

-- ===========================================================================
-- Leave (create/withdraw own: myWork; decide/restore: teamManage)
-- ===========================================================================

create or replace function public.create_leave_request(payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  kind text;
  reason text;
  created public."LeaveRequest";
  span text;
  kind_label text;
begin
  perform public._require_cap('myWork');
  me := public._actor();
  perform public._reject_unknown_keys(payload,
    array['kind', 'startDate', 'endDate', 'reason']);
  perform public._payload_text(payload, 'kind', 1, 32, true);
  perform public._payload_text(payload, 'startDate', 1, 10, true);
  perform public._payload_text(payload, 'endDate', 1, 10, true);
  perform public._payload_text(payload, 'reason', 1, 500, true);
  kind := case payload ->> 'kind'
    when 'shiftSwap' then 'SHIFT_SWAP' when 'SHIFT_SWAP' then 'SHIFT_SWAP'
    when 'leave' then 'LEAVE' when 'LEAVE' then 'LEAVE' end;
  if kind is null then
    return jsonb_build_object(
      'ok', false, 'error', 'Pick leave or shift swap.');
  end if;
  if payload ->> 'startDate' !~ '^\d{4}-\d{2}-\d{2}$'
     or payload ->> 'endDate' !~ '^\d{4}-\d{2}-\d{2}$' then
    return jsonb_build_object('ok', false, 'error', 'Enter valid dates.');
  end if;
  if payload ->> 'endDate' < payload ->> 'startDate' then
    return jsonb_build_object('ok', false,
      'error', 'The end date cannot be before the start date.');
  end if;
  reason := btrim(payload ->> 'reason');
  if reason = '' then
    return jsonb_build_object(
      'ok', false, 'error', 'Add a reason for the request.');
  end if;
  if me.legacy_user_id is null then
    raise exception 'Leave requests need a linked team account.'
      using errcode = '22023';
  end if;
  -- Serialize own overlap check + insert.
  perform pg_advisory_xact_lock(
    hashtext('carepaws:leave:' || me.legacy_user_id));
  if exists (select 1 from public."LeaveRequest" l
              where l."memberId" = me.legacy_user_id
                and l.status in ('PENDING', 'APPROVED')
                and l."startDate" <= payload ->> 'endDate'
                and l."endDate" >= payload ->> 'startDate') then
    return jsonb_build_object('ok', false, 'error',
      'That overlaps one of your pending or approved requests.');
  end if;
  insert into public."LeaveRequest"
    (id, "memberId", "memberName", kind, "startDate", "endDate",
     reason, status, "createdAt", "updatedAt")
  values
    (public._new_id(), me.legacy_user_id, me.name,
     kind::public."LeaveKind", payload ->> 'startDate',
     payload ->> 'endDate', reason, 'PENDING',
     public._now_utc(), public._now_utc())
  returning * into created;
  span := case when created."endDate" = created."startDate"
               then created."startDate"
               else created."startDate" || ' to ' || created."endDate"
          end;
  kind_label := case kind when 'LEAVE' then 'Leave'
                          else 'Shift swap' end;
  perform public.audit_write('Leave request filed', me.name,
    kind_label || ' · ' || span || ' · ' || reason);
  perform public.notify_emit(jsonb_build_object(
    'kind', 'TEAM',
    'title', kind_label || ' request pending',
    'body', me.name || ' — ' || span || '. ' || reason,
    'href', '/admin/leave', 'actorId', me.legacy_user_id,
    'recipientRole', 'ADMIN',
    'sourceRef', 'leave:' || created.id, 'event', 'leave-pending',
    'dedupeKey', 'team:leave-pending:' || created.id));
  return jsonb_build_object(
    'ok', true, 'request', public._leave_json(created));
end $$;

-- Withdraw own still-pending request (undo of create); other people's
-- requests read as unknown (IDOR).
create or replace function public.delete_leave_request(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles; r public."LeaveRequest";
begin
  perform public._require_cap('myWork');
  me := public._actor();
  select l.* into r from public."LeaveRequest" l
   where l.id = p_id for update;
  if r.id is null or r."memberId" is distinct from me.legacy_user_id then
    return jsonb_build_object(
      'ok', false, 'error', 'Unknown request ' || p_id || '.');
  end if;
  if r.status <> 'PENDING' then
    return jsonb_build_object('ok', false, 'error',
      'That request was already decided and cannot be withdrawn.');
  end if;
  delete from public."LeaveRequest" where id = p_id;
  perform public.audit_write('Leave request withdrawn', me.name,
    case r.kind when 'LEAVE' then 'Leave' else 'Shift swap' end
    || ' · ' || r."startDate" || ' — withdrawn by ' || me.name || '.');
  perform public.notify_retract(jsonb_build_object(
    'dedupeKey', 'team:leave-pending:' || p_id));
  return jsonb_build_object('ok', true, 'id', p_id);
end $$;

create or replace function public.decide_leave_request(
  p_id text, payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  r public."LeaveRequest";
  decision text;
  updated public."LeaveRequest";
  span text;
  kind_label text;
begin
  perform public._require_cap('teamManage');
  me := public._actor();
  perform public._reject_unknown_keys(payload, array['decision']);
  decision := public._payload_text(payload, 'decision', 1, 32, true);
  select l.* into r from public."LeaveRequest" l
   where l.id = p_id for update;
  if r.id is null then
    return jsonb_build_object(
      'ok', false, 'error', 'Unknown request ' || p_id || '.');
  end if;
  if r.status <> 'PENDING' then
    return jsonb_build_object(
      'ok', false, 'error', 'That request was already decided.');
  end if;
  if decision not in ('approved', 'declined') then
    return jsonb_build_object('ok', false,
      'error', 'The decision must be approved or declined.');
  end if;
  update public."LeaveRequest" set
    status = case when decision = 'approved'
                  then 'APPROVED'::public."LeaveStatus"
                  else 'DECLINED'::public."LeaveStatus" end,
    "decidedBy" = me.name, "decidedAt" = public._now_utc(),
    "updatedAt" = public._now_utc()
  where id = p_id returning * into updated;
  span := case when r."endDate" = r."startDate" then r."startDate"
               else r."startDate" || ' to ' || r."endDate" end;
  kind_label := case r.kind when 'LEAVE' then 'Leave'
                            else 'Shift swap' end;
  perform public.audit_write(
    case when decision = 'approved' then 'Leave request approved'
         else 'Leave request declined' end,
    r."memberName",
    kind_label || ' · ' || span || ' · ' || r.reason);
  perform public.notify_retract(jsonb_build_object(
    'dedupeKey', 'team:leave-pending:' || p_id));
  perform public.notify_emit(jsonb_build_object(
    'kind', 'TEAM',
    'title', kind_label || ' request ' || decision,
    'body', r."memberName" || ' — ' || span || '. '
            || case when decision = 'approved' then 'Approved'
                    else 'Declined' end
            || ' by ' || me.name || '.',
    'href', '/team', 'actorId', me.legacy_user_id,
    'recipientUserId', r."memberId",
    'sourceRef', 'leave:' || p_id, 'event', 'leave-decision',
    'dedupeKey', 'team:leave-decision:' || p_id));
  return jsonb_build_object(
    'ok', true, 'request', public._leave_json(updated));
end $$;

create or replace function public.restore_leave_request(p_id text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  me public.profiles;
  r public."LeaveRequest";
  updated public."LeaveRequest";
  kind_label text;
begin
  perform public._require_cap('teamManage');
  me := public._actor();
  select l.* into r from public."LeaveRequest" l
   where l.id = p_id for update;
  if r.id is null then
    return jsonb_build_object(
      'ok', false, 'error', 'Unknown request ' || p_id || '.');
  end if;
  if r.status = 'PENDING' then
    return jsonb_build_object(
      'ok', false, 'error', 'That request is already pending.');
  end if;
  update public."LeaveRequest" set
    status = 'PENDING', "decidedBy" = null, "decidedAt" = null,
    "updatedAt" = public._now_utc()
  where id = p_id returning * into updated;
  kind_label := case r.kind when 'LEAVE' then 'Leave'
                            else 'Shift swap' end;
  perform public.audit_write('Leave request reopened', r."memberName",
    kind_label || ' · ' || r."startDate"
    || ' — decision reverted to pending.');
  perform public.notify_retract(jsonb_build_object(
    'dedupeKey', 'team:leave-decision:' || p_id));
  perform public.notify_emit(jsonb_build_object(
    'kind', 'TEAM',
    'title', kind_label || ' request pending',
    'body', r."memberName" || ' — ' || r."startDate"
            || case when r."endDate" = r."startDate" then ''
                    else ' to ' || r."endDate" end
            || '. Decision reverted; needs a new decision.',
    'href', '/admin/leave', 'actorId', me.legacy_user_id,
    'recipientRole', 'ADMIN',
    'sourceRef', 'leave:' || p_id, 'event', 'leave-pending',
    'dedupeKey', 'team:leave-pending:' || p_id));
  return jsonb_build_object(
    'ok', true, 'request', public._leave_json(updated));
end $$;

-- ===========================================================================
-- Branches (settingsClinic) + CSV export gate (auditLog)
-- ===========================================================================

create or replace function public._update_branch(
  me public.profiles, p_id text, payload jsonb, p_restore boolean)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  b public."Branch";
  v_phone text;
  v_hours text;
  updated public."Branch";
begin
  perform public._reject_unknown_keys(payload, array['phone', 'hours']);
  perform public._payload_text(payload, 'phone', 0, 60, true);
  perform public._payload_text(payload, 'hours', 0, 200, true);
  select x.* into b from public."Branch" x where x.id = p_id for update;
  if b.id is null then
    return jsonb_build_object(
      'ok', false, 'error', 'Unknown branch ' || p_id || '.');
  end if;
  v_phone := btrim(payload ->> 'phone');
  v_hours := btrim(payload ->> 'hours');
  if v_phone = '' then
    return jsonb_build_object(
      'ok', false, 'error', 'Enter the branch phone number.');
  end if;
  if v_hours = '' then
    return jsonb_build_object(
      'ok', false, 'error', 'Enter the branch hours.');
  end if;
  update public."Branch"
     set phone = v_phone, hours = v_hours, "updatedAt" = public._now_utc()
   where id = p_id returning * into updated;
  perform public.audit_write(
    case when p_restore then 'Branch edit reverted'
         else 'Updated branch' end,
    b.name,
    case when p_restore then 'Restored ' || v_phone || ' / ' || v_hours || '.'
         else b.phone || ' / ' || b.hours || ' → '
              || v_phone || ' / ' || v_hours end);
  return jsonb_build_object(
    'ok', true, 'branch', public._branch_json(updated));
end $$;
revoke all on function public._update_branch(
  public.profiles, text, jsonb, boolean) from public, anon, authenticated;

create or replace function public.update_branch(
  p_id text, payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles;
begin
  perform public._require_cap('settingsClinic');
  me := public._actor();
  return public._update_branch(me, p_id, payload, false);
end $$;

create or replace function public.restore_branch(
  p_id text, payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare me public.profiles;
begin
  perform public._require_cap('settingsClinic');
  me := public._actor();
  return public._update_branch(me, p_id, payload, true);
end $$;

-- CSV exports are read-side; this is the auditLog capability probe the
-- NestJS path made via GET /admin/audit-log?limit=1.
create or replace function public.audit_log_access()
returns boolean language plpgsql stable security definer
set search_path = public, pg_temp
as $$
begin
  perform public._require_cap('auditLog');
  perform public._actor();
  return true;
end $$;

-- ===========================================================================
-- Grants: anon/public revoked, authenticated granted (54 RPCs)
-- ===========================================================================

revoke all on function public.create_order(jsonb) from public, anon;
revoke all on function public.record_order_payment(text, jsonb) from public, anon;
revoke all on function public.unrecord_order_payment(text) from public, anon;
revoke all on function public.delete_order(text) from public, anon;
revoke all on function public.advance_order(text) from public, anon;
revoke all on function public.step_back_order(text) from public, anon;
revoke all on function public.verify_pickup_code(text, jsonb) from public, anon;
revoke all on function public.undo_pickup_order(text) from public, anon;
revoke all on function public.cancel_order(text) from public, anon;
revoke all on function public.undo_cancel_order(text) from public, anon;
revoke all on function public.add_product(jsonb) from public, anon;
revoke all on function public.update_product(text, jsonb) from public, anon;
revoke all on function public.adjust_stock(text, jsonb) from public, anon;
revoke all on function public.delete_product(text) from public, anon;
revoke all on function public.sign_off_product(text, jsonb) from public, anon;
revoke all on function public.undo_sign_off_product(text) from public, anon;
revoke all on function public.create_purchase_order(jsonb) from public, anon;
revoke all on function public.send_purchase_order(text) from public, anon;
revoke all on function public.unsend_purchase_order(text) from public, anon;
revoke all on function public.mark_purchase_order_received(text) from public, anon;
revoke all on function public.unmark_purchase_order_received(text) from public, anon;
revoke all on function public.delete_purchase_order(text) from public, anon;
revoke all on function public.restore_purchase_order(jsonb) from public, anon;
revoke all on function public.create_supplier(jsonb) from public, anon;
revoke all on function public.update_supplier(text, jsonb) from public, anon;
revoke all on function public.deactivate_supplier(text) from public, anon;
revoke all on function public.create_service(jsonb) from public, anon;
revoke all on function public.update_service(text, jsonb) from public, anon;
revoke all on function public.deactivate_service(text) from public, anon;
revoke all on function public.mark_invoice_paid(text, jsonb) from public, anon;
revoke all on function public.unmark_invoice_paid(text) from public, anon;
revoke all on function public.close_day() from public, anon;
revoke all on function public.reopen_day() from public, anon;
revoke all on function public.update_notification_pref(jsonb) from public, anon;
revoke all on function public.reset_notification_prefs() from public, anon;
revoke all on function public.restore_notification_prefs(jsonb) from public, anon;
revoke all on function public.update_clinic_profile(jsonb) from public, anon;
revoke all on function public.update_booking_prefs(jsonb) from public, anon;
revoke all on function public.update_clinic_notification(jsonb) from public, anon;
revoke all on function public.update_own_profile(jsonb) from public, anon;
revoke all on function public.deactivate_staff_member(text) from public, anon;
revoke all on function public.reactivate_staff_member(text) from public, anon;
revoke all on function public.update_staff_clinical_role(text, jsonb) from public, anon;
revoke all on function public.create_invite_record(jsonb) from public, anon;
revoke all on function public.resend_invite(text) from public, anon;
revoke all on function public.revoke_invite(text) from public, anon;
revoke all on function public.save_permissions(jsonb) from public, anon;
revoke all on function public.create_leave_request(jsonb) from public, anon;
revoke all on function public.delete_leave_request(text) from public, anon;
revoke all on function public.decide_leave_request(text, jsonb) from public, anon;
revoke all on function public.restore_leave_request(text) from public, anon;
revoke all on function public.update_branch(text, jsonb) from public, anon;
revoke all on function public.restore_branch(text, jsonb) from public, anon;
revoke all on function public.audit_log_access() from public, anon;

grant execute on function public.create_order(jsonb) to authenticated;
grant execute on function public.record_order_payment(text, jsonb) to authenticated;
grant execute on function public.unrecord_order_payment(text) to authenticated;
grant execute on function public.delete_order(text) to authenticated;
grant execute on function public.advance_order(text) to authenticated;
grant execute on function public.step_back_order(text) to authenticated;
grant execute on function public.verify_pickup_code(text, jsonb) to authenticated;
grant execute on function public.undo_pickup_order(text) to authenticated;
grant execute on function public.cancel_order(text) to authenticated;
grant execute on function public.undo_cancel_order(text) to authenticated;
grant execute on function public.add_product(jsonb) to authenticated;
grant execute on function public.update_product(text, jsonb) to authenticated;
grant execute on function public.adjust_stock(text, jsonb) to authenticated;
grant execute on function public.delete_product(text) to authenticated;
grant execute on function public.sign_off_product(text, jsonb) to authenticated;
grant execute on function public.undo_sign_off_product(text) to authenticated;
grant execute on function public.create_purchase_order(jsonb) to authenticated;
grant execute on function public.send_purchase_order(text) to authenticated;
grant execute on function public.unsend_purchase_order(text) to authenticated;
grant execute on function public.mark_purchase_order_received(text) to authenticated;
grant execute on function public.unmark_purchase_order_received(text) to authenticated;
grant execute on function public.delete_purchase_order(text) to authenticated;
grant execute on function public.restore_purchase_order(jsonb) to authenticated;
grant execute on function public.create_supplier(jsonb) to authenticated;
grant execute on function public.update_supplier(text, jsonb) to authenticated;
grant execute on function public.deactivate_supplier(text) to authenticated;
grant execute on function public.create_service(jsonb) to authenticated;
grant execute on function public.update_service(text, jsonb) to authenticated;
grant execute on function public.deactivate_service(text) to authenticated;
grant execute on function public.mark_invoice_paid(text, jsonb) to authenticated;
grant execute on function public.unmark_invoice_paid(text) to authenticated;
grant execute on function public.close_day() to authenticated;
grant execute on function public.reopen_day() to authenticated;
grant execute on function public.update_notification_pref(jsonb) to authenticated;
grant execute on function public.reset_notification_prefs() to authenticated;
grant execute on function public.restore_notification_prefs(jsonb) to authenticated;
grant execute on function public.update_clinic_profile(jsonb) to authenticated;
grant execute on function public.update_booking_prefs(jsonb) to authenticated;
grant execute on function public.update_clinic_notification(jsonb) to authenticated;
grant execute on function public.update_own_profile(jsonb) to authenticated;
grant execute on function public.deactivate_staff_member(text) to authenticated;
grant execute on function public.reactivate_staff_member(text) to authenticated;
grant execute on function public.update_staff_clinical_role(text, jsonb) to authenticated;
grant execute on function public.create_invite_record(jsonb) to authenticated;
grant execute on function public.resend_invite(text) to authenticated;
grant execute on function public.revoke_invite(text) to authenticated;
grant execute on function public.save_permissions(jsonb) to authenticated;
grant execute on function public.create_leave_request(jsonb) to authenticated;
grant execute on function public.delete_leave_request(text) to authenticated;
grant execute on function public.decide_leave_request(text, jsonb) to authenticated;
grant execute on function public.restore_leave_request(text) to authenticated;
grant execute on function public.update_branch(text, jsonb) to authenticated;
grant execute on function public.restore_branch(text, jsonb) to authenticated;
grant execute on function public.audit_log_access() to authenticated;

commit;
