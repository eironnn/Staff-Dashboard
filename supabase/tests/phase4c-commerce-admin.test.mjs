// Phase 4 Slice C commerce/admin proof harness — real Postgres via PGlite.
// Applies Prisma migrations + Supabase phase 1/2/3/4a/4b/4c migrations,
// seeds one profile per role (+ deactivated/invited), asserts the
// commerce/admin write RPCs against NestJS parity: order lifecycle +
// stock-at-pickup + promo claim/release + cancel/refund admin-only,
// inventory/PO stock movements, supplier/service admin CRUD, billing
// lifetimeSpend exactly-once, prefs/settings/profile, team protection
// (Super Admin / exactly-one Admin), invite hashed-token lifecycle,
// permission replace + critical guard, leave overlap/IDOR, branches,
// CSV gate, audit/notification rows, anon denial.
// Run: node supabase/tests/phase4c-commerce-admin.test.mjs
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const db = new PGlite();
let pass = 0, fail = 0;
const ok = (cond, label) => { if (cond) pass++; else { fail++; console.log('FAIL', label); } };

await db.exec(`
  create schema auth;
  create table auth.users (id uuid primary key, email text);
  create or replace function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
  create role anon; create role authenticated; create role service_role bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
`);
const migDir = join(root, 'backend/prisma/migrations');
for (const d of readdirSync(migDir).sort()) {
  if (d.endsWith('.toml')) continue;
  await db.exec(readFileSync(join(migDir, d, 'migration.sql'), 'utf8'));
}
for (const f of readdirSync(join(root, 'supabase/migrations')).sort()) {
  await db.exec(readFileSync(join(root, 'supabase/migrations', f), 'utf8'));
}
ok(true, 'all migrations incl. phase4c apply');

const U = {
  super: '11111111-1111-1111-1111-111111111111',
  admin: '22222222-2222-2222-2222-222222222222',
  doctor: '33333333-3333-3333-3333-333333333333',
  groomer: '44444444-4444-4444-4444-444444444444',
  assistant: '55555555-5555-5555-5555-555555555555',
  dead: '77777777-7777-7777-7777-777777777777',
};

await db.exec(`
  insert into auth.users values
    ('${U.super}','superadmin@example.com'),('${U.admin}','joanne@carepaws.test'),
    ('${U.doctor}','rafael@carepaws.test'),('${U.groomer}','miguel@carepaws.test'),
    ('${U.assistant}','assist@carepaws.test'),('${U.dead}','gone@carepaws.test');
  insert into public."User" (id,email,"passwordHash",name,role,"clinicalRole",status,"createdAt","updatedAt") values
    ('legacy-super','superadmin@example.com','x','Super Admin','SUPER_ADMIN',null,'ACTIVE',now(),now()),
    ('legacy-admin','joanne@carepaws.test','x','Joanne','ADMIN',null,'ACTIVE',now(),now()),
    ('legacy-doctor','rafael@carepaws.test','x','Rafael','DOCTOR','VET','ACTIVE',now(),now()),
    ('legacy-assistant','assist@carepaws.test','x','Bea','STAFF_GROOMER','VET_ASSISTANT','ACTIVE',now(),now()),
    ('legacy-groomer','miguel@carepaws.test','x','Miguel','STAFF_GROOMER','GROOMER','ACTIVE',now(),now()),
    ('legacy-invited','ana@carepaws.test','x','Ana Reyes','STAFF_GROOMER','GROOMER','INVITED',now(),now()),
    ('legacy-dead','gone@carepaws.test','x','Gone','STAFF_GROOMER','GROOMER','DEACTIVATED',now(),now());
  insert into public.profiles (id,email,name,access_role,clinical_role,status,legacy_user_id) values
    ('${U.super}','superadmin@example.com','Super Admin','SUPER_ADMIN',null,'ACTIVE','legacy-super'),
    ('${U.admin}','joanne@carepaws.test','Joanne','ADMIN',null,'ACTIVE','legacy-admin'),
    ('${U.doctor}','rafael@carepaws.test','Rafael','DOCTOR','vet','ACTIVE','legacy-doctor'),
    ('${U.groomer}','miguel@carepaws.test','Miguel','STAFF_GROOMER','groomer','ACTIVE','legacy-groomer'),
    ('${U.assistant}','assist@carepaws.test','Bea','STAFF_GROOMER','staff','ACTIVE','legacy-assistant'),
    ('${U.dead}','gone@carepaws.test','Gone','STAFF_GROOMER','groomer','DEACTIVATED','legacy-dead');
  insert into public."Client" (id,name,phone,"phoneDigits",email,"lifetimeSpend","createdAt","updatedAt") values
    ('c1','Maria','0917 111 2222','09171112222','maria@x.test',1000,now(),now()),
    ('c2','Jose','0918','0918','jose@x.test',0,now(),now());
  insert into public."Pet" (id,name,species,breed,sex,"birthDate","weightKg","petCode","ownerId","ownerName","createdAt","updatedAt") values
    ('p1','Biscuit','DOG','Aspen','M',now(),5,'PET-1','c1','Maria',now(),now());
  insert into public."ClinicSettings" (id,"clinicName","createdAt","updatedAt")
    values ('current','CarePaws Veterinary Clinic',now(),now());
  insert into public."Product" (id,name,"priceCentavos",stock,restricted,need,category,"createdAt","updatedAt") values
    ('prod-food','Dog Food 3kg',55000,10,false,'Food','food',now(),now()),
    ('prod-shampoo','Pet Shampoo',19950,8,false,'Grooming','shampoo & grooming',now(),now()),
    ('prod-med','Antibiotic',80000,5,true,'Medicine','vaccines',now(),now()),
    ('prod-toy','Chew Toy',15000,0,false,'Toys','toys',now(),now());
  insert into public."Supplier" (id,name,contact,phone,email,active,"createdAt","updatedAt") values
    ('sup1','PetSupply Co','Dana','0917 555 0101','dana@petsupply.test',true,now(),now()),
    ('sup-off','Old Supplier','Omar','0917 555 0102','omar@old.test',false,now(),now());
  insert into public."SupplierProduct" values ('sup1','prod-food');
  insert into public."PromoCode" (id,code,label,detail,active,"discountType","discountValue","usageLimit","remainingUses","createdAt","updatedAt") values
    ('promo1','SAVE10','10% off','10% off orders',true,'PERCENT',10,2,2,now(),now()),
    ('promo2','FLAT50','P50 off','P50 off',true,'FIXED',5000,null,null,now(),now()),
    ('promo-used','GONE','used up','used up',true,'PERCENT',10,1,0,now(),now()),
    ('promo-off','OFF','inactive','inactive',false,'PERCENT',10,null,null,now(),now());
  insert into public."Invoice" (id,"ownerId","petName","ownerName","visitDate",description,amount,status,"dueAt","createdAt","updatedAt") values
    ('inv1','c1','Biscuit','Maria','2026-12-20','Vet Consultation',850,'UNPAID',now()+interval '7 days',now(),now()),
    ('inv-paid-old','c1','Biscuit','Maria','2026-11-01','Vaccination',500,'PAID',now()-interval '30 days',now(),now()),
    ('inv-ownerless',null,'Biscuit','Maria','2026-12-21','Grooming',1450,'UNPAID',now()+interval '7 days',now(),now());
  update public."Invoice" set "paidAt"=now()-interval '29 days', method='CASH' where id='inv-paid-old';
  insert into public."Branch" (id,name,address,phone,hours,"sortOrder","createdAt","updatedAt") values
    ('br1','Main Branch','Greenhills','+63 2 8712 4409','Mon-Sat 9-6',1,now(),now());
  insert into public."RefreshToken" (id,"userId","tokenHash","familyId","expiresAt","createdAt")
    values ('rt1','legacy-groomer','hash1','fam1',now()+interval '7 days',now());
`);

async function as(role, uid, sql, params = []) {
  await db.exec(`set role ${role}; set test.uid = '${uid ?? ''}';`);
  try { const r = await db.query(sql, params); return { rows: r.rows }; }
  catch (e) { return { error: e.message }; }
  finally { await db.exec(`reset role; set test.uid = '';`); }
}
const call = async (uid, expr, params = []) => {
  const r = await as('authenticated', uid, `select ${expr} as r`, params);
  return r.error ? { error: r.error } : { value: r.rows[0].r };
};
const J = (o) => JSON.stringify(o);
const q = async (sql, params = []) => (await db.query(sql, params)).rows;
const one = async (sql, params = []) => (await q(sql, params))[0];
const count = async (sql, params = []) => Number((await one(sql, params)).n);
const auditCount = (action) =>
  count(`select count(*) n from public."AuditEntry" where action=$1`, [action]);
const notif = (dedupe) =>
  one(`select * from public."ClinicNotification" where "dedupeKey"=$1`, [dedupe]);
const stockOf = async (id) =>
  (await one(`select stock from public."Product" where id=$1`, [id])).stock;
const spendOf = async (id) =>
  (await one(`select "lifetimeSpend" s from public."Client" where id=$1`, [id])).s;

