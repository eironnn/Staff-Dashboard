// Phase 5 Slice C proof harness — real Postgres via PGlite (WASM).
// Applies Prisma + all Supabase migrations (incl. phase5), seeds legacy
// User rows + profiles, then asserts:
//   * prefs/profile backfill legacy -> profiles (idempotent, profiles win)
//   * bootstrap() reads prefs/profile from profiles first, legacy fallback
//   * update_own_profile persists phone to profiles.contact
//   * RPC rate limiter: 30/min creation, 10/min auth-adjacent, per-actor,
//     per-bucket, window expiry, impl/anon/table access denied
// Run: node supabase/tests/phase5-security-parity.test.mjs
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
ok(true, 'all migrations incl. phase5 apply');

const U = {
  admin: '22222222-2222-2222-2222-222222222222',
  doctor: '33333333-3333-3333-3333-333333333333',
  staff: '44444444-4444-4444-4444-444444444444',
};
// Doctor: legacy holds prefs/appearance/contact, profile empty -> backfill.
// Staff: profile prefs already set (booking:false) vs legacy booking:true
//        -> profiles must win, backfill must not overwrite.
await db.exec(`
  insert into auth.users values
    ('${U.admin}','joanne@carepaws.test'),
    ('${U.doctor}','rafael.alvarez@carepaws.test'),
    ('${U.staff}','miguel.cruz@carepaws.test');
  insert into public."User" (id,email,"passwordHash",name,role,"clinicalRole",status,contact,appearance,"notificationPrefs","createdAt","updatedAt") values
    ('legacy-admin','joanne@carepaws.test','x','Joanne','ADMIN',null,'ACTIVE','0917','LIGHT',null,now(),now()),
    ('legacy-doctor','rafael.alvarez@carepaws.test','x','Rafael','DOCTOR','VET','ACTIVE','0918','DARK','{"triage":false}'::jsonb,now(),now()),
    ('legacy-staff','miguel.cruz@carepaws.test','x','Miguel','STAFF_GROOMER','GROOMER','ACTIVE','0919','LIGHT','{"booking":true}'::jsonb,now(),now());
  insert into public.profiles (id,email,name,access_role,status,legacy_user_id,notification_prefs) values
    ('${U.admin}','joanne@carepaws.test','Joanne','ADMIN','ACTIVE','legacy-admin',null),
    ('${U.doctor}','rafael.alvarez@carepaws.test','Rafael','DOCTOR','ACTIVE','legacy-doctor',null),
    ('${U.staff}','miguel.cruz@carepaws.test','Miguel','STAFF_GROOMER','ACTIVE','legacy-staff','{"booking":false}'::jsonb);
`);

async function as(role, uid, sql, params) {
  await db.exec(`set role ${role}; set test.uid = '${uid ?? ''}';`);
  try { const r = await db.query(sql, params); return { rows: r.rows }; }
  catch (e) { return { error: e.message }; }
  finally { await db.exec(`reset role; set test.uid = '';`); }
}
const boot = async (uid) => {
  const r = await as('authenticated', uid, 'select public.bootstrap() as b');
  return r.error ? r : r.rows[0].b;
};

// --- prefs/profile backfill -------------------------------------------------
// Migrations ran before seeding (harness order); on live apply the data
// already exists. Calling the same function the migration calls proves
// the backfill itself.
const touched = (await db.query(
  'select public.migrate_legacy_prefs_to_profiles() as n')).rows[0].n;
ok(touched >= 2, `backfill touched empty profiles (${touched})`);
let p = (await db.query(
  `select notification_prefs, appearance, contact from public.profiles where id='${U.doctor}'`)).rows[0];
ok(p.notification_prefs?.triage === false, 'doctor prefs backfilled to profiles');
ok(p.appearance === 'dark', 'doctor appearance backfilled lowercased');
ok(p.contact === '0918', 'doctor contact backfilled');
p = (await db.query(
  `select notification_prefs from public.profiles where id='${U.staff}'`)).rows[0];
ok(p.notification_prefs?.booking === false, 'profiles prefs win over legacy (no overwrite)');
const again = (await db.query(
  'select public.migrate_legacy_prefs_to_profiles() as n')).rows[0].n;
ok(again === 0, `backfill idempotent (second run touched ${again})`);
ok(!!(await as('authenticated', U.admin,
  'select public.migrate_legacy_prefs_to_profiles()')).error,
  'backfill function not callable by authenticated');

// --- bootstrap profiles-primary ---------------------------------------------
let b = await boot(U.doctor);
ok(b.notificationPrefs.triage === false, 'bootstrap doctor prefs from profiles');
ok(b.profile.phone === '0918' && b.profile.appearance === 'dark',
  'bootstrap doctor profile phone/appearance from profiles');
b = await boot(U.staff);
ok(b.notificationPrefs.booking === false, 'bootstrap staff prefs profiles-primary');
// Legacy changed behind profiles' back (NestJS-era write): profiles still win.
await db.exec(`update public."User" set "notificationPrefs"='{"triage":true}'::jsonb,
  contact='0999', appearance='LIGHT' where id='legacy-doctor'`);
b = await boot(U.doctor);
ok(b.notificationPrefs.triage === false && b.profile.phone === '0918'
  && b.profile.appearance === 'dark',
  'bootstrap ignores stale legacy after migration');
