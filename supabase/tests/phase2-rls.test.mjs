// Phase 2 RLS proof harness — real Postgres via PGlite (WASM).
// Applies the actual Prisma migrations, then the Supabase migrations,
// seeds one profile per role, and asserts the RLS/capability matrix.
// Run: node supabase/tests/phase2-rls.test.mjs   (needs @electric-sql/pglite)
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const db = new PGlite();
let pass = 0, fail = 0;
const ok = (cond, label) => { cond ? pass++ : fail++; if (!cond) console.log('FAIL', label); };

// Supabase stubs: auth schema, roles, auth.uid()
await db.exec(`
  create schema auth;
  create table auth.users (id uuid primary key, email text);
  create or replace function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
  create role anon; create role authenticated; create role service_role bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
`);

// Actual Prisma migrations (existing tables), in order
const migDir = join(root, 'backend/prisma/migrations');
for (const d of readdirSync(migDir).sort()) {
  if (d.endsWith('.toml')) continue;
  await db.exec(readFileSync(join(migDir, d, 'migration.sql'), 'utf8'));
}
// Phase 1 + Phase 2 Supabase migrations
for (const f of readdirSync(join(root, 'supabase/migrations')).sort()) {
  await db.exec(readFileSync(join(root, 'supabase/migrations', f), 'utf8'));
}
ok(true, 'all migrations apply');

// Seed legacy users + profiles per role
const U = {
  super: '11111111-1111-1111-1111-111111111111',
  admin: '22222222-2222-2222-2222-222222222222',
  doctor: '33333333-3333-3333-3333-333333333333',
  staff: '44444444-4444-4444-4444-444444444444',
};
await db.exec(`
  insert into auth.users values
    ('${U.super}','superadmin@example.com'),('${U.admin}','joanne@carepaws.test'),
    ('${U.doctor}','rafael.alvarez@carepaws.test'),('${U.staff}','miguel.cruz@carepaws.test');
  insert into public."User" (id,email,"passwordHash",name,role,status,"createdAt","updatedAt") values
    ('legacy-super','superadmin@example.com','x','Super Admin','SUPER_ADMIN','ACTIVE',now(),now()),
    ('legacy-admin','joanne@carepaws.test','x','Joanne','ADMIN','ACTIVE',now(),now()),
    ('legacy-doctor','rafael.alvarez@carepaws.test','x','Rafael','DOCTOR','ACTIVE',now(),now()),
    ('legacy-staff','miguel.cruz@carepaws.test','x','Miguel','STAFF_GROOMER','ACTIVE',now(),now());
  insert into public.profiles (id,email,name,access_role,status,legacy_user_id) values
    ('${U.super}','superadmin@example.com','Super Admin','SUPER_ADMIN','ACTIVE','legacy-super'),
    ('${U.admin}','joanne@carepaws.test','Joanne','ADMIN','ACTIVE','legacy-admin'),
    ('${U.doctor}','rafael.alvarez@carepaws.test','Rafael','DOCTOR','ACTIVE','legacy-doctor'),
    ('${U.staff}','miguel.cruz@carepaws.test','Miguel','STAFF_GROOMER','ACTIVE','legacy-staff');
  insert into public."Client" (id,name,phone,"phoneDigits","createdAt","updatedAt")
    values ('c1','Maria','0917','0917',now(),now());
  insert into public."Pet" (id,name,species,breed,sex,"birthDate","weightKg","petCode","ownerId","ownerName","createdAt","updatedAt")
    values ('p1','Biscuit','DOG','Aspen','M',now(),5,'PET-1','c1','Maria',now(),now());
  insert into public."TriageCase" (id,"petId",summary,urgency,recommendation,route,"reviewStatus","createdAt","updatedAt")
    values ('t1','p1','limping','HIGH','book','BOOK','NEW',now(),now());
  insert into public."Invoice" (id,"petName","ownerName","visitDate",description,amount,status,"issuedAt","dueAt","createdAt","updatedAt")
    values ('i1','Biscuit','Maria','2026-01-01','visit',1000,'UNPAID',now(),now(),now(),now());
  insert into public."LeaveRequest" (id,"memberId","memberName",kind,"startDate","endDate",reason,status,"createdAt","updatedAt")
    values ('l1','legacy-staff','Miguel','LEAVE','2026-01-01','2026-01-02','rest','PENDING',now(),now()),
           ('l2','legacy-doctor','Rafael','LEAVE','2026-01-03','2026-01-03','flu','PENDING',now(),now());
  insert into public."ClinicNotification" (id,kind,title,body,href,"actorId","recipientUserId","createdAt")
    values ('n1','BOOKING','t','b','/x','legacy-admin','legacy-staff',now());
`);

async function as(role, uid, sql) {
  await db.exec(`set role ${role}; set test.uid = '${uid ?? ''}';`);
  try { const r = await db.query(sql); return { rows: r.rows }; }
  catch (e) { return { error: e.message }; }
  finally { await db.exec(`reset role; set test.uid = '';`); }
}