// ------------------------------------------------------------- anon/helpers
const RPCS = [
  `public.create_order('{}'::jsonb)`, `public.record_order_payment('x','{}'::jsonb)`,
  `public.unrecord_order_payment('x')`, `public.delete_order('x')`,
  `public.advance_order('x')`, `public.step_back_order('x')`,
  `public.verify_pickup_code('x','{}'::jsonb)`, `public.undo_pickup_order('x')`,
  `public.cancel_order('x')`, `public.undo_cancel_order('x')`,
  `public.add_product('{}'::jsonb)`, `public.update_product('x','{}'::jsonb)`,
  `public.adjust_stock('x','{}'::jsonb)`, `public.delete_product('x')`,
  `public.sign_off_product('x','{}'::jsonb)`, `public.undo_sign_off_product('x')`,
  `public.create_purchase_order('{}'::jsonb)`, `public.send_purchase_order('x')`,
  `public.unsend_purchase_order('x')`, `public.mark_purchase_order_received('x')`,
  `public.unmark_purchase_order_received('x')`, `public.delete_purchase_order('x')`,
  `public.restore_purchase_order('{}'::jsonb)`,
  `public.create_supplier('{}'::jsonb)`, `public.update_supplier('x','{}'::jsonb)`,
  `public.deactivate_supplier('x')`,
  `public.create_service('{}'::jsonb)`, `public.update_service('x','{}'::jsonb)`,
  `public.deactivate_service('x')`,
  `public.mark_invoice_paid('x','{}'::jsonb)`, `public.unmark_invoice_paid('x')`,
  `public.close_day()`, `public.reopen_day()`,
  `public.update_notification_pref('{}'::jsonb)`,
  `public.reset_notification_prefs()`,
  `public.restore_notification_prefs('{}'::jsonb)`,
  `public.update_clinic_profile('{}'::jsonb)`,
  `public.update_booking_prefs('{}'::jsonb)`,
  `public.update_clinic_notification('{}'::jsonb)`,
  `public.update_own_profile('{}'::jsonb)`,
  `public.deactivate_staff_member('x')`, `public.reactivate_staff_member('x')`,
  `public.update_staff_clinical_role('x','{}'::jsonb)`,
  `public.create_invite_record('{}'::jsonb)`, `public.resend_invite('x')`,
  `public.revoke_invite('x')`, `public.save_permissions('{}'::jsonb)`,
  `public.create_leave_request('{}'::jsonb)`,
  `public.delete_leave_request('x')`,
  `public.decide_leave_request('x','{}'::jsonb)`,
  `public.restore_leave_request('x')`,
  `public.update_branch('x','{}'::jsonb)`,
  `public.restore_branch('x','{}'::jsonb)`,
  `public.audit_log_access()`,
];
ok(RPCS.length === 54, '54 public RPCs listed');
for (const expr of RPCS) {
  const r = await as('anon', null, `select ${expr}`);
  ok(!!r.error, `anon denied: ${expr.split('(')[0]}`);
}
for (const expr of [
  `public._order_must_find('x')`, `public._promo_claim_order('SAVE10',100)`,
  `public._check_stock_crossing('x','y',1,0,'z')`,
  `public._billing_summary()`, `public._hash_token('x')`,
  `public._save_own_prefs((select p from public.profiles p limit 1),'{}'::jsonb)`,
]) {
  const r = await as('authenticated', U.admin, `select ${expr}`);
  ok(!!r.error, `helper internal: ${expr.split('(')[0]}`);
}
{
  const r = await call(U.dead, 'public.create_order($1::jsonb)',
    [J({ lines: [{ productId: 'prod-food', qty: 1 }] })]);
  ok(!!r.error, 'deactivated denied order create');
}

// ------------------------------------------------------------------- orders
let orderId; let pickupCode;
{
  // Server prices, merged lines, stock checked not deducted.
  let r = await call(U.groomer, 'public.create_order($1::jsonb)', [J({
    clientId: 'c1',
    lines: [
      { productId: 'prod-food', qty: 1 },
      { productId: 'prod-food', qty: 1 },
      { productId: 'prod-shampoo', qty: 2 },
    ],
  })]);
  ok(!r.error, `order create ok (${r.error ?? ''})`);
  const o = r.value.order;
  orderId = o.id; pickupCode = o.pickupCode;
  ok(o.status === 'PENDING_PAYMENT', 'order starts pending payment');
  ok(/^PC-\d{4}$/.test(o.pickupCode), 'pickup code PC-XXXX');
  ok(o.lines.length === 2, 'duplicate lines merged');
  ok(o.subtotalCentavos === 2 * 55000 + 2 * 19950, 'server subtotal centavos');
  ok(o.totalCentavos === o.subtotalCentavos && o.discountCentavos === 0,
    'payable total stored');
  ok((await stockOf('prod-food')) === 10, 'stock not deducted at create');
  ok(await notif(`order:${orderId}:awaiting-payment`), 'awaiting-payment notif');
  ok((await auditCount('Created order')) === 1, 'audit created order');

  // Client price/total rejected by whitelist; bounds; unknown ids.
  r = await call(U.groomer, 'public.create_order($1::jsonb)', [J({
    lines: [{ productId: 'prod-food', qty: 1, unitPrice: 1 }],
  })]);
  ok(/should not exist/.test(r.error ?? ''), 'client line price rejected');
  r = await call(U.groomer, 'public.create_order($1::jsonb)', [J({
    totalCentavos: 1, lines: [{ productId: 'prod-food', qty: 1 }],
  })]);
  ok(/should not exist/.test(r.error ?? ''), 'client total rejected');
  r = await call(U.groomer, 'public.create_order($1::jsonb)', [J({
    lines: [{ productId: 'prod-food', qty: 0 }],
  })]);
  ok(!!r.error, 'qty 0 rejected');
  r = await call(U.groomer, 'public.create_order($1::jsonb)', [J({
    lines: [{ productId: 'prod-food', qty: 1001 }],
  })]);
  ok(!!r.error, 'qty 1001 rejected');
  r = await call(U.groomer, 'public.create_order($1::jsonb)', [J({
    lines: [{ productId: 'prod-food', qty: 11 }],
  })]);
  ok(/Only 10/.test(r.error ?? ''), 'over-stock rejected');
  r = await call(U.groomer, 'public.create_order($1::jsonb)', [J({
    lines: [{ productId: 'ghost', qty: 1 }],
  })]);
  ok(/Unknown product/.test(r.error ?? ''), 'unknown product rejected');
  r = await call(U.groomer, 'public.create_order($1::jsonb)', [J({
    clientId: 'ghost', lines: [{ productId: 'prod-food', qty: 1 }],
  })]);
  ok(/Unknown client/.test(r.error ?? ''), 'unknown client rejected');
  r = await call(U.groomer, 'public.create_order($1::jsonb)', [J({
    lines: [{ productId: 'prod-med', qty: 1 }],
  })]);
  ok(/vet sign-off/.test(r.error ?? ''), 'restricted without sign-off rejected');
  r = await call(U.groomer, 'public.create_order($1::jsonb)', [J({ lines: [] })]);
  ok(!!r.error, 'empty lines rejected');

  // Unpaid cannot advance / verify pickup.
  r = await call(U.groomer, 'public.advance_order($1)', [orderId]);
  ok(/cannot advance/.test(r.error ?? ''), 'unpaid cannot advance');
  r = await call(U.groomer, 'public.verify_pickup_code($1,$2::jsonb)',
    [orderId, J({ code: pickupCode })]);
  ok(/Record payment before pickup/.test(r.error ?? ''), 'unpaid pickup refused');

  // Payment: method allowlist, lifetimeSpend NOT moved by shop orders.
  r = await call(U.groomer, 'public.record_order_payment($1,$2::jsonb)',
    [orderId, J({ method: 'bitcoin' })]);
  ok(/Pick a payment method/.test(r.error ?? ''), 'bad method rejected');
  const spendBefore = await spendOf('c1');
  r = await call(U.groomer, 'public.record_order_payment($1,$2::jsonb)',
    [orderId, J({ method: 'gcash' })]);
  ok(!r.error && r.value.order.status === 'PAID' && r.value.order.method === 'GCash'
    && !!r.value.order.paidAt, 'payment recorded GCash label');
  ok((await spendOf('c1')) === spendBefore, 'shop order does not move lifetimeSpend');
  ok(!(await notif(`order:${orderId}:awaiting-payment`)), 'awaiting notif retracted');
  ok(await notif(`order:${orderId}:paid`), 'paid notif emitted');
  r = await call(U.groomer, 'public.record_order_payment($1,$2::jsonb)',
    [orderId, J({ method: 'cash' })]);
  ok(/cannot take payment/.test(r.error ?? ''), 'double payment rejected');
  r = await call(U.groomer, 'public.delete_order($1)', [orderId]);
  ok(/cannot be deleted/.test(r.error ?? ''), 'paid order delete refused');

  // Unrecord + re-record (undo path).
  r = await call(U.groomer, 'public.unrecord_order_payment($1)', [orderId]);
  ok(r.value.order.status === 'PENDING_PAYMENT' && !r.value.order.paidAt,
    'unrecord payment');
  r = await call(U.groomer, 'public.unrecord_order_payment($1)', [orderId]);
  ok(/no recorded payment/.test(r.error ?? ''), 'double unrecord rejected');
  r = await call(U.groomer, 'public.record_order_payment($1,$2::jsonb)',
    [orderId, J({ method: 'Cash' })]);
  ok(r.value?.order.method === 'Cash', `re-record Cash label (${r.error ?? ''})`);

  // Advance PAID->PREPARING->READY (gate on), step back, ready again.
  r = await call(U.groomer, 'public.advance_order($1)', [orderId]);
  ok(r.value.order.status === 'PREPARING' && r.value.deducted.length === 0,
    'advance to preparing, no deduction');
  ok(await notif(`order:${orderId}:preparing`), 'preparing notif');
  r = await call(U.groomer, 'public.advance_order($1)', [orderId]);
  ok(r.value.order.status === 'READY_FOR_PICKUP', 'advance to ready');
  ok(!(await notif(`order:${orderId}:preparing`)), 'preparing retracted at ready');
  ok(await notif(`order:${orderId}:ready`), 'ready notif (gate on)');
  r = await call(U.groomer, 'public.step_back_order($1)', [orderId]);
  ok(r.value.order.status === 'PREPARING', 'step back to preparing');
  ok(!(await notif(`order:${orderId}:ready`)), 'ready retracted on step back');
  ok(await notif(`order:${orderId}:preparing`), 'preparing re-emitted');
  r = await call(U.groomer, 'public.advance_order($1)', [orderId]);
  ok(r.value.order.status === 'READY_FOR_PICKUP', 'ready again');

  // Wrong pickup code refused; right code (any case) picks up + deducts.
  r = await call(U.groomer, 'public.verify_pickup_code($1,$2::jsonb)',
    [orderId, J({ code: 'PC-0000' === pickupCode ? 'PC-1111' : 'PC-0000' })]);
  ok(/does not match/.test(r.error ?? ''), 'wrong pickup code refused');
  r = await call(U.groomer, 'public.verify_pickup_code($1,$2::jsonb)',
    [orderId, J({ code: pickupCode.toLowerCase() })]);
  ok(r.value.order.status === 'PICKED_UP', 'pickup verified');
  ok(r.value.deducted.length === 2 && r.value.skipped.length === 0,
    'deducted reported');
  ok((await stockOf('prod-food')) === 8, 'food stock deducted at pickup');
  ok((await stockOf('prod-shampoo')) === 6, 'shampoo stock deducted');
  ok(await notif('inventory:prod-shampoo:low'), 'low-stock crossing notif');
  ok(await notif(`order:${orderId}:picked-up`), 'picked-up notif');
  r = await call(U.groomer, 'public.step_back_order($1)', [orderId]);
  ok(/undoPickupOrder/.test(r.error ?? ''), 'picked-up step-back refused');
  r = await call(U.groomer, 'public.advance_order($1)', [orderId]);
  ok(/cannot advance/.test(r.error ?? ''), 'picked-up advance refused');

  // Undo pickup restocks full qty + restores pre-pickup status.
  r = await call(U.groomer, 'public.undo_pickup_order($1)', [orderId]);
  ok(r.value.order.status === 'READY_FOR_PICKUP', 'undo pickup restores ready');
  ok((await stockOf('prod-food')) === 10
    && (await stockOf('prod-shampoo')) === 8, 'undo pickup restocks');
  ok(!(await notif(`order:${orderId}:picked-up`)), 'picked-up notif retracted');
  ok(await notif(`order:${orderId}:ready`), 'ready re-emitted after undo pickup');
  r = await call(U.groomer, 'public.undo_pickup_order($1)', [orderId]);
  ok(/not picked up/.test(r.error ?? ''), 'double undo pickup refused');

  // Advance into pickup (the other completion path).
  r = await call(U.groomer, 'public.advance_order($1)', [orderId]);
  ok(r.value.order.status === 'PICKED_UP'
    && (await stockOf('prod-food')) === 8, 'advance into pickup deducts');
}