// Profile-only account (no legacy row): prefs/profile still resolve.
await db.exec(`
  insert into auth.users values ('55555555-5555-5555-5555-555555555555','new@carepaws.test');
  insert into public.profiles (id,email,name,access_role,status,contact,appearance,notification_prefs)
  values ('55555555-5555-5555-5555-555555555555','new@carepaws.test','New Hire','STAFF_GROOMER','ACTIVE','0920','dark','{"inbox":false}'::jsonb);`);
b = await boot('55555555-5555-5555-5555-555555555555');
ok(b.notificationPrefs.inbox === false && b.profile.phone === '0920'
  && b.profile.appearance === 'dark', 'profile-only bootstrap prefs/profile');

// --- update_own_profile persists phone to profiles --------------------------
let r = await as('authenticated', U.staff,
  `select public.update_own_profile($1::jsonb) as v`,
  [JSON.stringify({ name: 'Miguel', email: 'miguel.cruz@carepaws.test', phone: '09211112222' })]);
ok(!r.error && r.rows[0].v.phone === '09211112222', 'update_own_profile returns phone');
p = (await db.query(
  `select contact from public.profiles where id='${U.staff}'`)).rows[0];
ok(p.contact === '09211112222', 'phone persisted to profiles.contact');
b = await boot(U.staff);
ok(b.profile.phone === '09211112222', 'bootstrap shows updated profiles phone');

ok(!!(await as('authenticated', U.staff,
  'select notification_prefs from public.profiles')).error,
  'direct select of profiles.notification_prefs denied (column grant)');
ok(!!(await as('authenticated', U.staff,
  'select contact from public.profiles')).error,
  'direct select of profiles.contact denied (column grant)');
ok(!(await as('authenticated', U.staff,
  'select id, name, access_role from public.profiles')).error,
  'team-directory columns still selectable');

// --- rate limiter -------------------------------------------------------------
ok(!!(await as('anon', null, `select public.register_client('{}'::jsonb)`)).error,
  'anon denied wrapped RPC');
ok(!!(await as('authenticated', U.staff,
  `select public.register_client_impl('{}'::jsonb)`)).error,
  'impl not directly callable by authenticated');
ok(!!(await as('authenticated', U.staff,
  `select * from public.rpc_rate_limits`)).error,
  'rate-limit table not readable by authenticated');
ok(!!(await as('authenticated', U.staff,
  `select public._rate_limit('x', 1, 60)`)).error,
  '_rate_limit not directly callable by authenticated');

const reg = (uid, i) => as('authenticated', uid,
  'select public.register_client($1::jsonb) as v',
  [JSON.stringify({ name: `Client ${i}`, phone: `0917${String(i).padStart(7, '0')}` })]);
let allowed = 0;
for (let i = 1; i <= 30; i++) { if (!(await reg(U.staff, i)).error) allowed++; }
ok(allowed === 30, `30 creation calls allowed (${allowed})`);
r = await reg(U.staff, 31);
ok(/Too many requests/.test(r.error ?? ''), '31st creation call in window rate-limited');
// Per-actor: doctor unaffected by staff's exhausted bucket.
r = await reg(U.doctor, 101);
ok(!r.error, 'rate limit is per-actor (doctor still allowed)');
// Per-bucket: staff's other creation bucket is not exhausted (fails on
// payload validation, not on the limiter).
r = await as('authenticated', U.staff, `select public.create_reminder('{}'::jsonb)`);
ok(!!r.error && !/Too many requests/.test(r.error), 'rate limit is per-bucket');
// Auth-adjacent bucket: 10/min on successful resend_invite calls.
await db.exec(`insert into public."User" (id,email,"passwordHash",name,role,status,"createdAt","updatedAt")
  values ('legacy-invited','ana@carepaws.test','x','Ana','STAFF_GROOMER','INVITED',now(),now())`);
let resent = 0;
for (let i = 0; i < 10; i++) {
  const x = await as('authenticated', U.admin,
    `select public.resend_invite('legacy-invited')`);
  if (!x.error) resent++;
}
ok(resent === 10, `10 invite resends allowed (${resent})`);
r = await as('authenticated', U.admin, `select public.resend_invite('legacy-invited')`);
ok(/Too many requests/.test(r.error ?? ''), '11th invite resend rate-limited');
// Documented limitation: failed calls roll back their hit (same txn),
// so failed pickup-code guesses do not consume budget. Asserted here so
// the semantics are explicit, not accidental — see SECURITY-AUDIT.md.
let guesses = 0;
for (let i = 0; i < 11; i++) {
  const x = await as('authenticated', U.staff,
    `select public.verify_pickup_code('nope', '{"code":"000000"}'::jsonb)`);
  if (x.error && !/Too many requests/.test(x.error)) guesses++;
}
ok(guesses === 11, 'failed guesses reach impl (hit rolled back — known limit)');
// Window expiry: backdate staff's register_client window, calls pass again.
await db.exec(`update public.rpc_rate_limits
  set window_start = window_start - interval '2 minutes'
  where actor = '${U.staff}' and bucket = 'register_client'`);
r = await reg(U.staff, 201);
ok(!r.error, 'new window allows creation again');

console.log(`\nphase5-security-parity: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