// can() truth table vs lib/access.ts (28 cells x 4 roles)
const MATRIX = {
  overview:[1,1,1,1],myWork:[1,1,1,1],notifications:[1,1,1,1],bookings:[1,1,1,1],
  schedule:[1,1,1,1],checkin:[1,1,1,1],patients:[1,1,1,1],patientsMedicalEdit:[1,1,1,0],
  clients:[1,1,1,1],triageConfirm:[1,1,1,0],triageOverride:[1,1,1,0],inbox:[1,1,1,1],
  ordersAdvance:[1,1,1,1],ordersCancelRefund:[1,1,0,0],billing:[1,1,1,0],
  inventoryManage:[1,1,1,1],inventorySignoff:[1,1,1,0],availabilityOwn:[1,0,1,1],
  availabilityOthers:[1,1,0,0],reminders:[1,1,1,1],announcements:[1,1,1,1],
  analytics:[1,1,1,0],teamView:[1,1,1,1],teamManage:[1,1,0,0],rolesEditor:[1,1,0,0],
  auditLog:[1,1,0,0],settingsClinic:[1,1,0,0],settingsSelf:[1,1,1,1],
};
const roles = ['super','admin','doctor','staff'];
for (const [cap, expect] of Object.entries(MATRIX)) {
  for (let i = 0; i < 4; i++) {
    const r = await as('authenticated', U[roles[i]], `select public.can('${cap}') as v`);
    ok(r.rows?.[0]?.v === !!expect[i], `can ${roles[i]} ${cap}=${expect[i]}`);
  }
}

// RLS selects
ok((await as('anon', null, `select * from public."Client"`)).error, 'anon denied Client');
ok((await as('anon', null, `select * from public.profiles`)).error, 'anon denied profiles');
ok((await as('authenticated', U.staff, `select * from public."TriageCase"`)).rows.length === 0, 'staff sees no triage');
ok((await as('authenticated', U.doctor, `select * from public."TriageCase"`)).rows.length === 1, 'doctor sees triage');
ok((await as('authenticated', U.staff, `select * from public."Invoice"`)).rows.length === 0, 'staff sees no billing');
ok((await as('authenticated', U.admin, `select * from public."Invoice"`)).rows.length === 1, 'admin sees billing');
ok((await as('authenticated', U.staff, `select * from public."Client"`)).rows.length === 1, 'staff sees clients');
ok((await as('authenticated', U.staff, `select * from public."User"`)).error, 'legacy User denied');
ok((await as('authenticated', U.staff, `select * from public."LeaveRequest"`)).rows.length === 1, 'staff sees own leave only');
ok((await as('authenticated', U.admin, `select * from public."LeaveRequest"`)).rows.length === 2, 'admin sees all leave');
ok((await as('authenticated', U.staff, `select * from public."ClinicNotification"`)).rows.length === 1, 'recipient sees notification');
ok((await as('authenticated', U.doctor, `select * from public."ClinicNotification"`)).rows.length === 0, 'non-recipient doctor sees none');
ok((await as('authenticated', U.admin, `select * from public."ClinicNotification"`)).rows.length === 1, 'admin oversight sees notification');

// Direct writes denied (RPC-only)
ok((await as('authenticated', U.admin, `insert into public."Client" (id,name,phone,"createdAt","updatedAt") values ('c2','X','1',now(),now())`)).error, 'direct insert denied even admin');
ok((await as('authenticated', U.admin, `delete from public."Client" where id='c1'`)).error, 'direct delete denied');

// Exactly-one indexes
const dupAdmin = await as('service_role', null,
  `insert into public.profiles (id,email,name,access_role,status) values ('55555555-5555-5555-5555-555555555555','a2@x.test','A2','ADMIN','ACTIVE')`);
ok(!!dupAdmin.error, 'second Admin rejected by index');
const dupSuper = await as('service_role', null,
  `insert into public.profiles (id,email,name,access_role,status) values ('66666666-6666-6666-6666-666666666666','s2@x.test','S2','SUPER_ADMIN','ACTIVE')`);
ok(!!dupSuper.error, 'second Super Admin rejected by index');

// Overrides: grant staff billing, then revoke; locked cells refused
await as('authenticated', U.admin, `select public.set_permission_override('billing','STAFF_GROOMER',true)`);
ok((await as('authenticated', U.staff, `select * from public."Invoice"`)).rows.length === 1, 'override grants staff billing');
await as('authenticated', U.admin, `select public.set_permission_override('billing','STAFF_GROOMER',null)`);
ok((await as('authenticated', U.staff, `select * from public."Invoice"`)).rows.length === 0, 'override removal restores default');
ok((await as('authenticated', U.admin, `select public.set_permission_override('teamManage','DOCTOR',true)`)).error, 'admin-only cell locked');
ok((await as('authenticated', U.admin, `select public.set_permission_override('triageConfirm','STAFF_GROOMER',true)`)).error, 'clinical cell locked for staff');
ok((await as('authenticated', U.doctor, `select public.set_permission_override('billing','STAFF_GROOMER',true)`)).error, 'doctor cannot edit roles');

// Deactivated profile loses everything; owner (NestJS) still bypasses
await db.exec(`update public.profiles set status='DEACTIVATED' where id='${U.staff}'`);
ok((await as('authenticated', U.staff, `select * from public."Client"`)).rows.length === 0, 'deactivated staff sees nothing');
const owner = await db.query(`select count(*)::int as n from public."Client"`);
ok(owner.rows[0].n === 1, 'table owner (Prisma/NestJS) bypasses RLS');

console.log(`\nPhase 2 RLS proof: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