// ------------------------------------------------------- promo + cancel
{
  // Promo order: exact centavo discount, claim decrements remainingUses.
  let r = await call(U.doctor, 'public.create_order($1::jsonb)', [J({
    clientId: 'c2', promoCode: ' save10 ',
    lines: [{ productId: 'prod-shampoo', qty: 1 }],
  })]);
  ok(!r.error, `promo order ok (${r.error ?? ''})`);
  const promoOrder = r.value.order;
  ok(promoOrder.discountCentavos === 1995, 'percent discount floors centavos');
  ok(promoOrder.totalCentavos === 19950 - 1995, 'payable after promo');
  ok(promoOrder.promoCode === 'SAVE10', 'promo code snapshot uppercase');
  ok((await one(`select "remainingUses" n from public."PromoCode" where id='promo1'`)).n === 1,
    'promo use claimed');
  ok((await count(`select count(*) n from public."PromoRedemption" where "orderId"=$1`,
    [promoOrder.id])) === 1, 'redemption row written');

  // Invalid / used-up / inactive codes reject the whole order.
  for (const [code, label] of [
    ['NOPE', 'invalid promo rejected'],
    ['GONE', 'used-up promo rejected'],
    ['OFF', 'inactive promo rejected'],
  ]) {
    const before = await count(`select count(*) n from public."Order"`);
    r = await call(U.doctor, 'public.create_order($1::jsonb)', [J({
      promoCode: code, lines: [{ productId: 'prod-food', qty: 1 }],
    })]);
    ok(!!r.error, label);
    ok((await count(`select count(*) n from public."Order"`)) === before,
      `${label}: no order created`);
  }

  // Delete-undo of unpaid promo order releases the use exactly once.
  r = await call(U.doctor, 'public.delete_order($1)', [promoOrder.id]);
  ok(r.value.ok === true, 'delete unpaid promo order');
  ok((await one(`select "remainingUses" n from public."PromoCode" where id='promo1'`)).n === 2,
    'promo use released on delete-undo');
  ok((await count(`select count(*) n from public."PromoRedemption" where "orderId"=$1`,
    [promoOrder.id])) === 0, 'redemption removed');
  ok(!(await notif(`order:${promoOrder.id}:awaiting-payment`)),
    'awaiting notif retracted on delete');

  // Fixed promo caps at total.
  r = await call(U.doctor, 'public.create_order($1::jsonb)', [J({
    promoCode: 'FLAT50', lines: [{ productId: 'prod-toy', qty: 1 }],
  })]);
  ok(!!r.error && /Only 0/.test(r.error), 'out-of-stock line rejected before promo');
  await db.exec(`update public."Product" set stock=2 where id='prod-toy'`);
  r = await call(U.doctor, 'public.create_order($1::jsonb)', [J({
    promoCode: 'FLAT50', lines: [{ productId: 'prod-toy', qty: 1 }],
  })]);
  ok(r.value.order.discountCentavos === 5000
    && r.value.order.totalCentavos === 10000, 'fixed promo discount');
  const flatOrder = r.value.order.id;

  // Cancel: doctor/groomer denied (ordersCancelRefund admin-only).
  for (const uid of [U.doctor, U.groomer]) {
    r = await call(uid, 'public.cancel_order($1)', [flatOrder]);
    ok(/forbidden/.test(r.error ?? ''), 'non-admin cancel denied');
    r = await call(uid, 'public.undo_cancel_order($1)', [flatOrder]);
    ok(/forbidden/.test(r.error ?? ''), 'non-admin undo-cancel denied');
  }
  // Cancelling unpaid: no refund, promo use stays consumed.
  r = await call(U.admin, 'public.cancel_order($1)', [flatOrder]);
  ok(r.value.order.status === 'CANCELLED' && r.value.refund === null,
    'unpaid cancel posts no refund');
  ok(await notif(`order:${flatOrder}:cancelled`), 'cancelled notif');
  r = await call(U.admin, 'public.cancel_order($1)', [flatOrder]);
  ok(/cannot be cancelled/.test(r.error ?? ''), 'double cancel refused');
  r = await call(U.admin, 'public.undo_cancel_order($1)', [flatOrder]);
  ok(r.value.ok === true && r.value.order.status === 'PENDING_PAYMENT',
    'undo cancel restores unpaid');
  ok(!(await notif(`order:${flatOrder}:cancelled`)), 'cancelled notif retracted');
  r = await call(U.admin, 'public.undo_cancel_order($1)', [flatOrder]);
  ok(r.value.ok === false, 'undo-cancel non-cancelled ok:false');
  r = await call(U.admin, 'public.undo_cancel_order($1)', ['ghost']);
  ok(r.value.ok === false, 'undo-cancel unknown ok:false');
  // Clean up flat order via delete-undo (unlimited promo: no counter move).
  r = await call(U.admin, 'public.delete_order($1)', [flatOrder]);
  ok(r.value.ok === true, 'delete flat promo order');

  // Picked-up cancel = return: refund payable + restock; undo reverses.
  const foodBefore = await stockOf('prod-food');
  r = await call(U.admin, 'public.cancel_order($1)', [orderId]);
  ok(r.value.refund && r.value.refund.amountCentavos === 2 * 55000 + 2 * 19950,
    'refund = payable total centavos');
  ok(r.value.refund.amount === (2 * 55000 + 2 * 19950) / 100,
    'refund pesos field');
  ok((await stockOf('prod-food')) === foodBefore + 2,
    'picked-up cancel restocks');
  const refundId = r.value.refund.id;
  r = await call(U.super, 'public.undo_cancel_order($1)', [orderId]);
  ok(r.value.ok === true && r.value.order.status === 'PICKED_UP'
    && r.value.refundId === refundId, 'undo cancel restores picked-up');
  ok((await stockOf('prod-food')) === foodBefore,
    'undo cancel re-deducts restock');
  ok((await count(`select count(*) n from public."Refund" where id=$1`,
    [refundId])) === 0, 'refund removed on undo cancel');
  ok((await auditCount('Cancelled order')) >= 2
    && (await auditCount('Undid order cancel')) >= 2, 'cancel audit rows');
}

