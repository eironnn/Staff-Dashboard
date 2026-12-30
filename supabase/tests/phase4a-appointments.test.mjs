// Phase 4 Slice A appointments proof harness — real Postgres via PGlite.
// Applies Prisma migrations + Supabase phase 1/2/3/4a migrations, seeds
// one profile per role (+ second groomer, deactivated), asserts the
// appointment write RPCs against NestJS parity: catalog-derived create,
// overlap, promo race-safety, decide rights, queue Done invoice +
// counters exactly-once, no-show, waitlist, recurring, availability,
// audit/notification dedupe + retract, anon/helper denial.
// Run: node supabase/tests/phase4a-appointments.test.mjs
//   (needs @electric-sql/pglite: npm install --no-save @electric-sql/pglite)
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
ok(true, 'all migrations incl. phase4a apply');

const U = {
  super: '11111111-1111-1111-1111-111111111111',
  admin: '22222222-2222-2222-2222-222222222222',
  doctor: '33333333-3333-3333-3333-333333333333',
  groomer: '44444444-4444-4444-4444-444444444444',
  groomer2: '55555555-5555-5555-5555-555555555555',
  dead: '77777777-7777-7777-7777-777777777777',
};
await db.exec(`
  insert into auth.users values
    ('${U.super}','superadmin@example.com'),('${U.admin}','joanne@carepaws.test'),
    ('${U.doctor}','rafael@carepaws.test'),('${U.groomer}','miguel@carepaws.test'),
    ('${U.groomer2}','ana@carepaws.test'),('${U.dead}','gone@carepaws.test');
  insert into public."User" (id,email,"passwordHash",name,role,"clinicalRole",status,"createdAt","updatedAt") values
    ('legacy-super','superadmin@example.com','x','Super Admin','SUPER_ADMIN',null,'ACTIVE',now(),now()),
    ('legacy-admin','joanne@carepaws.test','x','Joanne','ADMIN',null,'ACTIVE',now(),now()),
    ('legacy-doctor','rafael@carepaws.test','x','Rafael','DOCTOR','VET','ACTIVE',now(),now()),
    ('legacy-assistant','assist@carepaws.test','x','Bea','STAFF_GROOMER','VET_ASSISTANT','ACTIVE',now(),now()),
    ('legacy-groomer','miguel@carepaws.test','x','Miguel','STAFF_GROOMER','GROOMER','ACTIVE',now(),now()),
    ('legacy-groomer2','ana@carepaws.test','x','Ana','STAFF_GROOMER','GROOMER','ACTIVE',now(),now()),
    ('legacy-dead','gone@carepaws.test','x','Gone','STAFF_GROOMER','GROOMER','DEACTIVATED',now(),now());
  insert into public.profiles (id,email,name,access_role,clinical_role,status,legacy_user_id) values
    ('${U.super}','superadmin@example.com','Super Admin','SUPER_ADMIN',null,'ACTIVE','legacy-super'),
    ('${U.admin}','joanne@carepaws.test','Joanne','ADMIN',null,'ACTIVE','legacy-admin'),
    ('${U.doctor}','rafael@carepaws.test','Rafael','DOCTOR','vet','ACTIVE','legacy-doctor'),
    ('${U.groomer}','miguel@carepaws.test','Miguel','STAFF_GROOMER','groomer','ACTIVE','legacy-groomer'),
    ('${U.groomer2}','ana@carepaws.test','Ana','STAFF_GROOMER','groomer','ACTIVE','legacy-groomer2'),
    ('${U.dead}','gone@carepaws.test','Gone','STAFF_GROOMER','groomer','DEACTIVATED','legacy-dead');
  insert into public."Client" (id,name,phone,"phoneDigits",email,"visitCount","noShows","createdAt","updatedAt") values
    ('c1','Maria','0917','0917','maria@x.test',10,2,now(),now()),
    ('c2','Jose','0918','0918','jose@x.test',0,0,now(),now());
  insert into public."Pet" (id,name,species,breed,sex,"birthDate","weightKg","petCode","ownerId","ownerName","ownerEmail","createdAt","updatedAt") values
    ('p1','Biscuit','DOG','Aspen','M',now(),5,'PET-1','c1','Maria','maria@x.test',now(),now()),
    ('p2','Luna','CAT','Siamese','F',now(),4,'PET-2','c2','Jose','jose@x.test',now(),now()),
    ('p3','Mochi','DOG','Shih Tzu','F',now(),6,'PET-3','c1','Maria','maria@x.test',now(),now());
  insert into public."Service" (id,name,"durationMinutes","priceCentavos",role,active,"sortOrder","createdAt","updatedAt") values
    ('sv-vet','Vet Consultation',30,50000,'VET',true,1,now(),now()),
    ('sv-groom','Full Grooming',60,80000,'GROOMER',true,2,now(),now()),
    ('sv-inactive','Retired Service',30,10000,'VET',false,3,now(),now()),
    ('sv-odd','Odd Price',30,12345,'VET',true,4,now(),now());
  insert into public."PromoCode" (id,code,label,detail,active,"sortOrder","discountType","discountValue","serviceId","oncePerPet","usageLimit","remainingUses","expiresAt","createdAt","updatedAt") values
    ('pc-paw','PAW10','10% off','d',true,1,'PERCENT',10,null,false,null,null,null,now(),now()),
    ('pc-limited','LIMITED10','10% off','d',true,2,'PERCENT',10,null,false,1,1,null,now(),now()),
    ('pc-expired','OLD10','10% off','d',true,3,'PERCENT',10,null,false,null,null,now()-interval '1 day',now(),now()),
    ('pc-scoped','GROOM15X','15% grooming','d',true,4,'PERCENT',15,'sv-groom',false,null,null,null,now(),now()),
    ('pc-once','ONCE10','10% once per pet','d',true,5,'PERCENT',10,null,true,null,null,null,now(),now()),
    ('pc-used','USED10','10% off','d',true,6,'PERCENT',10,null,false,1,0,null,now(),now()),
    ('pc-fixed','FIXED150','150 off','d',true,7,'FIXED',15000,null,false,null,null,null,now(),now());
  insert into public."ClinicSettings" (id,"clinicName","createdAt","updatedAt")
    values ('current','CarePaws Veterinary Clinic',now(),now());
  -- Direct seeds for no-show states (past/future/pending/checked-in).
  insert into public."Appointment" (id,"petId","serviceId","serviceName","serviceKind","staffId",start,"durationMinutes",status,price,"createdAt","updatedAt") values
    ('ns1','p1','sv-vet','Vet Consultation','CLINICAL','legacy-doctor',now()-interval '2 hours',30,'CONFIRMED',500,now(),now()),
    ('ns2','p1','sv-vet','Vet Consultation','CLINICAL','legacy-doctor',now()+interval '1 day',30,'CONFIRMED',500,now(),now()),
    ('ns3','p1','sv-vet','Vet Consultation','CLINICAL','legacy-doctor',now()-interval '3 hours',30,'REQUEST_PENDING',500,now(),now()),
    ('ns4','p2','sv-vet','Vet Consultation','CLINICAL','legacy-doctor',now()-interval '4 hours',30,'CONFIRMED',500,now(),now());
  insert into public."WaitingEntry" (id,"appointmentId","queueNumber",stage,"checkedInAt","createdAt","updatedAt")
    values ('w-ns4','ns4',1,'WAITING',now(),now(),now());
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
const create = (uid, payload) =>
  call(uid, 'public.create_appointment($1::jsonb)', [J(payload)]);
const q = async (sql, params = []) => (await db.query(sql, params)).rows;
const one = async (sql, params = []) => (await q(sql, params))[0];
const count = async (sql, params = []) =>
  Number((await one(sql, params)).n);

// Future slot base, on the hour, 7 days out.
const T = Math.ceil((Date.now() + 7 * 86400e3) / 3600e3) * 3600e3;
const iso = (min) => new Date(T + min * 60e3).toISOString();
const vet = (min, extra = {}) => ({
  petId: 'p1', serviceId: 'sv-vet', staffId: 'legacy-doctor',
  start: iso(min), ...extra,
});
const groom = (min, extra = {}) => ({
  petId: 'p2', serviceId: 'sv-groom', staffId: 'legacy-groomer',
  start: iso(min), ...extra,
});

// ------------------------------------------------------------- anon/helpers
const RPCS = [
  `public.create_appointment('{}'::jsonb)`, `public.delete_appointment('x')`,
  `public.confirm_appointment('x')`, `public.decline_appointment('x','r')`,
  `public.undo_appointment_decision('x')`,
  `public.reschedule_appointment('x', now())`,
  `public.undo_reschedule_appointment('x')`, `public.mark_no_show('x')`,
  `public.undo_no_show('x')`, `public.check_in_appointment('x')`,
  `public.undo_check_in('x')`, `public.advance_queue('x','DONE')`,
  `public.undo_queue_advance('x')`, `public.join_waitlist('{}'::jsonb)`,
  `public.notify_waitlist('x')`, `public.unnotify_waitlist('x')`,
  `public.remove_waitlist_entry('x')`,
  `public.restore_waitlist_entry('{}'::jsonb)`,
  `public.create_recurring_rule('{}'::jsonb)`,
  `public.pause_recurring_rule('x')`, `public.resume_recurring_rule('x')`,
  `public.delete_recurring_rule('x')`,
  `public.update_staff_availability('x','[]'::jsonb)`,
];
ok(RPCS.length === 23, '23 public appointment RPCs');
for (const rpc of RPCS) {
  ok(!!(await as('anon', null, `select ${rpc}`)).error, `anon denied: ${rpc}`);
}
for (const helper of [
  `public.audit_write('a','b','c')`,
  `public.notify_emit('{"kind":"BOOKING","title":"t","body":"b","href":"/x"}'::jsonb)`,
  `public.notify_retract('{"dedupeKey":"x"}'::jsonb)`,
]) {
  ok(!!(await as('authenticated', U.admin, `select ${helper}`)).error,
    `authenticated cannot call helper directly: ${helper}`);
  ok(!!(await as('anon', null, `select ${helper}`)).error,
    `anon cannot call helper: ${helper}`);
}
ok(!!(await as('anon', null, 'select * from public."Appointment"')).error,
  'anon direct select denied');
ok(!!(await as('authenticated', U.admin,
  `insert into public."Appointment" (id) values ('hack')`)).error,
  'authenticated direct insert denied (RPC only)');

// ------------------------------------------------------------- create
const a1 = await create(U.admin, vet(0, { notes: '  check ears  ' }));
ok(!a1.error, 'create clinical booking: ' + (a1.error ?? ''));
ok(a1.value.status === 'REQUEST_PENDING' && a1.value.price === 500
  && a1.value.durationMinutes === 30 && a1.value.serviceKind === 'CLINICAL'
  && a1.value.serviceName === 'Vet Consultation',
  'create derives name/kind/duration/price from catalog');
ok(a1.value.pet.name === 'Biscuit' && a1.value.staff.name === 'Rafael'
  && a1.value.start === iso(0) && a1.value.notes === 'check ears',
  'create returns nested pet/staff, ISO Z start, trimmed notes');
ok(await count(`select count(*) n from public."AuditEntry"
  where action='Created booking request' and "actorId"='legacy-admin'`) === 1,
  'create writes audit in same tx');
const nd1 = await one(`select * from public."ClinicNotification"
  where "dedupeKey"=$1`, [`booking:needs-decision:${a1.value.id}`]);
ok(nd1?.recipientRole === 'DOCTOR' && nd1?.event === 'booking-request'
  && nd1?.actorId === 'legacy-admin',
  'create emits needs-decision to doctor role');

for (const [payload, label] of [
  [vet(6000, { price: 1 }), 'client price rejected (whitelist)'],
  [vet(6000, { serviceName: 'Free', durationMinutes: 5 }), 'client name/duration rejected'],
  [vet(6000, { status: 'CONFIRMED' }), 'client status rejected'],
  [vet(6000, { notes: 'x'.repeat(2001) }), 'notes >2000 rejected'],
  [vet(6000, { promoCode: 'x'.repeat(33) }), 'promoCode >32 rejected'],
  [vet(6000, { petId: 'nope' }), 'unknown pet rejected'],
  [vet(6000, { serviceId: 'sv-inactive' }), 'inactive service rejected'],
  [vet(6000, { serviceId: 'sv-odd' }), 'non-whole-peso catalog price rejected'],
  [groom(6000, { staffId: 'legacy-doctor' }), 'grooming assigned to vet rejected'],
  [vet(6000, { staffId: 'legacy-groomer' }), 'clinical assigned to groomer rejected'],
  [vet(6000, { staffId: 'legacy-admin' }), 'clinical assigned to admin (no clinical role) rejected'],
  [groom(6000, { staffId: 'legacy-dead' }), 'deactivated assignee rejected'],
  [vet(6000, { start: 'not-a-date' }), 'non-ISO start rejected'],
  [vet(6000, { sickPet: 'yes' }), 'non-boolean sickPet rejected'],
]) {
  ok(!!(await create(U.admin, payload)).error, label);
}
const assist = await create(U.admin, vet(6000, { staffId: 'legacy-assistant' }));
ok(!assist.error, 'clinical assigned to vet assistant allowed');
await call(U.admin, 'public.delete_appointment($1)', [assist.value.id]);

// Overlap: half-open intervals.
ok(!!(await create(U.admin, vet(15))).error, 'overlapping booking rejected');
const a2 = await create(U.admin, vet(30));
ok(!a2.error, 'back-to-back booking allowed');
// Groomer may create a clinical request but cannot delete it (decide rights).
const a3 = await create(U.groomer, vet(120));
ok(!a3.error, 'groomer may create clinical request');
ok(!!(await call(U.groomer, 'public.delete_appointment($1)', [a3.value.id])).error,
  'groomer cannot delete clinical request');
ok(!(await call(U.admin, 'public.delete_appointment($1)', [a3.value.id])).error,
  'admin deletes pending request');
ok(await count(`select count(*) n from public."ClinicNotification"
  where "dedupeKey"=$1`, [`booking:needs-decision:${a3.value.id}`]) === 0,
  'delete retracts needs-decision notification');

// ------------------------------------------------------------- decide
const g1 = await create(U.admin, groom(0));
const g2 = await create(U.admin, groom(0, { staffId: 'legacy-groomer2' }));
ok(!g1.error && !g2.error, 'same-time bookings for different groomers allowed');
ok(g1.value.price === 800 && g1.value.serviceKind === 'GROOMING'
  && g1.value.durationMinutes === 60, 'grooming catalog snapshot');
ok((await one(`select "recipientRole" r from public."ClinicNotification"
  where "dedupeKey"=$1`, [`booking:needs-decision:${g1.value.id}`])).r
  === 'STAFF_GROOMER', 'grooming needs-decision goes to groomer role');
ok(!!(await call(U.groomer, 'public.confirm_appointment($1)', [a1.value.id])).error,
  'Staff & Groomer cannot confirm clinical booking');
ok(!!(await call(U.groomer, 'public.decline_appointment($1,$2)',
  [a1.value.id, 'no'])).error, 'Staff & Groomer cannot decline clinical booking');
ok(!!(await call(U.groomer, 'public.confirm_appointment($1)', [g2.value.id])).error,
  'groomer cannot decide another groomer\'s booking');
const g1c = await call(U.groomer, 'public.confirm_appointment($1)', [g1.value.id]);
ok(g1c.value?.status === 'CONFIRMED', 'groomer confirms own grooming booking');
ok(await count(`select count(*) n from public."ClinicNotification"
  where "dedupeKey"=$1`, [`booking:needs-decision:${g1.value.id}`]) === 0
  && await count(`select count(*) n from public."ClinicNotification"
    where "dedupeKey"=$1 and "recipientRole"='STAFF_GROOMER'`,
    [`booking:confirmed:${g1.value.id}`]) === 1,
  'confirm retracts needs-decision, emits confirmed');
ok(!!(await call(U.groomer, 'public.confirm_appointment($1)', [g1.value.id])).error,
  'deciding a non-pending booking refused');
ok(!!(await call(U.admin, 'public.delete_appointment($1)', [g1.value.id])).error,
  'delete of decided booking refused');

const a2d = await call(U.doctor, 'public.decline_appointment($1,$2)',
  [a2.value.id, 'Fully booked']);
ok(a2d.value?.status === 'CANCELLED' && a2d.value?.cancelNote === 'Fully booked',
  'doctor declines with reason recorded');
const a2b = await create(U.admin, vet(30));
ok(!a2b.error, 'cancelled slot can be rebooked');
await call(U.admin, 'public.delete_appointment($1)', [a2b.value.id]);
const a2u = await call(U.doctor, 'public.undo_appointment_decision($1)', [a2.value.id]);
ok(a2u.value?.status === 'REQUEST_PENDING' && a2u.value?.cancelNote === null,
  'undo decision returns to request-pending, clears reason');
ok(await count(`select count(*) n from public."ClinicNotification"
  where "dedupeKey"=$1`, [`booking:declined:${a2.value.id}`]) === 0
  && await count(`select count(*) n from public."ClinicNotification"
    where "dedupeKey"=$1`, [`booking:needs-decision:${a2.value.id}`]) === 1,
  'undo decision retracts declined, re-emits needs-decision');
ok(!!(await call(U.doctor, 'public.undo_appointment_decision($1)', [a2.value.id])).error,
  'undo decision with nothing to undo refused');
const a2s = await call(U.super, 'public.confirm_appointment($1)', [a2.value.id]);
ok(a2s.value?.status === 'CONFIRMED', 'Super Admin decides any booking');
const a1c = await call(U.doctor, 'public.confirm_appointment($1)', [a1.value.id]);
ok(a1c.value?.status === 'CONFIRMED', 'doctor confirms clinical booking');
// Dedupe: undo + re-confirm emits exactly one confirmed row.
await call(U.groomer, 'public.undo_appointment_decision($1)', [g1.value.id]);
await call(U.groomer, 'public.confirm_appointment($1)', [g1.value.id]);
ok(await count(`select count(*) n from public."ClinicNotification"
  where "dedupeKey"=$1`, [`booking:confirmed:${g1.value.id}`]) === 1,
  'undo/redo decision keeps one deduped confirmed notification');

// ------------------------------------------------------------- reschedule
const a4 = await create(U.admin, vet(180));
ok(!!(await call(U.admin, 'public.reschedule_appointment($1,$2)',
  [a4.value.id, iso(15)])).error, 'reschedule into conflict rejected');
ok(!!(await call(U.groomer, 'public.reschedule_appointment($1,$2)',
  [a4.value.id, iso(240)])).error, 'groomer cannot reschedule clinical booking');
const a4r = await call(U.admin, 'public.reschedule_appointment($1,$2)',
  [a4.value.id, iso(240)]);
ok(a4r.value?.start === iso(240) && a4r.value?.previousStart === iso(180),
  'reschedule stores previousStart');
ok(await count(`select count(*) n from public."ClinicNotification"
  where "dedupeKey"=$1`,
  [`booking:rescheduled:${a4.value.id}:${iso(240)}`]) === 1,
  'reschedule emits deduped notification');
const a4u = await call(U.admin, 'public.undo_reschedule_appointment($1)', [a4.value.id]);
ok(a4u.value?.start === iso(180) && a4u.value?.previousStart === null,
  'undo reschedule restores stored previousStart');
ok(await count(`select count(*) n from public."ClinicNotification"
  where "dedupeKey"=$1`,
  [`booking:rescheduled:${a4.value.id}:${iso(240)}`]) === 0,
  'undo reschedule retracts notification');
await call(U.admin, 'public.reschedule_appointment($1,$2)', [a4.value.id, iso(240)]);
const a4u2 = await call(U.admin, 'public.undo_reschedule_appointment($1,$2)',
  [a4.value.id, iso(180)]);
ok(a4u2.value?.start === iso(180), 'undo reschedule honors caller originalStart');
ok(!!(await call(U.admin, 'public.reschedule_appointment($1,$2)',
  [a1.value.id, iso(300)])).error, 'reschedule of confirmed booking refused');

// ------------------------------------------------------------- promo
const paw = await create(U.admin, vet(300, { petId: 'p3', promoCode: ' paw10 ' }));
ok(paw.value?.price === 450 && paw.value?.discountCentavos === 5000
  && paw.value?.promoCode === 'PAW10',
  'promo percent discount in centavos, whole-peso payable');
const pawRed = await one(`select * from public."PromoRedemption"
  where "appointmentId"=$1`, [paw.value.id]);
ok(pawRed?.totalBeforeCentavos === 50000 && pawRed?.totalAfterCentavos === 45000
  && pawRed?.clientId === 'c1' && pawRed?.petId === 'p3',
  'redemption row records totals/client/pet');
const fixed = await create(U.admin, vet(330, { promoCode: 'FIXED150' }));
ok(fixed.value?.price === 350 && fixed.value?.discountCentavos === 15000,
  'fixed promo discount');
await call(U.admin, 'public.delete_appointment($1)', [fixed.value.id]);
const beforeBad = await count('select count(*) n from public."Appointment"');
for (const [code, label] of [
  ['NOPE10', 'invalid promo rejects whole booking'],
  ['OLD10', 'expired promo rejects'],
  ['USED10', 'used-up promo rejects'],
  ['GROOM15X', 'service-scoped promo on wrong service rejects'],
]) {
  ok(!!(await create(U.admin, vet(360, { promoCode: code }))).error, label);
}
ok(await count('select count(*) n from public."Appointment"') === beforeBad,
  'rejected promo creates no appointment (no silent full price)');
const scoped = await create(U.admin, groom(180, { promoCode: 'GROOM15X' }));
ok(scoped.value?.price === 680, 'scoped promo applies to its service');
const once1 = await create(U.admin, vet(360, { petId: 'p2', promoCode: 'ONCE10' }));
ok(!once1.error, 'once-per-pet first use ok');
ok(!!(await create(U.admin, vet(390, { petId: 'p2', promoCode: 'ONCE10' }))).error,
  'once-per-pet second use for same pet rejected');
ok(!(await create(U.admin, vet(390, { petId: 'p1', promoCode: 'ONCE10' }))).error,
  'once-per-pet allows a different pet');
// Promo race, limit 1: PGlite is single-session, so concurrency is
// simulated through the conditional-update semantics the RPC relies on —
// two sequential claims against remainingUses=1, exactly one wins, the
// loser rolls back with no appointment/redemption. Under real
// concurrency the conditional decrement serializes on the promo row.
const race1 = await create(U.admin, vet(480, { promoCode: 'LIMITED10' }));
const race2 = await create(U.admin, vet(510, { petId: 'p2', promoCode: 'LIMITED10' }));
ok(!race1.error && !!race2.error, 'promo race limit 1: exactly one claim wins');
ok((await one(`select "remainingUses" r from public."PromoCode"
  where code='LIMITED10'`)).r === 0
  && await count(`select count(*) n from public."PromoRedemption"
    where code='LIMITED10'`) === 1
  && await count(`select count(*) n from public."Appointment"
    where start=$1::timestamp`, [iso(510).replace('Z', '')]) === 0,
  'promo race: remaining 0, one redemption, loser has no booking');
// Delete-undo releases the use exactly once, then it can be claimed again.
await call(U.admin, 'public.delete_appointment($1)', [race1.value.id]);
ok((await one(`select "remainingUses" r from public."PromoCode"
  where code='LIMITED10'`)).r === 1
  && await count(`select count(*) n from public."PromoRedemption"
    where code='LIMITED10'`) === 0,
  'delete-undo releases promo use + redemption');
ok(!(await create(U.admin, vet(510, { petId: 'p2', promoCode: 'LIMITED10' }))).error,
  'released promo can be claimed again');
// Clinic gate: bookingRequests off suppresses needs-decision only.
await db.exec(`update public."ClinicSettings"
  set "notifBookingRequests"=false where id='current'`);
const gated = await create(U.admin, vet(600));
ok(!gated.error && await count(`select count(*) n
  from public."ClinicNotification" where "dedupeKey"=$1`,
  [`booking:needs-decision:${gated.value.id}`]) === 0,
  'bookingRequests toggle gates needs-decision');
await db.exec(`update public."ClinicSettings"
  set "notifBookingRequests"=true where id='current'`);
await call(U.admin, 'public.delete_appointment($1)', [gated.value.id]);

// ------------------------------------------------------------- queue
ok(!!(await call(U.admin, 'public.check_in_appointment($1)', [a4.value.id])).error,
  'check-in of request-pending refused');
const ci = await call(U.groomer, 'public.check_in_appointment($1)', [a1.value.id]);
ok(ci.value?.entry.stage === 'WAITING' && ci.value?.entry.queueNumber > 1
  && ci.value?.appointment.id === a1.value.id,
  'check-in creates waiting entry with next queue number');
const entryId = ci.value.entry.id;
ok(!!(await call(U.admin, 'public.check_in_appointment($1)', [a1.value.id])).error,
  'double check-in refused');
ok(!!(await call(U.admin, 'public.advance_queue($1,$2)', [entryId, 'DONE'])).error,
  'queue skip Waiting->Done refused');
ok(!!(await call(U.admin, 'public.advance_queue($1,$2)', [entryId, 'BOGUS'])).error,
  'invalid queue stage rejected');
ok(!!(await call(U.admin, 'public.undo_queue_advance($1)', [entryId])).error,
  'undo advance while waiting refused');
const inRoom = await call(U.admin, 'public.advance_queue($1,$2)', [entryId, 'IN_ROOM']);
ok(inRoom.value?.entry.stage === 'IN_ROOM' && !inRoom.value.invoice,
  'advance Waiting->In room, no invoice yet');
const backWait = await call(U.admin, 'public.undo_queue_advance($1)', [entryId]);
ok(backWait.value?.entry.stage === 'WAITING', 'undo advance In room->Waiting');
await call(U.admin, 'public.advance_queue($1,$2)', [entryId, 'IN_ROOM']);
const done1 = await call(U.admin, 'public.advance_queue($1,$2)', [entryId, 'DONE']);
const manilaDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date(T));
const [vy, vm, vd] = manilaDay.split('-').map(Number);
const expectedDue = new Date(Date.UTC(vy, vm - 1, vd + 7) - 8 * 3600e3).toISOString();
ok(done1.value?.entry.stage === 'DONE' && done1.value?.invoice.amount === 500
  && done1.value?.invoice.status === 'UNPAID'
  && done1.value?.invoice.ownerId === 'c1'
  && done1.value?.invoice.visitDate === manilaDay
  && done1.value?.invoice.dueAt === expectedDue,
  'Done auto-creates visit invoice due visitDate+7d (Manila)');
ok((await one(`select "visitCount" v from public."Client" where id='c1'`)).v === 11,
  'Done increments visitCount exactly once');
ok(done1.value.entry.invoiceId === done1.value.invoice.id
  && !!done1.value.entry.visitCountedAt, 'entry links invoice + counted marker');
ok(!!(await call(U.admin, 'public.advance_queue($1,$2)', [entryId, 'DONE'])).error,
  'advance past Done refused');
const undoDone = await call(U.admin, 'public.undo_queue_advance($1)', [entryId]);
ok(undoDone.value?.entry.stage === 'IN_ROOM'
  && undoDone.value?.entry.invoiceId === null
  && await count('select count(*) n from public."Invoice" where id=$1',
    [done1.value.invoice.id]) === 0
  && (await one(`select "visitCount" v from public."Client" where id='c1'`)).v === 10,
  'undo Done deletes invoice, reverses visitCount');
const done2 = await call(U.admin, 'public.advance_queue($1,$2)', [entryId, 'DONE']);
ok(done2.value?.invoice.id !== done1.value.invoice.id
  && (await one(`select "visitCount" v from public."Client" where id='c1'`)).v === 11,
  'redo Done creates fresh invoice, visitCount back to +1 net');
await db.query(`update public."Invoice" set status='PAID' where id=$1`,
  [done2.value.invoice.id]);
ok(!!(await call(U.admin, 'public.undo_queue_advance($1)', [entryId])).error,
  'undo Done refused while invoice paid');
ok((await one(`select "visitCount" v from public."Client" where id='c1'`)).v === 11
  && await count('select count(*) n from public."Invoice" where id=$1',
    [done2.value.invoice.id]) === 1,
  'refused undo Done leaves invoice + counter untouched');
await db.query(`update public."Invoice" set status='UNPAID' where id=$1`,
  [done2.value.invoice.id]);
await call(U.admin, 'public.undo_queue_advance($1)', [entryId]);
await call(U.admin, 'public.advance_queue($1,$2)', [entryId, 'DONE']);
ok((await one(`select "visitCount" v from public."Client" where id='c1'`)).v === 11,
  'undo/redo Done cycles keep visitCount exactly-once net');
// Undo check-in round trip on a2.
const ci2 = await call(U.admin, 'public.check_in_appointment($1)', [a2.value.id]);
ok(ci2.value?.entry.queueNumber > ci.value.entry.queueNumber,
  'queue numbers keep increasing');
ok(!(await call(U.admin, 'public.undo_check_in($1)', [a2.value.id])).error
  && await count(`select count(*) n from public."WaitingEntry"
    where "appointmentId"=$1`, [a2.value.id]) === 0,
  'undo check-in removes waiting entry');
ok(!!(await call(U.admin, 'public.undo_check_in($1)', [a2.value.id])).error,
  'undo check-in when not checked in refused');

// ------------------------------------------------------------- no-show
ok(!!(await call(U.admin, 'public.mark_no_show($1)', ['ns2'])).error,
  'no-show future appointment refused');
ok(!!(await call(U.admin, 'public.mark_no_show($1)', ['ns3'])).error,
  'no-show request-pending refused');
ok(!!(await call(U.admin, 'public.mark_no_show($1)', ['ns4'])).error,
  'no-show checked-in appointment refused');
const ns = await call(U.groomer, 'public.mark_no_show($1)', ['ns1']);
ok(!!ns.value?.noShowAt && ns.value.status === 'CONFIRMED'
  && (await one(`select "noShows" v from public."Client" where id='c1'`)).v === 3,
  'mark no-show sets marker, increments noShows, status unchanged');
ok(!!(await call(U.admin, 'public.mark_no_show($1)', ['ns1'])).error
  && (await one(`select "noShows" v from public."Client" where id='c1'`)).v === 3,
  'double no-show refused, counter moves once');
const nsUndo = await call(U.admin, 'public.undo_no_show($1)', ['ns1']);
ok(nsUndo.value?.noShowAt === null
  && (await one(`select "noShows" v from public."Client" where id='c1'`)).v === 2,
  'undo no-show clears marker + counter');
ok(!!(await call(U.admin, 'public.undo_no_show($1)', ['ns1'])).error,
  'undo no-show when unmarked refused');
await call(U.admin, 'public.mark_no_show($1)', ['ns1']);
ok((await one(`select "noShows" v from public."Client" where id='c1'`)).v === 3,
  'redo no-show increments once more (net +1)');

// ------------------------------------------------------------- waitlist
const wl = await call(U.groomer, 'public.join_waitlist($1::jsonb)',
  [J({ petName: '  Luna ', contact: '+63 917 555 0322', note: ' mornings ' })]);
ok(wl.value?.petName === 'Luna' && wl.value?.note === 'mornings'
  && wl.value?.notified === false, 'join waitlist trims + stores');
for (const [payload, label] of [
  [{ petName: '   ', contact: '09175550322' }, 'waitlist blank pet name rejected'],
  [{ petName: 'Luna', contact: '123-45' }, 'waitlist unreachable contact rejected'],
  [{ petName: 'x'.repeat(81), contact: '09175550322' }, 'waitlist petName >80 rejected'],
  [{ petName: 'Luna', contact: '09175550322', note: 'x'.repeat(501) }, 'waitlist note >500 rejected'],
  [{ petName: 'Luna', contact: '09175550322', price: 1 }, 'waitlist unknown key rejected'],
]) {
  ok(!!(await call(U.admin, 'public.join_waitlist($1::jsonb)', [J(payload)])).error, label);
}
const wlId = wl.value.id;
ok((await call(U.admin, 'public.notify_waitlist($1)', [wlId])).value?.notified === true,
  'notify waitlist');
ok(!!(await call(U.admin, 'public.notify_waitlist($1)', [wlId])).error,
  'double notify refused');
ok((await call(U.admin, 'public.unnotify_waitlist($1)', [wlId])).value?.notified === false,
  'unnotify undoes notify');
await call(U.admin, 'public.notify_waitlist($1)', [wlId]);
ok(!(await call(U.admin, 'public.remove_waitlist_entry($1)', [wlId])).error,
  'remove waitlist entry');
ok(!!(await call(U.admin, 'public.remove_waitlist_entry($1)', [wlId])).error,
  'remove missing waitlist entry refused');
const restored = await call(U.admin, 'public.restore_waitlist_entry($1::jsonb)',
  [J({ id: wlId, petName: 'Luna', contact: '+63 917 555 0322',
       note: 'mornings', notified: true, addedAt: wl.value.addedAt })]);
ok(restored.value?.id === wlId && restored.value?.notified === true
  && restored.value?.addedAt === wl.value.addedAt,
  'restore waitlist exact snapshot');
ok(!!(await call(U.admin, 'public.restore_waitlist_entry($1::jsonb)',
  [J({ id: wlId, petName: 'Luna', contact: '09175550322',
       notified: false, addedAt: wl.value.addedAt })])).error,
  'duplicate waitlist restore conflicts');

// ------------------------------------------------------------- recurring
const rec = (uid, payload) =>
  call(uid, 'public.create_recurring_rule($1::jsonb)', [J(payload)]);
const ruleClinical = await rec(U.doctor, {
  petId: 'p1', serviceId: 'sv-vet', staffId: 'legacy-doctor',
  weekday: 0, time: '10:00', frequency: 'WEEKLY',
});
ok(ruleClinical.value?.label === 'Vet Consultation · Biscuit'
  && ruleClinical.value?.serviceKind === 'CLINICAL'
  && ruleClinical.value?.status === 'ACTIVE'
  && ruleClinical.value?.pet.name === 'Biscuit',
  'recurring create catalog-derived + default label');
ok(!!(await rec(U.doctor, {
  petId: 'p1', serviceId: 'sv-vet', staffId: 'legacy-doctor',
  weekday: 0, time: '10:00', frequency: 'BIWEEKLY',
})).error, 'identical active recurring rule refused');
ok(!!(await rec(U.groomer, {
  petId: 'p1', serviceId: 'sv-vet', staffId: 'legacy-doctor',
  weekday: 1, time: '10:00', frequency: 'WEEKLY',
})).error, 'groomer cannot create clinical recurring rule');
const ruleGroom = await rec(U.groomer, {
  petId: 'p2', serviceId: 'sv-groom', staffId: 'legacy-groomer',
  weekday: 2, time: '09:30', frequency: 'BIWEEKLY', label: ' Luna groom ',
});
ok(ruleGroom.value?.label === 'Luna groom'
  && ruleGroom.value?.serviceKind === 'GROOMING',
  'groomer creates grooming rule, label trimmed');
for (const [payload, label] of [
  [{ petId: 'p1', serviceId: 'sv-vet', staffId: 'legacy-doctor', weekday: 7, time: '10:00', frequency: 'WEEKLY' }, 'weekday >6 rejected'],
  [{ petId: 'p1', serviceId: 'sv-vet', staffId: 'legacy-doctor', weekday: 1, time: '25:00', frequency: 'WEEKLY' }, 'invalid recurring time rejected'],
  [{ petId: 'p1', serviceId: 'sv-vet', staffId: 'legacy-doctor', weekday: 1, time: '10:00', frequency: 'MONTHLY' }, 'invalid frequency rejected'],
  [{ petId: 'p1', serviceId: 'sv-vet', staffId: 'legacy-groomer', weekday: 1, time: '10:00', frequency: 'WEEKLY' }, 'recurring line-mismatched assignee rejected'],
  [{ petId: 'p1', serviceId: 'sv-vet', staffId: 'legacy-doctor', weekday: 1, time: '10:00', frequency: 'WEEKLY', price: 1 }, 'recurring unknown key rejected'],
]) {
  ok(!!(await rec(U.doctor, payload)).error, label);
}
ok(!!(await call(U.groomer, 'public.pause_recurring_rule($1)',
  [ruleClinical.value.id])).error, 'groomer cannot pause clinical rule');
ok((await call(U.doctor, 'public.pause_recurring_rule($1)',
  [ruleClinical.value.id])).value?.status === 'PAUSED', 'doctor pauses rule');
ok(!!(await call(U.doctor, 'public.pause_recurring_rule($1)',
  [ruleClinical.value.id])).error, 'pause already-paused refused');
ok((await call(U.super, 'public.resume_recurring_rule($1)',
  [ruleClinical.value.id])).value?.status === 'ACTIVE', 'Super Admin resumes rule');
ok(!!(await call(U.doctor, 'public.resume_recurring_rule($1)',
  [ruleClinical.value.id])).error, 'resume already-active refused');
// Referenced rule cannot be deleted.
await db.query(`insert into public."Appointment"
  (id,"petId","serviceId","serviceName","serviceKind","staffId",start,
   "durationMinutes",status,price,"recurringRuleId","createdAt","updatedAt")
  values ('ref1','p1','sv-vet','Vet Consultation','CLINICAL','legacy-doctor',
   now()-interval '30 days',30,'COMPLETED',500,$1,now(),now())`,
  [ruleClinical.value.id]);
ok(!!(await call(U.groomer, 'public.delete_recurring_rule($1)',
  [ruleClinical.value.id])).error, 'groomer cannot delete clinical rule');
ok(!!(await call(U.doctor, 'public.delete_recurring_rule($1)',
  [ruleClinical.value.id])).error, 'delete referenced rule refused');
// schedule capability override gates recurring for groomers.
await as('authenticated', U.admin,
  `select public.set_permission_override('schedule','STAFF_GROOMER',false)`);
ok(!!(await call(U.groomer, 'public.pause_recurring_rule($1)',
  [ruleGroom.value.id])).error, 'schedule override revokes recurring access');
await as('authenticated', U.admin,
  `select public.set_permission_override('schedule','STAFF_GROOMER',null)`);
ok((await call(U.groomer, 'public.pause_recurring_rule($1)',
  [ruleGroom.value.id])).value?.status === 'PAUSED',
  'groomer pauses own-line grooming rule after override removed');
ok(!(await call(U.groomer, 'public.delete_recurring_rule($1)',
  [ruleGroom.value.id])).error, 'delete unreferenced grooming rule');

// ------------------------------------------------------------- availability
const week = (over = {}) => Array.from({ length: 7 }, (_, day) => ({
  day, enabled: day < 5,
  blocks: day < 5 ? [{ start: '09:00', end: '18:00' }] : [{ start: '09:00', end: '12:00' }],
  ...(over[day] ?? {}),
}));
const avail = (uid, staffId, days) =>
  call(uid, 'public.update_staff_availability($1,$2::jsonb)', [staffId, J(days)]);
const shuffled = [...week()].reverse();
const ownAvail = await avail(U.doctor, 'legacy-doctor', shuffled);
ok(ownAvail.value?.days[0].day === 0 && ownAvail.value?.days[6].day === 6
  && ownAvail.value?.days[5].enabled === false
  && ownAvail.value?.days[5].blocks.length === 0,
  'doctor edits own hours; normalized sorted, disabled blocks cleared');
ok(!!(await avail(U.doctor, 'legacy-groomer', week())).error,
  'doctor cannot edit another member\'s hours');
ok(!(await avail(U.groomer, 'legacy-groomer', week())).error,
  'groomer edits own hours');
ok(!(await avail(U.admin, 'legacy-groomer', week())).error,
  'admin edits anyone\'s hours');
ok(!!(await avail(U.admin, 'legacy-super', week())).error,
  'admin cannot edit Super Admin hours');
ok(!!(await avail(U.doctor, 'legacy-super', week())).error,
  'doctor cannot edit Super Admin hours');
ok(!(await avail(U.super, 'legacy-super', week())).error,
  'Super Admin edits own hours');
ok(!(await avail(U.super, 'legacy-doctor', week())).error,
  'Super Admin edits anyone\'s hours');
for (const [days, label] of [
  [week().slice(0, 6), 'incomplete week rejected'],
  [[...week().slice(0, 6), { day: 0, enabled: true, blocks: [] }], 'duplicate day rejected'],
  [week({ 0: { blocks: [{ start: '18:00', end: '09:00' }] } }), 'block start>=end rejected'],
  [week({ 0: { blocks: Array(5).fill({ start: '09:00', end: '10:00' }) } }), '>4 blocks rejected'],
  [week({ 0: { blocks: [{ start: '9am', end: '10:00' }] } }), 'non-HH:MM block rejected'],
  [week({ 0: { note: 'x' } }), 'unknown day key rejected'],
]) {
  ok(!!(await avail(U.admin, 'legacy-doctor', days)).error, label);
}

// ------------------------------------------------------------- overrides/identity
const g4 = await create(U.admin, groom(900));
await as('authenticated', U.admin,
  `select public.set_permission_override('bookings','STAFF_GROOMER',false)`);
ok(!!(await create(U.groomer, groom(960))).error,
  'bookings override revokes create for groomer');
ok(!!(await call(U.groomer, 'public.confirm_appointment($1)', [g4.value.id])).error,
  'bookings override revokes decide for groomer');
await as('authenticated', U.admin,
  `select public.set_permission_override('bookings','STAFF_GROOMER',null)`);
ok((await call(U.groomer, 'public.confirm_appointment($1)',
  [g4.value.id])).value?.status === 'CONFIRMED',
  'decide works again after override removed');
ok(!!(await create(U.dead, vet(1200))).error, 'deactivated profile denied');
ok(!!(await create('99999999-9999-9999-9999-999999999999', vet(1200))).error,
  'no-profile caller denied');
ok(!!(await call(U.admin, 'public.confirm_appointment($1)', ['missing'])).error,
  'missing appointment not found');

// ------------------------------------------------------------- audit trail
const auditActions = (await q(
  'select distinct action from public."AuditEntry"')).map((r) => r.action);
for (const action of [
  'Created booking request', 'Deleted booking request', 'Confirmed booking',
  'Declined booking', 'Undid booking decision', 'Rescheduled booking',
  'Undid booking reschedule', 'Checked in appointment', 'Undid check-in',
  'Called visit in', 'Completed visit', 'Undid queue advance',
  'Marked no-show', 'Undid no-show mark', 'Added to waitlist',
  'Notified waitlist entry', 'Removed from waitlist',
  'Restored waitlist entry', 'Created recurring rule',
  'Paused recurring rule', 'Resumed recurring rule',
  'Deleted recurring rule', 'Updated availability',
]) {
  ok(auditActions.includes(action), `audit recorded: ${action}`);
}
ok(await count(`select count(*) n from public."AuditEntry"
  where "actorId" is null or "actorName" is null`) === 0,
  'every audit row attributed to an actor');
ok(await count(`select count(*) n from (
    select "dedupeKey" from public."ClinicNotification"
     where "dedupeKey" is not null
     group by "dedupeKey" having count(*) > 1) d`) === 0,
  'notification dedupe keys unique');

console.log(`\nPhase 4a appointments proof: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
