// Phase 5 promo parallel-race re-proof — TRUE parallel sessions against a
// real Postgres server (PGlite is single-connection and cannot prove
// this). Each racer is its own connection + transaction; all BEGIN,
// fire the RPC concurrently, hold briefly so claims overlap, then
// COMMIT. Losers must block on the PromoCode row, re-evaluate the
// conditional decrement, and reject the whole creation.
//
// Server source, in order:
//   1. CAREPAWS_PG_URL env (any disposable Postgres 15+ you control), or
//   2. embedded-postgres (downloads real Postgres binaries; dev only).
// If neither is available the harness prints SKIP + setup and exits 0 —
// it never claims a proof it did not run. Disposable Supabase branch
// alternative: create a branch, apply supabase/migrations/*, seed the
// same rows, point CAREPAWS_PG_URL at the branch's direct connection
// string (never production), run this file, delete the branch.
//
// Root containers: embedded binaries must be traversable by the
// Postgres service user; if initdb spawn fails with EACCES, run this
// file as a non-root user or use CAREPAWS_PG_URL.
// Run: npm install --no-save embedded-postgres pg
//      node supabase/tests/phase5-promo-race.test.mjs
import { readFileSync, readdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
let pass = 0, fail = 0;
const ok = (cond, label) => { if (cond) pass++; else { fail++; console.log('FAIL', label); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pgmod, EmbeddedPostgres;
try {
  pgmod = (await import('pg')).default;
  if (!process.env.CAREPAWS_PG_URL) {
    EmbeddedPostgres = (await import('embedded-postgres')).default;
  }
} catch {
  console.log('SKIP promo race: install dev deps first:');
  console.log('  npm install --no-save embedded-postgres pg');
  console.log('or set CAREPAWS_PG_URL to a disposable Postgres/Supabase branch.');
  process.exit(0);
}

let embedded = null, dataDir = null, conn;
if (process.env.CAREPAWS_PG_URL) {
  conn = { connectionString: process.env.CAREPAWS_PG_URL };
} else {
  dataDir = mkdtempSync(join(tmpdir(), 'carepaws-pgrace-'));
  const port = 55400 + Math.floor(Math.random() * 400);
  embedded = new EmbeddedPostgres({
    databaseDir: join(dataDir, 'data'),
    user: 'postgres', password: 'carepaws-test', port, persistent: false,
    // Postgres refuses to run as root; in root containers let the
    // package create its service user. No-op for normal dev machines.
    createPostgresUser: typeof process.getuid === 'function' && process.getuid() === 0,
  });
  await embedded.initialise();
  await embedded.start();
  await embedded.createDatabase('carepaws_race');
  conn = { host: '127.0.0.1', port, user: 'postgres',
           password: 'carepaws-test', database: 'carepaws_race' };
}
const pool = new pgmod.Pool({ ...conn, max: 20 });
pool.on('error', () => {}); // idle clients terminated at embedded shutdown
const admin = await pool.connect();
console.log('server:', (await admin.query('select version()')).rows[0].version);

// Supabase stubs + Prisma + all Supabase migrations (same as PGlite suites)
await admin.query(`
  create schema auth;
  create table auth.users (id uuid primary key, email text);
  create or replace function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
  create role anon; create role authenticated; create role service_role bypassrls;
  grant usage on schema public to anon, authenticated, service_role;`);
const migDir = join(root, 'backend/prisma/migrations');
for (const d of readdirSync(migDir).sort()) {
  if (d.endsWith('.toml')) continue;
  await admin.query(readFileSync(join(migDir, d, 'migration.sql'), 'utf8'));
}
for (const f of readdirSync(join(root, 'supabase/migrations')).sort()) {
  await admin.query(readFileSync(join(root, 'supabase/migrations', f), 'utf8'));
}
ok(true, 'all migrations apply on real Postgres');

// 12 distinct doctor actors (distinct rate-limit buckets + sessions, so
// nothing but the promo claim itself serializes the race), 12 pets.
const N = 12;
const actor = (i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
let seed = `
  insert into public."User" (id,email,"passwordHash",name,role,"clinicalRole",status,"createdAt","updatedAt") values
    ('legacy-doctor','doc@carepaws.test','x','Doc','DOCTOR','VET','ACTIVE',now(),now());
  insert into public."Client" (id,name,phone,"phoneDigits",email,"createdAt","updatedAt")
    values ('c1','Maria','0917','0917','maria@x.test',now(),now());
  insert into public."Service" (id,name,"durationMinutes","priceCentavos",role,active,"sortOrder","createdAt","updatedAt")
    values ('sv-vet','Vet Consultation',30,50000,'VET',true,1,now(),now());
  insert into public."Product" (id,name,"priceCentavos",stock,restricted,need,category,"createdAt","updatedAt")
    values ('prod-food','Dog Food 3kg',55000,100,false,'Food','food',now(),now());
  insert into public."PromoCode" (id,code,label,detail,active,"sortOrder","discountType","discountValue","serviceId","oncePerPet","usageLimit","remainingUses","expiresAt","createdAt","updatedAt") values
    ('pc-race','RACE1','10% off','d',true,1,'PERCENT',10,null,false,1,1,null,now(),now()),
    ('pc-once','ONCE1','10% once per pet','d',true,2,'PERCENT',10,null,true,null,null,null,now(),now()),
    ('pc-order','ORDER1','10% off','d',true,3,'PERCENT',10,null,false,1,1,null,now(),now());`;
for (let i = 0; i < N; i++) {
  seed += `
  insert into auth.users values ('${actor(i)}','doc${i}@carepaws.test');
  insert into public."User" (id,email,"passwordHash",name,role,"clinicalRole",status,"createdAt","updatedAt")
    values ('legacy-doc${i}','doc${i}@carepaws.test','x','Doc ${i}','DOCTOR','VET','ACTIVE',now(),now());
  insert into public.profiles (id,email,name,access_role,clinical_role,status,legacy_user_id)
    values ('${actor(i)}','doc${i}@carepaws.test','Doc ${i}','DOCTOR','vet','ACTIVE','legacy-doc${i}');
  insert into public."Pet" (id,name,species,breed,sex,"birthDate","weightKg","petCode","ownerId","ownerName","createdAt","updatedAt")
    values ('p${i}','Pet${i}','DOG','Aspen','M',now(),5,'PET-${i}','c1','Maria',now(),now());`;
}
await admin.query(seed);

const T = Math.ceil((Date.now() + 7 * 86400e3) / 3600e3) * 3600e3;
const iso = (min) => new Date(T + min * 60e3).toISOString();

// Fire `makeCall(i)` from n sessions concurrently. Each racer holds
// its transaction open briefly after the RPC returns, so the winner's
// PromoCode row lock genuinely queues the losers, who then re-evaluate
// the conditional decrement after commit.
async function race2(n, makeCall) {
  const clients = await Promise.all(
    Array.from({ length: n }, () => pool.connect()));
  try {
    const runs = clients.map(async (c, i) => {
      await c.query('begin');
      await c.query(`set local role authenticated`);
      await c.query(`select set_config('test.uid', $1, true)`, [actor(i)]);
      const { sql, params } = makeCall(i);
      try {
        const r = await c.query(sql, params);
        await sleep(300); // hold winner's locks while losers queue
        await c.query('commit');
        return { ok: true, value: r.rows[0]?.r };
      } catch (e) {
        await c.query('rollback').catch(() => {});
        return { ok: false, error: e.message };
      }
    });
    return await Promise.all(runs);
  } finally {
    clients.forEach((c) => c.release());
  }
}

const q1 = async (sql, params = []) => (await admin.query(sql, params)).rows[0];

// Race 1: remainingUses=1, 12 parallel bookings, distinct pets/times.
let results = await race2(N, (i) => ({
  sql: 'select public.create_appointment($1::jsonb) as r',
  params: [JSON.stringify({
    petId: `p${i}`, serviceId: 'sv-vet', staffId: 'legacy-doctor',
    start: iso(i * 60), promoCode: 'RACE1',
  })],
}));
let wins = results.filter((r) => r.ok);
let losses = results.filter((r) => !r.ok);
ok(wins.length === 1, `race1 exactly one winner (${wins.length}/${N})`);
ok(losses.length === N - 1 && losses.every((r) => /used up/.test(r.error)),
  `race1 losers rejected as used-up (${losses.map((r) => r.error).join(' | ')})`);
ok((await q1(`select "remainingUses" as n from public."PromoCode" where code='RACE1'`)).n === 0,
  'race1 remainingUses ends at 0, never negative');
ok((await q1(`select count(*)::int as n from public."PromoRedemption" where code='RACE1'`)).n === 1,
  'race1 exactly one redemption row');
ok((await q1(`select count(*)::int as n from public."Appointment" where "promoCode"='RACE1'`)).n === 1,
  'race1 loser appointments rolled back (no silent full-price booking)');

// Race 2: oncePerPet, same pet, unlimited uses, 8 parallel bookings.
results = await race2(8, (i) => ({
  sql: 'select public.create_appointment($1::jsonb) as r',
  params: [JSON.stringify({
    petId: 'p0', serviceId: 'sv-vet', staffId: 'legacy-doctor',
    start: iso(24 * 60 + i * 60), promoCode: 'ONCE1',
  })],
}));
wins = results.filter((r) => r.ok);
losses = results.filter((r) => !r.ok);
ok(wins.length === 1, `race2 once-per-pet exactly one winner (${wins.length}/8)`);
ok(losses.every((r) => /already used for this pet/.test(r.error)),
  `race2 losers rejected once-per-pet (${losses.map((r) => r.error).join(' | ')})`);
ok((await q1(`select count(*)::int as n from public."PromoRedemption" where code='ONCE1'`)).n === 1,
  'race2 exactly one redemption row');

// Race 3: remainingUses=1 on orders, 8 parallel create_order.
results = await race2(8, () => ({
  sql: 'select public.create_order($1::jsonb) as r',
  params: [JSON.stringify({
    clientId: 'c1', promoCode: 'ORDER1',
    lines: [{ productId: 'prod-food', qty: 1 }],
  })],
}));
wins = results.filter((r) => r.ok);
losses = results.filter((r) => !r.ok);
ok(wins.length === 1, `race3 order promo exactly one winner (${wins.length}/8)`);
ok(losses.every((r) => /used up/.test(r.error)),
  `race3 losers rejected as used-up (${losses.map((r) => r.error).join(' | ')})`);
ok((await q1(`select "remainingUses" as n from public."PromoCode" where code='ORDER1'`)).n === 0,
  'race3 remainingUses ends at 0');
ok((await q1(`select count(*)::int as n from public."PromoRedemption" where code='ORDER1'`)).n === 1,
  'race3 exactly one redemption row');
ok((await q1(`select count(*)::int as n from public."Order" where "promoCode"='ORDER1'`)).n === 1,
  'race3 loser orders rolled back');

admin.release();
await pool.end();
if (embedded) await embedded.stop();
if (dataDir) rmSync(dataDir, { recursive: true, force: true });
console.log(`\nphase5-promo-race: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