// ------------------------------------------------------------- inventory
{
  let r = await call(U.groomer, 'public.add_product($1::jsonb)', [J({
    name: '  Salmon Treats ', need: 'Food', price: 120.50, stock: 4,
    expiry: '2027-06-01',
  })]);
  ok(r.value.ok === true, 'add product ok');
  const added = r.value.product;
  ok(added.name === 'Salmon Treats' && added.priceCentavos === 12050
    && added.price === 120.5 && added.category === 'food',
    'product centavos + category resolution');
  ok(r.value.batch && r.value.batch.qty === 4
    && /^B-20270601-/.test(r.value.batch.batchCode), 'first batch created');
  ok(await notif(`inventory:${added.id}:low`), 'low stock notif on add (4)');
  // Validation contract.
  for (const [body, label] of [
    [{ name: ' ', need: 'Food', price: 1, stock: 1 }, 'blank name ok:false'],
    [{ name: 'X', need: ' ', price: 1, stock: 1 }, 'blank need ok:false'],
    [{ name: 'X', need: 'Food', price: 1.005, stock: 1 }, 'sub-centavo price ok:false'],
    [{ name: 'X', need: 'Food', price: 1, stock: 1, expiry: '06/01/2027' }, 'bad expiry ok:false'],
  ]) {
    r = await call(U.groomer, 'public.add_product($1::jsonb)', [J(body)]);
    ok(r.value.ok === false, label);
  }
  r = await call(U.groomer, 'public.add_product($1::jsonb)', [J({
    name: 'X', need: 'Food', price: -1, stock: 1,
  })]);
  ok(!!r.error, 'negative price DTO bound');
  r = await call(U.groomer, 'public.add_product($1::jsonb)', [J({
    name: 'X', need: 'Food', price: 1, stock: 1.5,
  })]);
  ok(!!r.error, 'fractional stock rejected');

  // Update + adjust (floor 0, appliedDelta) + crossing retract.
  r = await call(U.groomer, 'public.update_product($1,$2::jsonb)',
    [added.id, J({ price: 130, stock: 20 })]);
  ok(r.value.ok && r.value.product.priceCentavos === 13000
    && r.value.product.stock === 20, 'update product');
  ok(!(await notif(`inventory:${added.id}:low`)), 'low notif retracted when ok');
  r = await call(U.groomer, 'public.update_product($1,$2::jsonb)',
    ['ghost', J({ price: 1 })]);
  ok(r.value.ok === false, 'update unknown product ok:false');
  r = await call(U.groomer, 'public.adjust_stock($1,$2::jsonb)',
    [added.id, J({ delta: -25 })]);
  ok(r.value.ok && r.value.product.stock === 0
    && r.value.appliedDelta === -20, 'adjust floors at 0 with appliedDelta');
  ok(await notif(`inventory:${added.id}:out`), 'out-of-stock notif');
  r = await call(U.groomer, 'public.adjust_stock($1,$2::jsonb)',
    [added.id, J({ delta: 0.5 })]);
  ok(r.value.ok === false, 'fractional delta ok:false');
  r = await call(U.groomer, 'public.adjust_stock($1,$2::jsonb)',
    [added.id, J({ delta: 20 })]);
  ok(r.value.appliedDelta === 20 && r.value.product.stock === 20,
    'adjust back up (undo of clamped delta)');
  ok(!(await notif(`inventory:${added.id}:out`)), 'out notif retracted');

  // Delete: referenced refused, unreferenced ok.
  r = await call(U.groomer, 'public.delete_product($1)', ['prod-food']);
  ok(r.value.ok === false && /existing orders/.test(r.value.error),
    'delete referenced product refused');
  r = await call(U.groomer, 'public.delete_product($1)', [added.id]);
  ok(r.value.ok === true, 'delete unreferenced product');
  ok((await count(`select count(*) n from public."ProductBatch" where "productId"=$1`,
    [added.id])) === 0, 'batches deleted with product');
  r = await call(U.groomer, 'public.delete_product($1)', [added.id]);
  ok(r.value.ok === false, 'delete unknown product ok:false');

  // Sign-off: groomer denied, signer must be vet, undo restores.
  r = await call(U.groomer, 'public.sign_off_product($1,$2::jsonb)',
    ['prod-med', J({ staffId: 'legacy-doctor' })]);
  ok(/forbidden/.test(r.error ?? ''), 'groomer sign-off denied');
  r = await call(U.doctor, 'public.sign_off_product($1,$2::jsonb)',
    ['prod-med', J({ staffId: 'legacy-assistant' })]);
  ok(/must come from a vet/.test(r.error ?? ''), 'non-vet signer refused');
  r = await call(U.doctor, 'public.sign_off_product($1,$2::jsonb)',
    ['prod-food', J({ staffId: 'legacy-doctor' })]);
  ok(/not restricted/.test(r.error ?? ''), 'unrestricted sign-off refused');
  r = await call(U.admin, 'public.sign_off_product($1,$2::jsonb)',
    ['prod-med', J({ staffId: 'legacy-doctor' })]);
  ok(r.value.signoff && r.value.signoff.by === 'legacy-doctor',
    'admin caller + vet signer ok');
  // Now sellable.
  r = await call(U.groomer, 'public.create_order($1::jsonb)', [J({
    lines: [{ productId: 'prod-med', qty: 1 }],
  })]);
  ok(!r.error, 'signed-off restricted product sellable');
  const medOrder = r.value.order.id;
  await call(U.groomer, 'public.delete_order($1)', [medOrder]);
  r = await call(U.doctor, 'public.undo_sign_off_product($1)', ['prod-med']);
  ok(r.value.ok && r.value.product.signoff === null, 'undo sign-off');
  r = await call(U.doctor, 'public.undo_sign_off_product($1)', ['prod-med']);
  ok(r.value.ok === false, 'double undo sign-off ok:false');
  ok((await auditCount('Signed off product')) === 1, 'sign-off audit');
}

// -------------------------------------------------------- purchase orders
{
  let r = await call(U.groomer, 'public.create_purchase_order($1::jsonb)', [J({
    supplierId: 'sup1',
    lines: [
      { productId: 'prod-food', qty: 5, unitPrice: 400 },
      { productId: 'prod-shampoo', qty: 10, unitPrice: 120.25 },
    ],
  })]);
  ok(r.value.ok === true, 'create PO ok');
  const po = r.value.po;
  ok(po.status === 'DRAFT' && po.totalCentavos === 5 * 40000 + 10 * 12025,
    'PO draft + centavo total');
  for (const [body, label] of [
    [{ supplierId: 'ghost', lines: [{ productId: 'prod-food', qty: 1, unitPrice: 1 }] },
      'PO unknown supplier ok:false'],
    [{ supplierId: 'sup-off', lines: [{ productId: 'prod-food', qty: 1, unitPrice: 1 }] },
      'PO inactive supplier ok:false'],
    [{ supplierId: 'sup1', lines: [] }, 'PO empty lines ok:false'],
    [{ supplierId: 'sup1', lines: [{ productId: 'ghost', qty: 1, unitPrice: 1 }] },
      'PO unknown product ok:false'],
    [{ supplierId: 'sup1', lines: [{ productId: 'prod-food', qty: 0, unitPrice: 1 }] },
      'PO qty 0 ok:false'],
    [{ supplierId: 'sup1', lines: [{ productId: 'prod-food', qty: 1, unitPrice: 1.005 }] },
      'PO sub-centavo unit price ok:false'],
  ]) {
    r = await call(U.groomer, 'public.create_purchase_order($1::jsonb)', [J(body)]);
    ok(r.value.ok === false, label);
  }

  r = await call(U.groomer, 'public.mark_purchase_order_received($1)', [po.id]);
  ok(r.value.ok === false, 'receive draft refused');
  r = await call(U.groomer, 'public.send_purchase_order($1)', [po.id]);
  ok(r.value.ok && r.value.po.status === 'SENT', 'send PO');
  r = await call(U.groomer, 'public.send_purchase_order($1)', [po.id]);
  ok(r.value.ok === false, 'double send refused');
  r = await call(U.groomer, 'public.delete_purchase_order($1)', [po.id]);
  ok(r.value.ok === false && /unsend/.test(r.value.error),
    'delete sent PO refused');
  r = await call(U.groomer, 'public.unsend_purchase_order($1)', [po.id]);
  ok(r.value.ok && r.value.po.status === 'DRAFT', 'unsend PO');
  r = await call(U.groomer, 'public.unsend_purchase_order($1)', [po.id]);
  ok(r.value.ok === false, 'double unsend refused');
  await call(U.groomer, 'public.send_purchase_order($1)', [po.id]);

  const foodBefore = await stockOf('prod-food');
  const shampooBefore = await stockOf('prod-shampoo');
  r = await call(U.groomer, 'public.mark_purchase_order_received($1)', [po.id]);
  ok(r.value.ok && r.value.po.status === 'RECEIVED'
    && r.value.products.length === 2, 'receive PO');
  ok((await stockOf('prod-food')) === foodBefore + 5
    && (await stockOf('prod-shampoo')) === shampooBefore + 10,
    'receipt adds stock');
  r = await call(U.groomer, 'public.mark_purchase_order_received($1)', [po.id]);
  ok(r.value.ok === false, 'double receive refused');
  r = await call(U.groomer, 'public.delete_purchase_order($1)', [po.id]);
  ok(r.value.ok === false && /undo the receipt/.test(r.value.error),
    'delete received PO refused');
  r = await call(U.groomer, 'public.unmark_purchase_order_received($1)', [po.id]);
  ok(r.value.ok && r.value.po.status === 'SENT', 'unreceive PO');
  ok((await stockOf('prod-food')) === foodBefore
    && (await stockOf('prod-shampoo')) === shampooBefore,
    'unreceive subtracts stock');
  r = await call(U.groomer, 'public.unmark_purchase_order_received($1)', [po.id]);
  ok(r.value.ok === false, 'double unreceive refused');
  await call(U.groomer, 'public.unsend_purchase_order($1)', [po.id]);

  // Delete draft returns snapshot; restore re-inserts; duplicate refused.
  r = await call(U.groomer, 'public.delete_purchase_order($1)', [po.id]);
  ok(r.value.ok && r.value.po.id === po.id, 'delete draft PO snapshot');
  const snapshot = {
    id: po.id, supplierId: 'sup1', status: 'DRAFT',
    lines: r.value.po.lines.map((l) => ({
      productId: l.productId, qty: l.qty,
      unitPriceCentavos: l.unitPriceCentavos,
    })),
  };
  r = await call(U.groomer, 'public.restore_purchase_order($1::jsonb)',
    [J(snapshot)]);
  ok(r.value.ok && r.value.po.status === 'DRAFT'
    && r.value.po.totalCentavos === po.totalCentavos, 'restore PO');
  r = await call(U.groomer, 'public.restore_purchase_order($1::jsonb)',
    [J(snapshot)]);
  ok(r.value.ok === false, 'restore duplicate refused');
  r = await call(U.groomer, 'public.restore_purchase_order($1::jsonb)', [J({
    ...snapshot, id: 'po-other', status: 'SENT',
  })]);
  ok(r.value.ok === false, 'restore non-draft refused');
  ok((await auditCount('Received purchase order')) === 1
    && (await auditCount('Restored purchase order')) === 1, 'PO audit rows');
}

// ----------------------------------------------------- suppliers/services
{
  // Supplier writes admin-only (settingsClinic).
  let r = await call(U.doctor, 'public.create_supplier($1::jsonb)', [J({
    name: 'New Supplier', contact: 'Eve', phone: '0917 555 0199',
    email: 'eve@new.test', productIds: ['prod-food'],
  })]);
  ok(/forbidden/.test(r.error ?? ''), 'doctor supplier create denied');
  r = await call(U.admin, 'public.create_supplier($1::jsonb)', [J({
    name: 'New Supplier', contact: 'Eve', phone: '0917 555 0199',
    email: 'eve@new.test', productIds: ['prod-food', 'prod-food', 'prod-toy'],
  })]);
  ok(!r.error && r.value.productIds.length === 2,
    'admin creates supplier, links deduped');
  const supplierId = r.value.id;
  for (const [body, label] of [
    [{ name: 'X', contact: 'E', phone: '09175550199', email: 'e@x.test' },
      'supplier short name rejected'],
    [{ name: 'Ok Name', contact: ' ', phone: '09175550199', email: 'e@x.test' },
      'supplier blank contact rejected'],
    [{ name: 'Ok Name', contact: 'E', phone: '123', email: 'e@x.test' },
      'supplier short phone rejected'],
    [{ name: 'Ok Name', contact: 'E', phone: '09175550199', email: 'nope' },
      'supplier bad email rejected'],
    [{ name: 'Ok Name', contact: 'E', phone: '09175550199', email: 'e@x.test',
       productIds: ['ghost'] }, 'supplier unknown product rejected'],
  ]) {
    r = await call(U.admin, 'public.create_supplier($1::jsonb)', [J(body)]);
    ok(!!r.error, label);
  }
  r = await call(U.admin, 'public.update_supplier($1,$2::jsonb)',
    [supplierId, J({ productIds: ['prod-shampoo'] })]);
  ok(r.value.productIds.length === 1
    && r.value.productIds[0] === 'prod-shampoo', 'supplier links replaced');
  r = await call(U.admin, 'public.deactivate_supplier($1)', [supplierId]);
  ok(r.value.active === false, 'supplier soft-deactivated');
  r = await call(U.admin, 'public.deactivate_supplier($1)', [supplierId]);
  ok(r.value.active === false, 'supplier deactivate idempotent');
  r = await call(U.groomer, 'public.create_purchase_order($1::jsonb)', [J({
    supplierId, lines: [{ productId: 'prod-food', qty: 1, unitPrice: 1 }],
  })]);
  ok(r.value.ok === false, 'PO to deactivated supplier refused');
  r = await call(U.admin, 'public.update_supplier($1,$2::jsonb)',
    [supplierId, J({ active: true })]);
  ok(r.value.active === true, 'supplier reactivated (undo)');
  r = await call(U.admin, 'public.update_supplier($1,$2::jsonb)',
    ['ghost', J({ name: 'Ok Name' })]);
  ok(/Unknown supplier/.test(r.error ?? ''), 'update unknown supplier');

  // Services: admin-only, whole-peso centavos, duration bounds, sv-<hex>.
  r = await call(U.doctor, 'public.create_service($1::jsonb)', [J({
    name: 'Dental Check', durationMinutes: 30, priceCentavos: 60000,
    role: 'VET',
  })]);
  ok(/forbidden/.test(r.error ?? ''), 'doctor service create denied');
  r = await call(U.admin, 'public.create_service($1::jsonb)', [J({
    name: 'Dental Check', durationMinutes: 30, priceCentavos: 60000,
    role: 'vet',
  })]);
  ok(!r.error && /^sv-[0-9a-f]{8}$/.test(r.value.id)
    && r.value.price === 600 && r.value.serviceKind === 'CLINICAL'
    && r.value.active === true, 'service created sv-<hex>');
  const serviceId = r.value.id;
  for (const [body, label] of [
    [{ name: 'Dental Check', durationMinutes: 30, priceCentavos: 100, role: 'VET' },
      'duplicate service name rejected'],
    [{ name: 'dental check', durationMinutes: 30, priceCentavos: 100, role: 'VET' },
      'duplicate service name case-insensitive'],
    [{ name: 'X', durationMinutes: 30, priceCentavos: 100, role: 'VET' },
      'short service name rejected'],
    [{ name: 'Ok Service', durationMinutes: 4, priceCentavos: 100, role: 'VET' },
      'duration below 5 rejected'],
    [{ name: 'Ok Service', durationMinutes: 481, priceCentavos: 100, role: 'VET' },
      'duration above 480 rejected'],
    [{ name: 'Ok Service', durationMinutes: 30, priceCentavos: 10050, role: 'VET' },
      'non-whole-peso price rejected'],
    [{ name: 'Ok Service', durationMinutes: 30, priceCentavos: -100, role: 'VET' },
      'negative price rejected'],
    [{ name: 'Ok Service', durationMinutes: 30, priceCentavos: 100, role: 'ADMIN' },
      'bad service role rejected'],
  ]) {
    r = await call(U.admin, 'public.create_service($1::jsonb)', [J(body)]);
    ok(!!r.error, label);
  }
  r = await call(U.admin, 'public.update_service($1,$2::jsonb)',
    [serviceId, J({ priceCentavos: 65000, durationMinutes: 45 })]);
  ok(r.value?.price === 650 && r.value.durationMinutes === 45,
    'service updated');
  r = await call(U.admin, 'public.update_service($1,$2::jsonb)',
    [serviceId, J({})]);
  ok(/Nothing to update/.test(r.error ?? ''), 'empty service update rejected');
  r = await call(U.admin, 'public.deactivate_service($1)', [serviceId]);
  ok(r.value.active === false, 'service soft-deactivated');
  r = await call(U.admin, 'public.deactivate_service($1)', [serviceId]);
  ok(r.value.active === false, 'service deactivate idempotent');
  r = await call(U.admin, 'public.update_service($1,$2::jsonb)',
    [serviceId, J({ active: true })]);
  ok(r.value.active === true, 'service reactivated (undo)');
  ok((await auditCount('Created service')) === 1
    && (await auditCount('Deactivated service')) === 1, 'service audit rows');
}

// ---------------------------------------------------------------- billing
{
  // Staff denied billing entirely.
  let r = await call(U.groomer, 'public.mark_invoice_paid($1,$2::jsonb)',
    ['inv1', J({ method: 'cash' })]);
  ok(/forbidden/.test(r.error ?? ''), 'groomer mark paid denied');
  r = await call(U.groomer, 'public.close_day()');
  ok(/forbidden/.test(r.error ?? ''), 'groomer close day denied');

  r = await call(U.doctor, 'public.mark_invoice_paid($1,$2::jsonb)',
    ['inv1', J({ method: 'bitcoin' })]);
  ok(r.value.ok === false, 'bad invoice method ok:false');
  const spendBefore = await spendOf('c1');
  r = await call(U.doctor, 'public.mark_invoice_paid($1,$2::jsonb)',
    ['inv1', J({ method: 'gcash' })]);
  ok(r.value.ok && r.value.invoice.status === 'PAID'
    && r.value.invoice.method === 'GCASH'
    && r.value.invoice.amountCentavos === 85000
    && !!r.value.invoice.spendCountedAt, 'invoice marked paid');
  ok((await spendOf('c1')) === spendBefore + 850,
    'lifetimeSpend incremented exactly once');
  r = await call(U.doctor, 'public.mark_invoice_paid($1,$2::jsonb)',
    ['inv1', J({ method: 'cash' })]);
  ok(r.value.ok === false && /already paid/.test(r.value.error),
    'already-paid rejected');
  ok((await spendOf('c1')) === spendBefore + 850,
    'counter not double-counted');
  r = await call(U.doctor, 'public.unmark_invoice_paid($1)', ['inv1']);
  ok(r.value.status === 'UNPAID' && !r.value.spendCountedAt,
    'unmark paid');
  ok((await spendOf('c1')) === spendBefore, 'counter subtracted on unmark');
  r = await call(U.doctor, 'public.unmark_invoice_paid($1)', ['inv1']);
  ok(/not paid/.test(r.error ?? ''), 'double unmark rejected');

  // Pre-maintenance paid invoice: unmark never moves the counter.
  r = await call(U.admin, 'public.unmark_invoice_paid($1)', ['inv-paid-old']);
  ok(r.value.status === 'UNPAID', 'unmark seed-paid invoice');
  ok((await spendOf('c1')) === spendBefore,
    'seed-paid unmark leaves counter');
  // Re-mark it (now counted), then unmark subtracts.
  await call(U.admin, 'public.mark_invoice_paid($1,$2::jsonb)',
    ['inv-paid-old', J({})]);
  ok((await spendOf('c1')) === spendBefore + 500,
    're-mark counts with default cash');
  await call(U.admin, 'public.unmark_invoice_paid($1)', ['inv-paid-old']);
  ok((await spendOf('c1')) === spendBefore, 're-mark unmark subtracts');

  // Ownerless invoice resolves client via waiting entry chain.
  await db.exec(`
    insert into public."Appointment" (id,"petId","serviceId","serviceName","serviceKind","staffId",start,"durationMinutes",status,price,"createdAt","updatedAt")
      values ('a-bill','p1','sv4','Full Grooming','GROOMING','legacy-groomer',now(),120,'COMPLETED',1450,now(),now());
    insert into public."WaitingEntry" (id,"appointmentId","queueNumber",stage,"invoiceId","createdAt","updatedAt")
      values ('w-bill','a-bill',99,'DONE','inv-ownerless',now(),now());
  `);
  r = await call(U.admin, 'public.mark_invoice_paid($1,$2::jsonb)',
    ['inv-ownerless', J({ method: 'card' })]);
  ok(r.value.ok && r.value.invoice.ownerId === 'c1',
    'owner resolved via waiting entry');
  ok((await spendOf('c1')) === spendBefore + 1450,
    'resolved owner counter incremented');
  await call(U.admin, 'public.unmark_invoice_paid($1)', ['inv-ownerless']);

  // Day close/reopen parity + summary.
  r = await call(U.admin, 'public.reopen_day()');
  ok(r.value.ok === false, 'reopen open day ok:false');
  r = await call(U.admin, 'public.close_day()');
  ok(r.value.ok && r.value.dayClose.by === 'Joanne'
    && typeof r.value.summary.outstanding === 'number'
    && r.value.summary.invoiceCount === 3, 'close day with summary');
  r = await call(U.admin, 'public.close_day()');
  ok(r.value.ok === false, 'double close ok:false');
  r = await call(U.admin, 'public.reopen_day()');
  ok(r.value.ok === true, 'reopen day');
  ok((await auditCount('Marked invoice paid')) >= 3
    && (await auditCount('Closed the day')) === 1, 'billing audit rows');
}

// ------------------------------------------------- prefs/settings/profile
{
  let r = await call(U.groomer, 'public.update_notification_pref($1::jsonb)',
    [J({ kind: 'order', value: false })]);
  ok(r.value.order === false && r.value.booking === true,
    'pref updated, others default on');
  ok((await one(`select "notificationPrefs" p from public."User" where id='legacy-groomer'`))
    .p.order === false, 'pref persisted on legacy user');
  ok((await one(`select notification_prefs p from public.profiles where id=$1`,
    [U.groomer])).p.order === false, 'pref dual-written to profile');
  r = await call(U.groomer, 'public.update_notification_pref($1::jsonb)',
    [J({ kind: 'sms', value: true })]);
  ok(/Unknown notification type/.test(r.error ?? ''), 'unknown pref kind');
  const allTrue = {
    booking: true, triage: true, inbox: true, order: true,
    inventory: true, reminder: true, announcement: true, team: true,
  };
  r = await call(U.groomer, 'public.restore_notification_prefs($1::jsonb)',
    [J({ ...allTrue, team: false })]);
  ok(r.value.team === false && r.value.order === true, 'prefs restored');
  r = await call(U.groomer, 'public.restore_notification_prefs($1::jsonb)',
    [J({ booking: true })]);
  ok(/Invalid preference/.test(r.error ?? ''), 'partial restore rejected');
  r = await call(U.groomer, 'public.reset_notification_prefs()');
  ok(Object.values(r.value).every((v) => v === true), 'prefs reset');

  // Clinic settings admin-only.
  r = await call(U.doctor, 'public.update_clinic_profile($1::jsonb)',
    [J({ name: 'Nope' })]);
  ok(/forbidden/.test(r.error ?? ''), 'doctor clinic profile denied');
  r = await call(U.admin, 'public.update_clinic_profile($1::jsonb)',
    [J({ phone: '+63 2 8000 1111' })]);
  ok(r.value.clinic.phone === '+63 2 8000 1111'
    && r.value.clinic.name === 'CarePaws Veterinary Clinic',
    'clinic profile updated, rest preserved');
  r = await call(U.admin, 'public.update_booking_prefs($1::jsonb)',
    [J({ slotMinutes: 15, reminderLeadHours: 48 })]);
  ok(r.value.booking.slotMinutes === 15
    && r.value.booking.reminderLeadHours === 48, 'booking prefs updated');
  r = await call(U.admin, 'public.update_booking_prefs($1::jsonb)',
    [J({ slotMinutes: 4 })]);
  ok(!!r.error, 'slotMinutes below bound rejected');
  r = await call(U.admin, 'public.update_booking_prefs($1::jsonb)',
    [J({ reminderLeadHours: 721 })]);
  ok(!!r.error, 'reminderLeadHours above bound rejected');
  r = await call(U.admin, 'public.update_clinic_notification($1::jsonb)',
    [J({ key: 'pickupReady', value: false })]);
  ok(r.value.notifications.pickupReady === false, 'pickupReady toggle off');
  // Ready notification now gated off.
  r = await call(U.groomer, 'public.create_order($1::jsonb)', [J({
    lines: [{ productId: 'prod-toy', qty: 1 }],
  })]);
  const gatedOrder = r.value.order.id;
  await call(U.groomer, 'public.record_order_payment($1,$2::jsonb)',
    [gatedOrder, J({ method: 'cash' })]);
  await call(U.groomer, 'public.advance_order($1)', [gatedOrder]);
  await call(U.groomer, 'public.advance_order($1)', [gatedOrder]);
  ok(!(await notif(`order:${gatedOrder}:ready`)),
    'ready notif gated off by clinic toggle');
  await call(U.admin, 'public.update_clinic_notification($1::jsonb)',
    [J({ key: 'pickupReady', value: true })]);
  r = await call(U.admin, 'public.update_clinic_notification($1::jsonb)',
    [J({ key: 'sms', value: true })]);
  ok(!!r.error, 'unknown notification toggle rejected');

  // Own profile + appearance (own row only).
  r = await call(U.groomer, 'public.update_own_profile($1::jsonb)',
    [J({ appearance: 'dark' })]);
  ok(r.value.appearance === 'dark' && r.value.name === 'Miguel',
    'appearance-only update');
  ok((await one(`select appearance a from public."User" where id='legacy-groomer'`)).a === 'DARK',
    'appearance on legacy user');
  ok((await one(`select appearance a from public.profiles where id=$1`,
    [U.groomer])).a === 'dark', 'appearance on profile');
  r = await call(U.groomer, 'public.update_own_profile($1::jsonb)', [J({
    name: 'Miguel Santos', email: 'miguel.santos@carepaws.test',
    phone: '0917 222 3333',
  })]);
  ok(r.value.name === 'Miguel Santos'
    && r.value.email === 'miguel.santos@carepaws.test'
    && r.value.appearance === 'dark', 'profile updated, appearance kept');
  ok((await one(`select email e from public.profiles where id=$1`,
    [U.groomer])).e === 'miguel.santos@carepaws.test',
    'profile email dual-written');
  r = await call(U.groomer, 'public.update_own_profile($1::jsonb)',
    [J({ email: 'joanne@carepaws.test', phone: '0917' })]);
  ok(/already in use/.test(r.error ?? ''), 'email clash rejected');
  r = await call(U.groomer, 'public.update_own_profile($1::jsonb)',
    [J({ name: ' ', phone: '0917' })]);
  ok(/Enter your name/.test(r.error ?? ''), 'blank name rejected');
  r = await call(U.groomer, 'public.update_own_profile($1::jsonb)',
    [J({ id: 'legacy-admin', name: 'Hacked' })]);
  ok(/should not exist/.test(r.error ?? ''), 'client-sent id rejected (IDOR)');
  ok((await auditCount('Updated own profile')) === 1
    && (await auditCount('Updated appearance')) === 1, 'profile audit rows');
}

// ------------------------------------------------------------------- team
{
  // Non-admin denied team management.
  let r = await call(U.doctor, 'public.deactivate_staff_member($1)',
    ['legacy-groomer']);
  ok(/forbidden/.test(r.error ?? ''), 'doctor deactivate denied');
  // Super Admin protected from everyone, incl. themselves + admin.
  r = await call(U.admin, 'public.deactivate_staff_member($1)', ['legacy-super']);
  ok(/super admin account cannot be deactivated/.test(r.error ?? ''),
    'admin cannot deactivate super admin');
  r = await call(U.super, 'public.deactivate_staff_member($1)', ['legacy-super']);
  ok(/cannot be deactivated/.test(r.error ?? ''),
    'super admin cannot deactivate self');
  // Single Admin manageable only by Super Admin.
  r = await call(U.admin, 'public.deactivate_staff_member($1)', ['legacy-admin']);
  ok(/only be deactivated by the super admin/.test(r.error ?? ''),
    'admin cannot deactivate admin');
  r = await call(U.admin, 'public.update_staff_clinical_role($1,$2::jsonb)',
    ['legacy-admin', J({ role: 'vet' })]);
  ok(/only be changed by the super admin/.test(r.error ?? ''),
    'admin cannot change admin clinical role');
  r = await call(U.super, 'public.update_staff_clinical_role($1,$2::jsonb)',
    ['legacy-super', J({ role: 'vet' })]);
  ok(/cannot be changed here/.test(r.error ?? ''),
    'super admin clinical role protected');

  // Deactivate groomer: dual-write + refresh tokens revoked + notif.
  r = await call(U.admin, 'public.deactivate_staff_member($1)',
    ['legacy-groomer']);
  ok(r.value.status === 'DEACTIVATED' && !!r.value.deactivatedAt,
    'groomer deactivated');
  ok((await one(`select status s from public.profiles where id=$1`,
    [U.groomer])).s === 'DEACTIVATED', 'profile deactivated (can() denies)');
  ok((await one(`select "revokedAt" r from public."RefreshToken" where id='rt1'`)).r !== null,
    'refresh tokens revoked');
  ok((await count(`select count(*) n from public."ClinicNotification"
                    where event='member-deactivated'
                      and "sourceRef"='user:legacy-groomer'`)) === 1,
    'deactivated team notif');
  r = await call(U.groomer, 'public.create_order($1::jsonb)', [J({
    lines: [{ productId: 'prod-food', qty: 1 }],
  })]);
  ok(!!r.error, 'deactivated groomer denied writes');
  r = await call(U.admin, 'public.deactivate_staff_member($1)',
    ['legacy-groomer']);
  ok(/already deactivated/.test(r.error ?? ''), 'double deactivate refused');
  r = await call(U.admin, 'public.deactivate_staff_member($1)',
    ['legacy-invited']);
  ok(/revoke the invite instead/.test(r.error ?? ''),
    'invited deactivate refused');
  r = await call(U.admin, 'public.reactivate_staff_member($1)',
    ['legacy-invited']);
  ok(/resend the invite link instead/.test(r.error ?? ''),
    'invited reactivate refused');
  r = await call(U.admin, 'public.reactivate_staff_member($1)',
    ['legacy-groomer']);
  ok(r.value.status === 'ACTIVE' && !r.value.deactivatedAt,
    'groomer reactivated');
  ok((await one(`select status s from public.profiles where id=$1`,
    [U.groomer])).s === 'ACTIVE', 'profile reactivated');
  r = await call(U.admin, 'public.reactivate_staff_member($1)',
    ['legacy-groomer']);
  ok(/already active/.test(r.error ?? ''), 'double reactivate refused');
  r = await call(U.admin, 'public.deactivate_staff_member($1)', ['ghost']);
  ok(/not found/.test(r.error ?? ''), 'deactivate unknown refused');

  // Clinical role change dual-writes + undo via prev role.
  r = await call(U.admin, 'public.update_staff_clinical_role($1,$2::jsonb)',
    ['legacy-assistant', J({ role: 'groomer' })]);
  ok(r.value.clinicalRole === 'GROOMER'
    && r.value.previousClinicalRole === 'VET_ASSISTANT',
    'clinical role updated with previous');
  ok((await one(`select clinical_role c from public.profiles where id=$1`,
    [U.assistant])).c === 'groomer', 'profile clinical role dual-written');
  r = await call(U.admin, 'public.update_staff_clinical_role($1,$2::jsonb)',
    ['legacy-assistant', J({ role: 'vetAssistant' })]);
  ok(r.value.clinicalRole === 'VET_ASSISTANT', 'clinical role restored');
  r = await call(U.admin, 'public.update_staff_clinical_role($1,$2::jsonb)',
    ['legacy-assistant', J({ role: 'admin' })]);
  ok(!!r.error, 'clinical role admin rejected');
  ok((await auditCount('Updated clinical role')) === 2,
    'clinical role audit rows');

  // Super Admin manages the single Admin (deactivate + reactivate).
  r = await call(U.super, 'public.deactivate_staff_member($1)',
    ['legacy-admin']);
  ok(r.value.status === 'DEACTIVATED', 'super deactivates admin');
  r = await call(U.super, 'public.reactivate_staff_member($1)',
    ['legacy-admin']);
  ok(r.value.status === 'ACTIVE', 'super reactivates admin');
}

// ----------------------------------------------------------------- invite
{
  let r = await call(U.doctor, 'public.create_invite_record($1::jsonb)', [J({
    name: 'New Vet', email: 'newvet@carepaws.test', accessRole: 'vet',
  })]);
  ok(/forbidden/.test(r.error ?? ''), 'doctor invite denied');
  for (const [body, label] of [
    [{ name: 'Bad', email: 'bad@x.test', accessRole: 'admin' },
      'invite admin refused'],
    [{ name: 'Bad', email: 'bad@x.test', accessRole: 'superAdmin' },
      'invite super admin refused'],
    [{ name: 'Bad', email: 'bad@x.test', accessRole: 'vet',
       clinicalRole: 'groomer' }, 'vet+groomer combo refused'],
    [{ name: 'Bad', email: 'bad@x.test', accessRole: 'staffGroomer',
       clinicalRole: 'vet' }, 'staff+vet combo refused'],
    [{ name: ' ', email: 'bad@x.test', accessRole: 'vet' },
      'invite blank name refused'],
    [{ name: 'Bad', email: 'nope', accessRole: 'vet' },
      'invite bad email refused'],
    [{ name: 'Dup', email: 'joanne@carepaws.test', accessRole: 'vet' },
      'invite duplicate email refused'],
  ]) {
    r = await call(U.admin, 'public.create_invite_record($1::jsonb)', [J(body)]);
    ok(!!r.error, label);
  }
  r = await call(U.admin, 'public.create_invite_record($1::jsonb)', [J({
    name: 'Krizza Yanzon', email: 'Krizza@CarePaws.test',
    accessRole: 'staffGroomer', clinicalRole: 'groomer',
  })]);
  ok(!r.error && r.value.status === 'INVITED'
    && r.value.role === 'STAFF_GROOMER'
    && r.value.clinicalRole === 'GROOMER'
    && r.value.email === 'krizza@carepaws.test'
    && r.value.initials === 'KY', 'invite record created');
  const inviteId = r.value.id;
  const token1 = r.value.inviteToken;
  ok(/^[0-9a-f]{64}$/.test(token1), 'invite token 64 hex returned once');
  const stored = await one(
    `select "inviteTokenHash" h, "inviteExpiresAt" e, "passwordHash" p
       from public."User" where id=$1`, [inviteId]);
  ok(stored.h !== token1 && /^[0-9a-f]{64}$/.test(stored.h),
    'only token hash stored');
  ok(stored.p.startsWith('!'), 'unusable password marker');
  ok(await notif(`team:invite:${inviteId}`), 'invite-pending notif');

  // Resend rotates hash; old token hash gone.
  r = await call(U.admin, 'public.resend_invite($1)', [inviteId]);
  ok(!r.error && r.value.inviteToken !== token1, 'resend rotates token');
  const stored2 = await one(
    `select "inviteTokenHash" h from public."User" where id=$1`, [inviteId]);
  ok(stored2.h !== stored.h, 'resend replaces stored hash');
  r = await call(U.admin, 'public.resend_invite($1)', ['legacy-admin']);
  ok(/cannot be invited or revoked/.test(r.error ?? ''),
    'resend admin refused');
  r = await call(U.admin, 'public.resend_invite($1)', ['legacy-doctor']);
  ok(/Only pending invites/.test(r.error ?? ''), 'resend active refused');

  // Revoke deletes the record + retracts notif (undo of invite).
  r = await call(U.admin, 'public.revoke_invite($1)', [inviteId]);
  ok(r.value.ok === true, 'revoke invite');
  ok((await count(`select count(*) n from public."User" where id=$1`,
    [inviteId])) === 0, 'invited user deleted');
  ok(!(await notif(`team:invite:${inviteId}`)), 'invite notif retracted');
  r = await call(U.admin, 'public.revoke_invite($1)', ['legacy-super']);
  ok(/cannot be invited or revoked/.test(r.error ?? ''),
    'revoke super admin refused');
  ok((await auditCount('Invited team member')) === 1
    && (await auditCount('Revoked invite (undo)')) === 1, 'invite audit rows');
}

// ------------------------------------------------------------- permissions
{
  let r = await call(U.doctor, 'public.save_permissions($1::jsonb)', [J({
    overrides: { billing: { vet: false } },
  })]);
  ok(/forbidden/.test(r.error ?? ''), 'doctor save permissions denied');
  r = await call(U.admin, 'public.save_permissions($1::jsonb)', [J({
    overrides: { nope: { vet: true } },
  })]);
  ok(/Unknown capability/.test(r.error ?? ''), 'unknown capability rejected');
  r = await call(U.admin, 'public.save_permissions($1::jsonb)', [J({
    overrides: { teamManage: { vet: true } },
  })]);
  ok(/not editable/.test(r.error ?? ''), 'locked admin cell rejected');
  r = await call(U.admin, 'public.save_permissions($1::jsonb)', [J({
    overrides: { triageConfirm: { staffGroomer: true } },
  })]);
  ok(/not editable/.test(r.error ?? ''), 'vet-only cell locked for staff');
  r = await call(U.admin, 'public.save_permissions($1::jsonb)', [J({
    overrides: { billing: { vet: 'yes' } },
  })]);
  ok(/Invalid value/.test(r.error ?? ''), 'non-boolean override rejected');
  // Critical last-holder: triageOverride doctor is sole holder by default.
  r = await call(U.admin, 'public.save_permissions($1::jsonb)', [J({
    overrides: { triageOverride: { vet: false } },
  })]);
  ok(/no role would keep/.test(r.error ?? ''), 'critical last-holder guard');

  r = await call(U.admin, 'public.save_permissions($1::jsonb)', [J({
    overrides: {
      billing: { vet: false },
      ordersCancelRefund: { staffGroomer: true },
    },
  })]);
  ok(!r.error && r.value.overrides.billing.DOCTOR === false
    && r.value.overrides.ordersCancelRefund.STAFF_GROOMER === true,
    'permissions saved (backend role keys)');
  ok((await count(`select count(*) n from public.permission_overrides`)) === 2,
    'permission_overrides rows replaced');
  const settingsJson = (await one(
    `select "permissionOverrides" p from public."ClinicSettings" where id='current'`)).p;
  ok(settingsJson.billing.DOCTOR === false,
    'ClinicSettings JSON dual-written (Nest rollback)');
  // can() honors the override live: doctor billing now denied,
  // groomer cancel now allowed.
  r = await call(U.doctor, 'public.mark_invoice_paid($1,$2::jsonb)',
    ['inv1', J({ method: 'cash' })]);
  ok(/forbidden/.test(r.error ?? ''), 'override denial enforced by can()');
  r = await call(U.groomer, 'public.undo_cancel_order($1)', ['ghost']);
  ok(r.value.ok === false, 'override grant enforced by can()');
  // Undo restores previous set.
  r = await call(U.admin, 'public.save_permissions($1::jsonb)', [J({
    overrides: {}, undo: true,
  })]);
  ok(!r.error && Object.keys(r.value.overrides).length === 0
    && r.value.previous.billing.DOCTOR === false, 'permissions undo');
  ok((await count(`select count(*) n from public.permission_overrides`)) === 0,
    'overrides cleared');
  r = await call(U.doctor, 'public.mark_invoice_paid($1,$2::jsonb)',
    ['inv1', J({ method: 'cash' })]);
  ok(r.value.ok === true, 'doctor billing restored after undo');
  await call(U.doctor, 'public.unmark_invoice_paid($1)', ['inv1']);
  ok((await auditCount('Updated role permissions')) === 1
    && (await auditCount('Undid permission change')) === 1,
    'permission audit rows');
}

// ------------------------------------------------------------------ leave
{
  let r = await call(U.groomer, 'public.create_leave_request($1::jsonb)', [J({
    kind: 'leave', startDate: '2027-01-10', endDate: '2027-01-12',
    reason: 'Family trip',
  })]);
  ok(r.value.ok && r.value.request.status === 'pending'
    && r.value.request.memberId === 'legacy-groomer'
    && r.value.request.kind === 'leave', 'leave filed own');
  const leaveId = r.value.request.id;
  ok(await notif(`team:leave-pending:${leaveId}`), 'leave-pending admin notif');
  r = await call(U.groomer, 'public.create_leave_request($1::jsonb)', [J({
    kind: 'shiftSwap', startDate: '2027-01-12', endDate: '2027-01-13',
    reason: 'Overlap',
  })]);
  ok(r.value.ok === false && /overlaps/.test(r.value.error),
    'overlapping own request refused');
  for (const [body, label] of [
    [{ kind: 'vacation', startDate: '2027-02-01', endDate: '2027-02-02', reason: 'x' },
      'bad leave kind ok:false'],
    [{ kind: 'leave', startDate: '2027-02-05', endDate: '2027-02-01', reason: 'x' },
      'end before start ok:false'],
    [{ kind: 'leave', startDate: '2027-03-01', endDate: '2027-03-02', reason: ' ' },
      'blank reason ok:false'],
    [{ kind: 'leave', startDate: '03/01/2027', endDate: '2027-03-02', reason: 'x' },
      'bad date shape ok:false'],
  ]) {
    r = await call(U.groomer, 'public.create_leave_request($1::jsonb)', [J(body)]);
    ok(r.value.ok === false, label);
  }
  // Filing for someone else impossible: memberId key rejected.
  r = await call(U.groomer, 'public.create_leave_request($1::jsonb)', [J({
    kind: 'leave', startDate: '2027-04-01', endDate: '2027-04-02',
    reason: 'x', memberId: 'legacy-doctor',
  })]);
  ok(/should not exist/.test(r.error ?? ''), 'client memberId rejected');

  // Withdraw: other people's = unknown (IDOR), own pending ok.
  r = await call(U.doctor, 'public.delete_leave_request($1)', [leaveId]);
  ok(r.value.ok === false && /Unknown request/.test(r.value.error),
    'withdraw other\'s request IDOR-refused');
  // Decide: groomer denied, admin approves, requester notified.
  r = await call(U.groomer, 'public.decide_leave_request($1,$2::jsonb)',
    [leaveId, J({ decision: 'approved' })]);
  ok(/forbidden/.test(r.error ?? ''), 'groomer decide denied');
  r = await call(U.admin, 'public.decide_leave_request($1,$2::jsonb)',
    [leaveId, J({ decision: 'maybe' })]);
  ok(r.value.ok === false, 'bad decision ok:false');
  r = await call(U.admin, 'public.decide_leave_request($1,$2::jsonb)',
    [leaveId, J({ decision: 'approved' })]);
  ok(r.value.ok && r.value.request.status === 'approved'
    && r.value.request.decidedBy === 'Joanne', 'leave approved');
  ok(!(await notif(`team:leave-pending:${leaveId}`)),
    'leave-pending retracted');
  const decision = await notif(`team:leave-decision:${leaveId}`);
  ok(decision && decision.recipientUserId === 'legacy-groomer',
    'leave decision addressed to requester');
  r = await call(U.admin, 'public.decide_leave_request($1,$2::jsonb)',
    [leaveId, J({ decision: 'declined' })]);
  ok(r.value.ok === false, 'double decide refused');
  r = await call(U.groomer, 'public.delete_leave_request($1)', [leaveId]);
  ok(r.value.ok === false && /already decided/.test(r.value.error),
    'withdraw decided refused');
  // Approved still blocks overlap; restore reopens; withdraw then works.
  r = await call(U.admin, 'public.restore_leave_request($1)', [leaveId]);
  ok(r.value.ok && r.value.request.status === 'pending'
    && !r.value.request.decidedBy, 'leave restored to pending');
  ok(await notif(`team:leave-pending:${leaveId}`), 'leave-pending re-emitted');
  ok(!(await notif(`team:leave-decision:${leaveId}`)),
    'leave-decision retracted');
  r = await call(U.admin, 'public.restore_leave_request($1)', [leaveId]);
  ok(r.value.ok === false, 'double restore refused');
  r = await call(U.groomer, 'public.delete_leave_request($1)', [leaveId]);
  ok(r.value.ok === true, 'withdraw own pending');
  ok(!(await notif(`team:leave-pending:${leaveId}`)),
    'leave-pending retracted on withdraw');
  ok((await auditCount('Leave request filed')) === 1
    && (await auditCount('Leave request approved')) === 1, 'leave audit rows');
}

// ---------------------------------------------------------- branches / csv
{
  let r = await call(U.doctor, 'public.update_branch($1,$2::jsonb)',
    ['br1', J({ phone: '123', hours: '9-5' })]);
  ok(/forbidden/.test(r.error ?? ''), 'doctor branch edit denied');
  r = await call(U.admin, 'public.update_branch($1,$2::jsonb)',
    ['br1', J({ phone: '+63 2 8000 2222', hours: 'Mon-Sun 8-8' })]);
  ok(r.value.ok && r.value.branch.phone === '+63 2 8000 2222',
    'branch updated');
  r = await call(U.admin, 'public.update_branch($1,$2::jsonb)',
    ['br1', J({ phone: ' ', hours: '9-5' })]);
  ok(r.value.ok === false, 'blank branch phone ok:false');
  r = await call(U.admin, 'public.update_branch($1,$2::jsonb)',
    ['ghost', J({ phone: '1234567', hours: '9-5' })]);
  ok(r.value.ok === false, 'unknown branch ok:false');
  r = await call(U.admin, 'public.restore_branch($1,$2::jsonb)',
    ['br1', J({ phone: '+63 2 8712 4409', hours: 'Mon-Sat 9-6' })]);
  ok(r.value.ok && r.value.branch.hours === 'Mon-Sat 9-6',
    'branch restored (undo)');
  ok((await auditCount('Updated branch')) === 1
    && (await auditCount('Branch edit reverted')) === 1, 'branch audit rows');

  r = await call(U.admin, 'public.audit_log_access()');
  ok(r.value === true, 'csv gate admin ok');
  r = await call(U.super, 'public.audit_log_access()');
  ok(r.value === true, 'csv gate super ok');
  for (const uid of [U.doctor, U.groomer]) {
    r = await call(uid, 'public.audit_log_access()');
    ok(/forbidden/.test(r.error ?? ''), 'csv gate non-admin denied');
  }
}

console.log(`\nphase4c commerce-admin: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
