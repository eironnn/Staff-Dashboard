// Phase 4 Slice B clinical/comms proof harness — real Postgres via PGlite.
// Applies Prisma migrations + Supabase phase 1/2/3/4a/4b migrations, seeds
// one profile per role (+ deactivated), asserts the clinical/comms write
// RPCs against NestJS parity: triage verdict/override/escalate/undo,
// inbox IDOR + delete-undo refusal, client duplicate-phone + snapshots,
// medical records (weight one/day, allergy dup, pet-scoped deletes),
// reminder generation dedupe + rerun-0, templates {ok:false} contract,
// announcement audience count/stamp/honest delivery, notification
// read-state visibility IDOR, audit/notification rows, anon denial.
// Run: node supabase/tests/phase4b-clinical-comms.test.mjs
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
ok(true, 'all migrations incl. phase4b apply');

const U = {
  super: '11111111-1111-1111-1111-111111111111',
  admin: '22222222-2222-2222-2222-222222222222',
  doctor: '33333333-3333-3333-3333-333333333333',
  groomer: '44444444-4444-4444-4444-444444444444',
  dead: '77777777-7777-7777-7777-777777777777',
};
// Manila "today" for reminder generation fixtures.
const manilaToday = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date());
const dayPlus = (n) => {
  const d = new Date(`${manilaToday}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

await db.exec(`
  insert into auth.users values
    ('${U.super}','superadmin@example.com'),('${U.admin}','joanne@carepaws.test'),
    ('${U.doctor}','rafael@carepaws.test'),('${U.groomer}','miguel@carepaws.test'),
    ('${U.dead}','gone@carepaws.test');
  insert into public."User" (id,email,"passwordHash",name,role,"clinicalRole",status,"createdAt","updatedAt") values
    ('legacy-super','superadmin@example.com','x','Super Admin','SUPER_ADMIN',null,'ACTIVE',now(),now()),
    ('legacy-admin','joanne@carepaws.test','x','Joanne','ADMIN',null,'ACTIVE',now(),now()),
    ('legacy-doctor','rafael@carepaws.test','x','Rafael','DOCTOR','VET','ACTIVE',now(),now()),
    ('legacy-assistant','assist@carepaws.test','x','Bea','STAFF_GROOMER','VET_ASSISTANT','ACTIVE',now(),now()),
    ('legacy-groomer','miguel@carepaws.test','x','Miguel','STAFF_GROOMER','GROOMER','ACTIVE',now(),now()),
    ('legacy-dead','gone@carepaws.test','x','Gone','STAFF_GROOMER','GROOMER','DEACTIVATED',now(),now());
  insert into public.profiles (id,email,name,access_role,clinical_role,status,legacy_user_id) values
    ('${U.super}','superadmin@example.com','Super Admin','SUPER_ADMIN',null,'ACTIVE','legacy-super'),
    ('${U.admin}','joanne@carepaws.test','Joanne','ADMIN',null,'ACTIVE','legacy-admin'),
    ('${U.doctor}','rafael@carepaws.test','Rafael','DOCTOR','vet','ACTIVE','legacy-doctor'),
    ('${U.groomer}','miguel@carepaws.test','Miguel','STAFF_GROOMER','groomer','ACTIVE','legacy-groomer'),
    ('${U.dead}','gone@carepaws.test','Gone','STAFF_GROOMER','groomer','DEACTIVATED','legacy-dead');
  insert into public."Client" (id,name,phone,"phoneDigits",email,"createdAt","updatedAt") values
    ('c1','Maria','0917 111 2222','09171112222','maria@x.test',now(),now()),
    ('c2','Jose','0918','0918','jose@x.test',now(),now());
  insert into public."Pet" (id,name,species,breed,sex,"birthDate","weightKg","petCode","ownerId","ownerName","ownerPhone","ownerEmail","createdAt","updatedAt") values
    ('p1','Biscuit','DOG','Aspen','M',now(),5,'PET-1','c1','Maria','0917 111 2222','maria@x.test',now(),now()),
    ('p2','Luna','CAT','Siamese','F',now(),4,'PET-2','c2','Jose','0918','jose@x.test',now(),now());
  -- Service catalog sv1..sv7 seeded by Prisma migrations (sv1 = 850 pesos).
  insert into public."ClinicSettings" (id,"clinicName","createdAt","updatedAt")
    values ('current','CarePaws Veterinary Clinic',now(),now());
  -- Reminder generation fixtures: overdue vaccine, vaccine due in 10d,
  -- superseded old dose (newer dose beyond horizon), vaccine due in 60d.
  insert into public."Vaccination" (id,"petId",name,"dateGiven","dueDate","createdAt","updatedAt") values
    ('v-over','p1','Rabies','2025-01-01','${dayPlus(-5)}',now(),now()),
    ('v-soon','p2','FVRCP','2025-06-01','${dayPlus(10)}',now(),now()),
    ('v-old','p1','Distemper','2024-01-01','${dayPlus(-100)}',now(),now()),
    ('v-new','p1','Distemper','2025-06-01','${dayPlus(200)}',now(),now()),
    ('v-far','p2','Rabies','2025-06-01','${dayPlus(60)}',now(),now());
  -- Appointments: confirmed in 3d (clinical), booked grooming in 2d,
  -- pending in 1d (excluded), confirmed in 20d (excluded).
  insert into public."Appointment" (id,"petId","serviceId","serviceName","serviceKind","staffId",start,"durationMinutes",status,price,"createdAt","updatedAt") values
    ('a-soon','p1','sv1','Vet Consultation','CLINICAL','legacy-doctor',now()+interval '3 days',30,'CONFIRMED',500,now(),now()),
    ('a-groom','p2','sv4','Full Grooming','GROOMING','legacy-groomer',now()+interval '2 days',120,'BOOKED',1450,now(),now()),
    ('a-pending','p1','sv1','Vet Consultation','CLINICAL','legacy-doctor',now()+interval '1 day',30,'REQUEST_PENDING',500,now(),now()),
    ('a-far','p1','sv1','Vet Consultation','CLINICAL','legacy-doctor',now()+interval '20 days',30,'CONFIRMED',500,now(),now());
  -- Audience fixtures: one ready-for-pickup order for c1.
  insert into public."Order" (id,status,"pickupCode",method,"clientId","createdAt","updatedAt")
    values ('o1','READY_FOR_PICKUP','1234','GCash','c1',now(),now());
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

// ------------------------------------------------------------- anon/helpers
const RPCS = [
  `public.create_triage_case('{}'::jsonb)`, `public.delete_triage_case('x')`,
  `public.record_triage_verdict('x','{}'::jsonb)`,
  `public.override_triage_urgency('x','{}'::jsonb)`,
  `public.escalate_triage('x','{}'::jsonb)`, `public.undo_triage_verdict('x')`,
  `public.create_thread('{}'::jsonb)`, `public.delete_thread('x')`,
  `public.send_thread_reply('x','{}'::jsonb)`,
  `public.delete_thread_reply('x','y')`,
  `public.restore_thread_reply('x','{}'::jsonb)`,
  `public.assign_thread('x','{}'::jsonb)`, `public.unassign_thread('x')`,
  `public.restore_thread_assignment('x','{}'::jsonb)`,
  `public.assigned_threads('x')`, `public.register_client('{}'::jsonb)`,
  `public.update_client('x','{}'::jsonb)`, `public.undo_register_client('x')`,
  `public.add_visit_note('x','{}'::jsonb)`,
  `public.update_visit_note('x','y','{}'::jsonb)`,
  `public.delete_visit_note('x','y')`,
  `public.add_medical_record('x','vaccinations','{}'::jsonb)`,
  `public.delete_medical_record('x','vaccinations','y')`,
  `public.create_reminder('{}'::jsonb)`, `public.send_reminder('x')`,
  `public.reopen_reminder('x')`, `public.delete_reminder('x')`,
  `public.restore_reminder('{}'::jsonb)`, `public.generate_reminders()`,
  `public.create_message_template('{}'::jsonb)`,
  `public.update_message_template('x','{}'::jsonb)`,
  `public.delete_message_template('x')`,
  `public.restore_message_template('{}'::jsonb)`,
  `public.announcement_audience_count('all')`,
  `public.save_announcement_draft('{}'::jsonb)`,
  `public.schedule_announcement('x','{}'::jsonb)`,
  `public.unschedule_announcement('x')`, `public.send_announcement('x')`,
  `public.undo_send_announcement('x')`, `public.delete_announcement('x')`,
  `public.restore_announcement('{}'::jsonb)`,
  `public.mark_notification_read('x')`,
  `public.unmark_notification_read('x')`,
  `public.mark_all_notifications_read()`,
  `public.restore_notifications_unread('{}'::jsonb)`,
];
ok(RPCS.length === 45, '45 public RPCs listed');
for (const expr of RPCS) {
  const r = await as('anon', null, `select ${expr}`);
  ok(!!r.error, `anon denied: ${expr.split('(')[0]}`);
}
for (const expr of [
  `public.audit_write('a','b','c')`,
  `public._triage_must_find('x')`, `public._audience_count('ALL')`,
  `public._notification_visible((select p from public.profiles p limit 1), null)`,
]) {
  const r = await as('authenticated', U.admin, `select ${expr}`);
  ok(!!r.error, `helper internal: ${expr.split('(')[0]}`);
}
// Deactivated profile denied everywhere (can() false).
{
  const r = await call(U.dead, 'public.create_triage_case($1::jsonb)',
    [J({ petId: 'p1', summary: 'x', urgency: 'LOW' })]);
  ok(!!r.error, 'deactivated denied triage create');
}

// ------------------------------------------------------------------- triage
{
  // Groomer denied (triageConfirm/triageOverride false), before id probe.
  for (const [expr, params] of [
    ['public.create_triage_case($1::jsonb)', [J({ petId: 'p1', summary: 'limping', urgency: 'HIGH' })]],
    ['public.record_triage_verdict($1,$2::jsonb)', ['nope', J({ verdict: 'CONFIRMED' })]],
    ['public.override_triage_urgency($1,$2::jsonb)', ['nope', J({ urgency: 'LOW', note: 'n' })]],
    ['public.escalate_triage($1,$2::jsonb)', ['nope', J({ kind: 'booking' })]],
    ['public.delete_triage_case($1)', ['nope']],
    ['public.undo_triage_verdict($1)', ['nope']],
  ]) {
    const r = await call(U.groomer, expr, params);
    ok(!!r.error && /forbidden/.test(r.error), `groomer triage denied: ${expr.split('(')[0]}`);
  }
  // Unknown pet, bounds, whitelist (verdict fields rejected).
  let r = await call(U.doctor, 'public.create_triage_case($1::jsonb)',
    [J({ petId: 'ghost', summary: 'x', urgency: 'LOW' })]);
  ok(/Unknown pet/.test(r.error ?? ''), 'triage unknown pet');
  r = await call(U.doctor, 'public.create_triage_case($1::jsonb)',
    [J({ petId: 'p1', summary: '   ', urgency: 'LOW' })]);
  ok(/Describe the symptoms/.test(r.error ?? ''), 'triage blank summary');
  r = await call(U.doctor, 'public.create_triage_case($1::jsonb)',
    [J({ petId: 'p1', summary: 'x', urgency: 'LOW', verdict: 'CONFIRMED' })]);
  ok(/should not exist/.test(r.error ?? ''), 'triage whitelist rejects verdict');
  r = await call(U.doctor, 'public.create_triage_case($1::jsonb)',
    [J({ petId: 'p1', summary: 'x', urgency: 'SEVERE' })]);
  ok(!!r.error, 'triage urgency enum bound');
  // Default suggestion (HIGH -> BOOK).
  r = await call(U.doctor, 'public.create_triage_case($1::jsonb)',
    [J({ petId: 'p1', summary: 'Not eating, lethargic', urgency: 'HIGH' })]);
  ok(!r.error && r.value.route === 'BOOK' && r.value.reviewStatus === 'NEW'
     && /Book a visit/.test(r.value.recommendation)
     && r.value.pet?.name === 'Biscuit', 'triage create default suggestion');
  const t1 = r.value.id;
  ok(await auditCount('Created triage case') === 1, 'triage create audit');
  let n = await notif(`triage:awaiting-review:${t1}`);
  ok(n && n.urgent === true && n.kind === 'TRIAGE', 'triage awaiting notif urgent');
  // Staff-entered suggestion preserved.
  r = await call(U.admin, 'public.create_triage_case($1::jsonb)',
    [J({ petId: 'p2', summary: 'Sneezing', urgency: 'LOW',
         recommendation: 'AI said monitor', route: 'HOME_CARE' })]);
  ok(r.value.recommendation === 'AI said monitor' && r.value.route === 'HOME_CARE',
     'triage staff-entered suggestion');
  const t2 = r.value.id;
  // Verdict once; second refused; awaiting retracted, verdict emitted.
  r = await call(U.doctor, 'public.record_triage_verdict($1,$2::jsonb)',
    [t1, J({ verdict: 'CONFIRMED', note: 'Agree' })]);
  ok(r.value.reviewStatus === 'REVIEWED' && r.value.verdictById === 'legacy-doctor'
     && r.value.previousUrgency === 'HIGH', 'triage verdict');
  ok(!(await notif(`triage:awaiting-review:${t1}`)), 'awaiting retracted on verdict');
  ok(!!(await notif(`triage:verdict:${t1}`)), 'verdict notif emitted');
  r = await call(U.doctor, 'public.record_triage_verdict($1,$2::jsonb)',
    [t1, J({ verdict: 'DISMISSED' })]);
  ok(/already reviewed/.test(r.error ?? ''), 'second verdict refused');
  // Reviewed case cannot be delete-undone.
  r = await call(U.doctor, 'public.delete_triage_case($1)', [t1]);
  ok(/already reviewed and cannot be deleted/.test(r.error ?? ''),
     'delete reviewed triage refused');
  // Undo verdict: back to queue, urgent awaiting re-emitted.
  r = await call(U.admin, 'public.undo_triage_verdict($1)', [t1]);
  ok(r.value.reviewStatus === 'NEW' && r.value.verdict === null
     && r.value.urgency === 'HIGH', 'undo verdict restores');
  ok(!!(await notif(`triage:awaiting-review:${t1}`)), 'undo re-emits awaiting (urgent)');
  ok(!(await notif(`triage:verdict:${t1}`)), 'undo retracts verdict notif');
  r = await call(U.admin, 'public.undo_triage_verdict($1)', [t1]);
  ok(/Nothing to undo/.test(r.error ?? ''), 'undo unreviewed refused');
  // Override requires note; records ADJUSTED + previous urgency.
  r = await call(U.doctor, 'public.override_triage_urgency($1,$2::jsonb)',
    [t2, J({ urgency: 'MODERATE' })]);
  ok(/Add a note/.test(r.error ?? ''), 'override note required');
  r = await call(U.doctor, 'public.override_triage_urgency($1,$2::jsonb)',
    [t2, J({ urgency: 'MODERATE', note: 'Worse than reported' })]);
  ok(r.value.urgency === 'MODERATE' && r.value.previousUrgency === 'LOW'
     && r.value.verdict === 'ADJUSTED', 'override urgency');
  r = await call(U.doctor, 'public.undo_triage_verdict($1)', [t2]);
  ok(r.value.urgency === 'LOW', 'undo override restores urgency');
  // Delete-undo unreviewed works + retracts.
  r = await call(U.doctor, 'public.delete_triage_case($1)', [t2]);
  ok(r.value.ok === true, 'delete unreviewed triage');
  ok(!(await notif(`triage:awaiting-review:${t2}`)), 'delete retracts awaiting');
  // Escalate booking by Admin: vet = first active DOCTOR/VET, sv1 catalog,
  // tomorrow 10:00 Manila = 02:00 UTC, REQUEST_PENDING, sickPet.
  r = await call(U.admin, 'public.escalate_triage($1,$2::jsonb)',
    [t1, J({ kind: 'booking', note: 'Needs eyes' })]);
  ok(!r.error && r.value.verdict === 'ADJUSTED'
     && r.value.escalationAppointmentId, 'escalate booking');
  const escId = r.value.escalationAppointmentId;
  const appt = await one(`select * from public."Appointment" where id=$1`, [escId]);
  ok(appt.staffId === 'legacy-doctor' && appt.serviceId === 'sv1'
     && appt.serviceName === 'Vet Consultation' && appt.price === 850
     && appt.durationMinutes === 30 && appt.status === 'REQUEST_PENDING'
     && appt.sickPet === true, 'escalation booking catalog-derived');
  const start = new Date(`${appt.start.toISOString().slice(0, 19)}Z`);
  const manila = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila', hour: '2-digit', minute: '2-digit', hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(start);
  ok(manila === `${dayPlus(1)}, 10:00`, `escalation tomorrow 10:00 Manila (${manila})`);
  ok(!!(await notif(`booking:needs-decision:${escId}`)), 'escalation booking notif');
  ok(!!(await notif(`triage:escalate-booking:${t1}`)), 'escalate notif');
  // Undo verdict removes exactly the escalation booking.
  r = await call(U.doctor, 'public.undo_triage_verdict($1)', [t1]);
  ok(r.value.escalationAppointmentId === null, 'undo clears escalation link');
  ok(await count(`select count(*) n from public."Appointment" where id=$1`, [escId]) === 0,
     'undo deletes escalation booking');
  ok(!(await notif(`booking:needs-decision:${escId}`)), 'undo retracts booking notif');
  // Escalate callback: verdict only, no booking.
  const before = await count(`select count(*) n from public."Appointment"`);
  r = await call(U.doctor, 'public.escalate_triage($1,$2::jsonb)',
    [t1, J({ kind: 'callback', note: 'Call owner' })]);
  ok(r.value.verdictNote.startsWith('Callback requested.')
     && r.value.escalationAppointmentId === null, 'escalate callback');
  ok(await count(`select count(*) n from public."Appointment"`) === before,
     'callback creates no booking');
  await call(U.doctor, 'public.undo_triage_verdict($1)', [t1]);
  // Override capability override: granting groomer triageOverride via
  // permission_overrides is consulted by can() (foundation contract).
  await db.exec(`insert into public.permission_overrides (capability, role, allowed)
                 values ('triageOverride','STAFF_GROOMER',true)`);
  r = await call(U.groomer, 'public.override_triage_urgency($1,$2::jsonb)',
    [t1, J({ urgency: 'URGENT', note: 'override grant' })]);
  ok(!r.error, 'permission override consulted for triageOverride');
  await db.exec(`delete from public.permission_overrides`);
  await call(U.doctor, 'public.undo_triage_verdict($1)', [t1]);
  ok(await auditCount('Reviewed triage') >= 4, 'triage review audits');
}

// -------------------------------------------------------------------- inbox
let threadId;
{
  // Pet-belongs-client IDOR.
  let r = await call(U.groomer, 'public.create_thread($1::jsonb)',
    [J({ clientId: 'c1', petId: 'p2', subject: 'Hi', message: 'Hello' })]);
  ok(/does not belong to/.test(r.error ?? ''), 'thread pet-owner IDOR');
  r = await call(U.groomer, 'public.create_thread($1::jsonb)',
    [J({ clientId: 'ghost', subject: 'Hi', message: 'Hello' })]);
  ok(/Client not found/.test(r.error ?? ''), 'thread unknown client');
  r = await call(U.groomer, 'public.create_thread($1::jsonb)',
    [J({ clientId: 'c1', petId: 'p1', subject: '  Checkup  ', message: ' How is Biscuit? ' })]);
  ok(!r.error && r.value.title === 'Checkup'
     && r.value.subtitle === 'Maria · Biscuit'
     && r.value.assigneeId === 'legacy-groomer'
     && r.value.messages?.length === 1
     && r.value.messages[0].author === 'GROOMER'
     && r.value.lastMessage?.text === 'How is Biscuit?', 'create thread groomer');
  threadId = r.value.id;
  ok(await auditCount('Started inbox thread') === 1, 'thread create audit');
  // Admin creator: no clinical role -> unassigned, VET_ASSISTANT voice.
  r = await call(U.admin, 'public.create_thread($1::jsonb)',
    [J({ clientId: 'c2', subject: 'Billing', message: 'Hello Jose' })]);
  ok(r.value.assigneeId === null && r.value.messages[0].author === 'VET_ASSISTANT',
     'admin thread unassigned + assistant voice');
  const adminThread = r.value.id;
  // Delete-undo of unanswered opening message works.
  r = await call(U.admin, 'public.delete_thread($1)', [adminThread]);
  ok(r.value.ok === true, 'delete unanswered thread');
  // Reply marks read + author from clinical role.
  await db.exec(`update public."Thread" set unread=true where id='${threadId}'`);
  r = await call(U.doctor, 'public.send_thread_reply($1,$2::jsonb)',
    [threadId, J({ text: '  All good  ' })]);
  ok(r.value.author === 'VET' && r.value.text === 'All good'
     && r.value.authorUserId === 'legacy-doctor', 'staff reply author derived');
  const replyId = r.value.id;
  ok((await one(`select unread from public."Thread" where id=$1`, [threadId])).unread === false,
     'reply marks thread read');
  r = await call(U.doctor, 'public.send_thread_reply($1,$2::jsonb)',
    [threadId, J({ text: '   ' })]);
  ok(/Enter a reply/.test(r.error ?? ''), 'blank reply refused');
  // Delete-undo refused once replies exist.
  r = await call(U.groomer, 'public.delete_thread($1)', [threadId]);
  ok(/has replies and cannot be deleted/.test(r.error ?? ''),
     'delete thread with replies refused');
  // Customer message also blocks (sentByMe), even as only message.
  await db.exec(`insert into public."Thread" (id,title,subtitle,unread,"createdAt","updatedAt")
                 values ('th-cust','Cust','Maria',true,now(),now());
                 insert into public."ThreadMessage" (id,"threadId",author,text,at,kind,"sentByMe","createdAt")
                 values ('m-cust','th-cust','VET','hi',now(),'TEXT',true,now())`);
  r = await call(U.admin, 'public.delete_thread($1)', ['th-cust']);
  ok(/has replies/.test(r.error ?? ''), 'delete customer thread refused');
  // Delete reply + restore exact snapshot; cross-thread IDOR.
  r = await call(U.doctor, 'public.delete_thread_reply($1,$2)', ['th-cust', replyId]);
  ok(/already gone/.test(r.error ?? ''), 'delete reply cross-thread IDOR');
  r = await call(U.doctor, 'public.delete_thread_reply($1,$2)', [threadId, replyId]);
  ok(r.value.ok === true && r.value.message.id === replyId, 'delete reply snapshot');
  const snap = r.value.message;
  r = await call(U.doctor, 'public.restore_thread_reply($1,$2::jsonb)',
    [threadId, J({ id: snap.id, author: snap.author, text: snap.text,
                   at: snap.at, kind: snap.kind, petId: snap.petId ?? undefined,
                   sentByMe: snap.sentByMe })]);
  ok(r.value.ok === true && r.value.message.id === replyId, 'restore reply');
  r = await call(U.doctor, 'public.restore_thread_reply($1,$2::jsonb)',
    [threadId, J({ id: snap.id, author: 'VET', text: 'x',
                   at: snap.at, kind: 'TEXT', sentByMe: false })]);
  ok(/already there/.test(r.error ?? ''), 'restore duplicate reply refused');
  // Assign / notify / unassign / restore-assignment.
  r = await call(U.admin, 'public.assign_thread($1,$2::jsonb)',
    [threadId, J({ staffId: 'legacy-doctor' })]);
  ok(r.value.thread.assigneeId === 'legacy-doctor'
     && r.value.previousAssigneeId === 'legacy-groomer', 'assign thread');
  let n = await notif(`inbox:assign:${threadId}`);
  ok(n && n.recipientUserId === 'legacy-doctor' && n.kind === 'INBOX',
     'assign notification to assignee');
  r = await call(U.admin, 'public.assign_thread($1,$2::jsonb)',
    [threadId, J({ staffId: 'legacy-admin' })]);
  ok(/not an active clinical/.test(r.error ?? ''), 'assign admin refused');
  r = await call(U.admin, 'public.assign_thread($1,$2::jsonb)',
    [threadId, J({ staffId: 'legacy-dead' })]);
  ok(/not an active clinical/.test(r.error ?? ''), 'assign deactivated refused');
  r = await call(U.admin, 'public.unassign_thread($1)', [threadId]);
  ok(r.value.assigneeId === null, 'unassign thread');
  ok(!(await notif(`inbox:assign:${threadId}`)), 'unassign retracts notif');
  r = await call(U.admin, 'public.restore_thread_assignment($1,$2::jsonb)',
    [threadId, J({ assigneeId: 'legacy-groomer' })]);
  ok(r.value.assigneeId === 'legacy-groomer', 'restore assignment');
  ok(!!(await notif(`inbox:assign:${threadId}`)), 'restore assignment re-notifies');
  r = await call(U.admin, 'public.restore_thread_assignment($1,$2::jsonb)',
    [threadId, J({ assigneeId: null })]);
  ok(r.value.assigneeId === null, 'restore assignment null clears');
  // Assigned-threads read: admin only.
  await call(U.admin, 'public.assign_thread($1,$2::jsonb)',
    [threadId, J({ staffId: 'legacy-doctor' })]);
  r = await call(U.admin, 'public.assigned_threads($1)', ['legacy-doctor']);
  ok(Array.isArray(r.value) && r.value.some((t) => t.id === threadId),
     'assigned threads admin read');
  r = await call(U.doctor, 'public.assigned_threads($1)', ['legacy-doctor']);
  ok(!!r.error, 'assigned threads doctor denied');
  r = await call(U.groomer, 'public.assigned_threads($1)', ['legacy-doctor']);
  ok(!!r.error, 'assigned threads groomer denied');
}

// ------------------------------------------------------------------ clients
{
  // Duplicate phone by digits (formatting ignored).
  let r = await call(U.groomer, 'public.register_client($1::jsonb)',
    [J({ name: 'Maria Clone', phone: '09171112222' })]);
  ok(/already registered/.test(r.error ?? ''), 'duplicate phone digits rejected');
  r = await call(U.groomer, 'public.register_client($1::jsonb)',
    [J({ name: 'A', phone: '09170001111' })]);
  ok(!!r.error, 'register name bound');
  r = await call(U.groomer, 'public.register_client($1::jsonb)',
    [J({ name: 'Ana Santos', phone: '0917-000-1111', email: 'bad' })]);
  ok(/valid email/.test(r.error ?? ''), 'register email validation');
  r = await call(U.groomer, 'public.register_client($1::jsonb)',
    [J({ name: 'Ana Santos', phone: '0917-000-1111', firstPetName: 'Peanut' })]);
  ok(/Pick dog or cat/.test(r.error ?? ''), 'first pet species required');
  r = await call(U.groomer, 'public.register_client($1::jsonb)',
    [J({ name: 'Ana Santos', phone: '0917-000-1111', email: 'ana@x.test',
         address: 'Quezon City', firstPetName: 'Peanut', firstPetSpecies: 'dog' })]);
  ok(!r.error && r.value.pets?.length === 1 && r.value.pets[0].name === 'Peanut'
     && r.value.pets[0].species === 'DOG' && r.value.pets[0].breed === 'Mixed'
     && /^CP-[0-9A-F]{6}$/.test(r.value.pets[0].petCode)
     && r.value.pets[0].ownerName === 'Ana Santos', 'register + first pet');
  const anaId = r.value.id, peanutId = r.value.pets[0].id;
  ok(await auditCount('Registered client') === 1, 'register audit');
  // Edit: phone uniqueness + pet snapshots same tx.
  r = await call(U.doctor, 'public.update_client($1,$2::jsonb)',
    [anaId, J({ phone: '0917 111 2222' })]);
  ok(/already registered/.test(r.error ?? ''), 'edit duplicate phone rejected');
  r = await call(U.doctor, 'public.update_client($1,$2::jsonb)',
    [anaId, J({ name: 'Ana S. Santos', phone: '0917-000-2222', email: '' })]);
  ok(r.value.name === 'Ana S. Santos' && r.value.email === null, 'edit client');
  const pet = await one(`select * from public."Pet" where id=$1`, [peanutId]);
  ok(pet.ownerName === 'Ana S. Santos' && pet.ownerPhone === '0917-000-2222'
     && pet.ownerEmail === null, 'pet owner snapshots move with edit');
  r = await call(U.doctor, 'public.update_client($1,$2::jsonb)',
    ['ghost', J({ name: 'Nobody Here' })]);
  ok(/Client not found/.test(r.error ?? ''), 'edit unknown client');
  // Undo-register refused once pet has appointments.
  await db.exec(`insert into public."Appointment" (id,"petId","serviceId","serviceName","serviceKind","staffId",start,"durationMinutes",status,price,"createdAt","updatedAt")
                 values ('a-peanut','${peanutId}','sv1','Vet Consultation','CLINICAL','legacy-doctor',now()+interval '5 days',30,'BOOKED',500,now(),now())`);
  r = await call(U.admin, 'public.undo_register_client($1)', [anaId]);
  ok(/already has appointments/.test(r.error ?? ''), 'undo-register refused with appointments');
  await db.exec(`delete from public."Appointment" where id='a-peanut'`);
  r = await call(U.admin, 'public.undo_register_client($1)', [anaId]);
  ok(r.value.ok === true, 'undo-register');
  ok(await count(`select count(*) n from public."Pet" where id=$1`, [peanutId]) === 0,
     'undo-register removes pet');
}

// ------------------------------------------------------- visit notes/medical
{
  const note = { date: '2026-12-29', subjective: 'Coughing', assessment: 'Kennel cough',
                 plan: 'Rest + meds', consentSigned: true };
  // Groomer denied medical edit (before pet probe).
  let r = await call(U.groomer, 'public.add_visit_note($1,$2::jsonb)', ['p1', J(note)]);
  ok(/forbidden/.test(r.error ?? ''), 'groomer visit note denied');
  r = await call(U.groomer, 'public.add_medical_record($1,$2,$3::jsonb)',
    ['p1', 'vaccinations', J({ name: 'Rabies', dateGiven: '2026-01-01', dueDate: '2027-01-01' })]);
  ok(/forbidden/.test(r.error ?? ''), 'groomer medical record denied');
  r = await call(U.doctor, 'public.add_visit_note($1,$2::jsonb)',
    ['ghost', J(note)]);
  ok(/Unknown pet/.test(r.error ?? ''), 'visit note unknown pet');
  r = await call(U.doctor, 'public.add_visit_note($1,$2::jsonb)',
    ['p1', J({ ...note, subjective: '  ' })]);
  ok(/subjective/.test(r.error ?? ''), 'visit note SOAP validation');
  r = await call(U.doctor, 'public.add_visit_note($1,$2::jsonb)', ['p1', J(note)]);
  ok(!r.error && r.value.vet === 'Rafael' && r.value.authorId === 'legacy-doctor'
     && r.value.objective === '', 'add visit note defaults vet=caller');
  const noteId = r.value.id;
  r = await call(U.admin, 'public.update_visit_note($1,$2,$3::jsonb)',
    ['p2', noteId, J(note)]);
  ok(/visit note is gone/.test(r.error ?? ''), 'update note cross-pet IDOR');
  r = await call(U.admin, 'public.update_visit_note($1,$2,$3::jsonb)',
    ['p1', noteId, J({ ...note, plan: 'Updated plan', vet: 'Dr. Rafael' })]);
  ok(r.value.plan === 'Updated plan' && r.value.vet === 'Dr. Rafael', 'update visit note');
  r = await call(U.admin, 'public.delete_visit_note($1,$2)', ['p2', noteId]);
  ok(/visit note is gone/.test(r.error ?? ''), 'delete note cross-pet IDOR');
  r = await call(U.admin, 'public.delete_visit_note($1,$2)', ['p1', noteId]);
  ok(r.value.ok === true && r.value.note.id === noteId, 'delete visit note snapshot');

  // Vaccination due-before-given refused.
  r = await call(U.doctor, 'public.add_medical_record($1,$2,$3::jsonb)',
    ['p1', 'vaccinations', J({ name: 'Rabies', dateGiven: '2026-06-01', dueDate: '2026-01-01' })]);
  ok(/due date cannot be before/.test(r.error ?? ''), 'vaccination date order');
  const kinds = [
    ['vaccinations', { name: 'Anti-rabies', dateGiven: '2026-12-01', dueDate: '2027-12-01' }],
    ['lab-results', { name: 'CBC', date: '2026-12-20', result: 'WBC high', flag: 'abnormal' }],
    ['prescriptions', { medication: 'Amoxicillin', dosage: '250mg', instructions: '2x daily', date: '2026-12-20' }],
    ['weight-entries', { date: '2026-12-20', kg: 5.678 }],
    ['allergy-flags', { allergen: 'Chicken', severity: 'moderate', note: 'Itchy' }],
    ['timeline-entries', { date: '2026-12-20', title: 'Checkup', detail: 'All good' }],
  ];
  const created = {};
  for (const [kind, payload] of kinds) {
    r = await call(U.doctor, 'public.add_medical_record($1,$2,$3::jsonb)',
      ['p1', kind, J(payload)]);
    ok(!r.error && r.value.id && r.value.petId === 'p1', `add ${kind}`);
    created[kind] = r.value;
  }
  ok(created['lab-results'].flag === 'ABNORMAL', 'lab flag normalized');
  ok(created['allergy-flags'].severity === 'MODERATE', 'allergy severity normalized');
  ok(created['timeline-entries'].role === 'VET'
     && created['timeline-entries'].staffName === 'Rafael', 'timeline author derived');
  ok(Math.abs(created['weight-entries'].kg - 5.68) < 1e-9, 'weight rounded 2dp');
  ok((await one(`select "weightKg" from public."Pet" where id='p1'`)).weightKg === 5.68,
     'latest weight moves pet.weightKg');
  // Older weigh-in does not move weightKg; same-day duplicate refused.
  r = await call(U.doctor, 'public.add_medical_record($1,$2,$3::jsonb)',
    ['p1', 'weight-entries', J({ date: '2026-12-20', kg: 9 })]);
  ok(/already exists for that date/.test(r.error ?? ''), 'weight one per day');
  r = await call(U.doctor, 'public.add_medical_record($1,$2,$3::jsonb)',
    ['p1', 'weight-entries', J({ date: '2026-01-01', kg: 3 })]);
  ok(!r.error, 'older weight entry added');
  ok((await one(`select "weightKg" from public."Pet" where id='p1'`)).weightKg === 5.68,
     'older weight does not move pet.weightKg');
  r = await call(U.doctor, 'public.add_medical_record($1,$2,$3::jsonb)',
    ['p1', 'weight-entries', J({ date: '2026-12-21', kg: 0 })]);
  ok(!!r.error, 'weight kg bound');
  // Duplicate allergen case-insensitive.
  r = await call(U.doctor, 'public.add_medical_record($1,$2,$3::jsonb)',
    ['p1', 'allergy-flags', J({ allergen: 'chicken', severity: 'mild' })]);
  ok(/already flagged/.test(r.error ?? ''), 'duplicate allergen refused');
  // Unknown kind + whitelist.
  r = await call(U.doctor, 'public.add_medical_record($1,$2,$3::jsonb)',
    ['p1', 'x-rays', J({})]);
  ok(/Unknown medical record kind/.test(r.error ?? ''), 'unknown medical kind');
  r = await call(U.doctor, 'public.add_medical_record($1,$2,$3::jsonb)',
    ['p1', 'vaccinations', J({ name: 'X', dateGiven: '2026-01-01', dueDate: '2027-01-01', petId: 'p2' })]);
  ok(/should not exist/.test(r.error ?? ''), 'medical whitelist rejects petId');
  // Pet-scoped deletes: cross-pet IDOR, then real deletes.
  for (const [kind] of kinds) {
    r = await call(U.doctor, 'public.delete_medical_record($1,$2,$3)',
      ['p2', kind, created[kind].id]);
    ok(/is gone/.test(r.error ?? ''), `delete ${kind} cross-pet IDOR`);
    r = await call(U.doctor, 'public.delete_medical_record($1,$2,$3)',
      ['p1', kind, created[kind].id]);
    ok(r.value.ok === true && r.value.record.id === created[kind].id,
       `delete ${kind}`);
  }
  ok(await auditCount('Added vaccination') === 1
     && await auditCount('Deleted timeline entry') === 1, 'medical audits');
}

// ---------------------------------------------------------------- reminders
{
  // Manual slot that generation must respect (p2 FVRCP due soon).
  let r = await call(U.groomer, 'public.create_reminder($1::jsonb)',
    [J({ petId: 'p2', type: 'VACCINE', label: 'Manual FVRCP', dueAt: dayPlus(10) })]);
  ok(!r.error && r.value.status === 'PENDING' && r.value.pet?.name === 'Luna',
     'create reminder pending');
  const manualId = r.value.id;
  r = await call(U.groomer, 'public.create_reminder($1::jsonb)',
    [J({ petId: 'ghost', type: 'VACCINE', label: 'X', dueAt: dayPlus(1) })]);
  ok(/Unknown pet/.test(r.error ?? ''), 'reminder unknown pet');
  // Instant send on create.
  r = await call(U.doctor, 'public.create_reminder($1::jsonb)',
    [J({ petId: 'p1', type: 'CHECKUP', label: 'Checkup soon', dueAt: dayPlus(5), sendNow: true })]);
  ok(r.value.status === 'SENT' && r.value.sentAt, 'create reminder sendNow instant');
  const sentId = r.value.id;
  let n = await notif(`reminder:sent:${sentId}`);
  ok(n && n.reminderScope === 'CLINICAL', 'sent reminder notif clinical scope');
  r = await call(U.doctor, 'public.send_reminder($1)', [sentId]);
  ok(/already sent/.test(r.error ?? ''), 'double send refused');
  r = await call(U.doctor, 'public.reopen_reminder($1)', [sentId]);
  ok(r.value.status === 'PENDING' && r.value.sentAt === null, 'reopen reminder');
  ok(!(await notif(`reminder:sent:${sentId}`)), 'reopen retracts notif');
  r = await call(U.doctor, 'public.send_reminder($1)', [sentId]);
  ok(r.value.status === 'SENT', 'send reminder');
  // Delete + restore snapshot (dedupeKey preserved).
  r = await call(U.doctor, 'public.delete_reminder($1)', [manualId]);
  ok(r.value.ok === true && r.value.reminder.id === manualId, 'delete reminder snapshot');
  r = await call(U.doctor, 'public.restore_reminder($1::jsonb)',
    [J({ id: manualId, petId: 'p2', type: 'VACCINE', label: 'Manual FVRCP',
         dueAt: dayPlus(10), status: 'PENDING' })]);
  ok(r.value.id === manualId, 'restore reminder');

  // Generation: overdue Rabies (p1) + a-soon CHECKUP + a-groom GROOMING;
  // FVRCP slot covered by manual; superseded Distemper + far excluded.
  r = await call(U.admin, 'public.generate_reminders()');
  ok(!r.error && r.value.createdCount === 3, `generate created 3 (got ${r.value?.createdCount})`);
  ok(r.value.skippedCount === 1, `generate skipped manual slot (got ${r.value?.skippedCount})`);
  ok(r.value.created.every((c) => c.status === 'PENDING'), 'generated are PENDING');
  const labels = r.value.created.map((c) => c.label).sort();
  ok(labels.includes('Rabies booster due')
     && labels.includes('Vet Consultation appointment')
     && labels.includes('Full Grooming appointment'), 'generated labels');
  const groom = r.value.created.find((c) => c.label === 'Full Grooming appointment');
  ok(groom.type === 'GROOMING', 'grooming appointment -> GROOMING reminder');
  ok(await auditCount('Generated reminders') === 1, 'generate audit');
  // Rerun: 0 created, all skipped.
  r = await call(U.admin, 'public.generate_reminders()');
  ok(r.value.createdCount === 0 && r.value.skippedCount === 4,
     `generate rerun dedupe (created ${r.value.createdCount}, skipped ${r.value.skippedCount})`);
  // Deleting a generated reminder then rerunning recreates it (dedupeKey gone).
  const gen = await one(`select id from public."Reminder" where "dedupeKey"='auto:vaccination:v-over'`);
  await call(U.admin, 'public.delete_reminder($1)', [gen.id]);
  r = await call(U.admin, 'public.generate_reminders()');
  ok(r.value.createdCount === 1, 'generate recreates after delete');
}

// ---------------------------------------------------------------- templates
{
  let r = await call(U.groomer, 'public.create_message_template($1::jsonb)',
    [J({ name: 'Vaccine due', channel: 'SMS', body: 'Hi! {{petName}} is due.' })]);
  ok(r.value.ok === true && r.value.template.channel === 'SMS'
     && r.value.template.category === 'General', 'create template');
  const tplId = r.value.template.id;
  r = await call(U.groomer, 'public.create_message_template($1::jsonb)',
    [J({ name: 'Bad', channel: 'SMS', body: 'No placeholder' })]);
  ok(r.value.ok === false && /petName/.test(r.value.error),
     'template placeholder {ok:false}');
  r = await call(U.groomer, 'public.create_message_template($1::jsonb)',
    [J({ name: ' ', channel: 'Push', body: '{{petName}}' })]);
  ok(r.value.ok === false && /template name/.test(r.value.error),
     'template blank name {ok:false}');
  r = await call(U.doctor, 'public.update_message_template($1,$2::jsonb)',
    [tplId, J({ channel: 'Both', category: 'Vaccines' })]);
  ok(r.value.ok === true && r.value.template.channel === 'Both'
     && r.value.template.category === 'Vaccines', 'update template partial');
  r = await call(U.doctor, 'public.update_message_template($1,$2::jsonb)',
    ['ghost', J({ name: 'X' })]);
  ok(r.value.ok === false && /Unknown template/.test(r.value.error),
     'update unknown template {ok:false}');
  r = await call(U.doctor, 'public.delete_message_template($1)', [tplId]);
  ok(r.value.ok === true && r.value.template.id === tplId, 'delete template');
  r = await call(U.doctor, 'public.restore_message_template($1::jsonb)',
    [J({ id: tplId, name: 'Vaccine due', channel: 'Both',
         category: 'Vaccines', body: 'Hi! {{petName}} is due.' })]);
  ok(r.value.ok === true && r.value.template.id === tplId, 'restore template');
  r = await call(U.doctor, 'public.restore_message_template($1::jsonb)',
    [J({ id: tplId, name: 'Vaccine due', channel: 'Both', body: '{{petName}}' })]);
  ok(r.value.ok === false && /already there/.test(r.value.error),
     'restore duplicate template {ok:false}');
}

// ------------------------------------------------------------- announcements
{
  // Audience counts: all=2 clients, awaiting-pickup=1, app-users:
  // distinct owners with upcoming appts (p1/c1, p2/c2) = 2.
  let r = await call(U.groomer, 'public.announcement_audience_count($1)', ['all']);
  ok(r.value.count === 2 && r.value.audience === 'all', 'audience count all');
  r = await call(U.groomer, 'public.announcement_audience_count($1)', ['awaiting-pickup']);
  ok(r.value.count === 1, 'audience count awaiting-pickup');
  r = await call(U.groomer, 'public.announcement_audience_count($1)', ['app-users']);
  ok(r.value.count === 2, 'audience count app-users');
  r = await call(U.groomer, 'public.save_announcement_draft($1::jsonb)',
    [J({ title: '  Holiday hours ', body: ' Closed Dec 25 ', audience: 'all', channel: 'sms' })]);
  ok(!r.error && r.value.status === 'draft' && r.value.channel === 'sms'
     && r.value.title === 'Holiday hours', 'save draft sms channel');
  const annId = r.value.id;
  r = await call(U.groomer, 'public.save_announcement_draft($1::jsonb)',
    [J({ title: '', body: 'x', audience: 'all' })]);
  ok(/Give the announcement a title/.test(r.error ?? ''), 'draft title required');
  // Schedule / unschedule.
  r = await call(U.admin, 'public.schedule_announcement($1,$2::jsonb)',
    [annId, J({ at: '2026-12-24T09:00' })]);
  ok(r.value.status === 'scheduled' && r.value.scheduledFor === '2026-12-24T09:00:00',
     'schedule announcement');
  r = await call(U.admin, 'public.unschedule_announcement($1)', [annId]);
  ok(r.value.status === 'draft' && r.value.scheduledFor === null, 'unschedule');
  r = await call(U.admin, 'public.unschedule_announcement($1)', [annId]);
  ok(/not scheduled/.test(r.error ?? ''), 'unschedule draft refused');
  // Send: resolved count stamped (2), honest SMS delivery note.
  r = await call(U.admin, 'public.send_announcement($1)', [annId]);
  ok(r.value.status === 'sent' && r.value.audienceCount === 2 && r.value.sentAt,
     'send stamps resolved audience count');
  let n = await notif(`announcement:sent:${annId}`);
  ok(n && /SMS delivery provider not connected/.test(n.body),
     'honest delivery state in notification');
  const audit = await one(
    `select detail from public."AuditEntry" where action='Sent announcement' order by at desc limit 1`);
  ok(/delivery provider not connected/.test(audit.detail),
     'honest delivery state in audit');
  r = await call(U.admin, 'public.send_announcement($1)', [annId]);
  ok(/already sent/.test(r.error ?? ''), 'double send announcement refused');
  r = await call(U.admin, 'public.delete_announcement($1)', [annId]);
  ok(/stay in the record/.test(r.error ?? ''), 'delete sent announcement refused');
  r = await call(U.admin, 'public.undo_send_announcement($1)', [annId]);
  ok(r.value.status === 'draft' && r.value.sentAt === null, 'undo send');
  ok(!(await notif(`announcement:sent:${annId}`)), 'undo send retracts notif');
  // Delete draft + restore.
  r = await call(U.admin, 'public.delete_announcement($1)', [annId]);
  ok(r.value.id === annId, 'delete draft announcement');
  r = await call(U.admin, 'public.restore_announcement($1::jsonb)',
    [J({ id: annId, title: 'Holiday hours', body: 'Closed Dec 25',
         audience: 'all', channel: 'sms', status: 'draft', audienceCount: 2 })]);
  ok(r.value.id === annId && r.value.status === 'draft', 'restore announcement');
  r = await call(U.admin, 'public.restore_announcement($1::jsonb)',
    [J({ id: annId, title: 'x', body: 'y', audience: 'all', status: 'draft' })]);
  ok(/already back/.test(r.error ?? ''), 'restore duplicate announcement refused');
  // In-app send copy.
  r = await call(U.doctor, 'public.save_announcement_draft($1::jsonb)',
    [J({ title: 'New vet', body: 'Welcome', audience: 'awaiting-pickup' })]);
  const ann2 = r.value.id;
  ok(r.value.channel === 'in-app', 'default channel in-app');
  r = await call(U.doctor, 'public.send_announcement($1)', [ann2]);
  ok(r.value.audienceCount === 1, 'awaiting-pickup count stamped');
  n = await notif(`announcement:sent:${ann2}`);
  ok(/Recorded in-app \(customer app banner\)/.test(n.body), 'in-app delivery copy');
}

// ------------------------------------------------------- notification reads
{
  // Seed rows: doctor-only booking (actor groomer), groomer recipient,
  // team (admin-only), announcement (all).
  await db.exec(`
    insert into public."ClinicNotification"
      (id,kind,title,body,at,read,href,"actorId","recipientUserId","dedupeKey","createdAt") values
      ('n-booking','BOOKING','Booking','b',now(),false,'/bookings','legacy-groomer',null,'test:booking',now()),
      ('n-recip','INBOX','Assigned','b',now(),false,'/inbox','legacy-admin','legacy-groomer','test:recip',now()),
      ('n-team','TEAM','Leave','b',now(),false,'/team','legacy-doctor',null,'test:team',now()),
      ('n-ann','ANNOUNCEMENT','Ann','b',now(),false,'/announcements','legacy-admin',null,'test:ann',now())`);
  // Groomer cannot mark doctor booking / team rows (visibility IDOR).
  let r = await call(U.groomer, 'public.mark_notification_read($1)', ['n-booking']);
  ok(/not for your role/.test(r.error ?? ''), 'mark read invisible booking denied');
  r = await call(U.groomer, 'public.mark_notification_read($1)', ['n-team']);
  ok(/not for your role/.test(r.error ?? ''), 'mark read team denied for groomer');
  r = await call(U.doctor, 'public.mark_notification_read($1)', ['n-booking']);
  ok(r.value.read === true && r.value.kind === 'booking', 'doctor marks booking read');
  r = await call(U.groomer, 'public.mark_notification_read($1)', ['n-recip']);
  ok(r.value.read === true, 'recipient marks own read');
  r = await call(U.doctor, 'public.mark_notification_read($1)', ['n-recip']);
  ok(/not for your role/.test(r.error ?? ''), 'recipient row hidden from doctor');
  r = await call(U.admin, 'public.mark_notification_read($1)', ['n-team']);
  ok(r.value.read === true, 'admin oversight marks team read');
  r = await call(U.admin, 'public.mark_notification_read($1)', ['ghost']);
  ok(/Unknown notification/.test(r.error ?? ''), 'mark read unknown');
  // Unmark + mark-all + restore-unread (visible only).
  r = await call(U.groomer, 'public.unmark_notification_read($1)', ['n-recip']);
  ok(r.value.read === false, 'unmark read');
  r = await call(U.groomer, 'public.mark_all_notifications_read()');
  ok(Array.isArray(r.value) && r.value.every((x) => x.read)
     && !r.value.some((x) => x.id === 'n-team')
     && !r.value.some((x) => x.id === 'n-booking'),
     'mark all visible only');
  ok((await one(`select read from public."ClinicNotification" where id='n-recip'`)).read === true,
     'mark all persisted');
  r = await call(U.groomer, 'public.restore_notifications_unread($1::jsonb)',
    [J({ ids: ['n-recip', 'n-team', 'n-booking'] })]);
  ok((await one(`select read from public."ClinicNotification" where id='n-recip'`)).read === false,
     'restore unread visible row');
  ok((await one(`select read from public."ClinicNotification" where id='n-team'`)).read === true,
     'restore unread skips invisible row');
  // Own-echo: doctor actor row hidden from doctor, visible to admin.
  await db.exec(`insert into public."ClinicNotification"
    (id,kind,title,body,at,read,href,"actorId","dedupeKey","createdAt")
    values ('n-echo','ANNOUNCEMENT','Echo','b',now(),false,'/announcements','legacy-doctor','test:echo',now())`);
  r = await call(U.doctor, 'public.mark_notification_read($1)', ['n-echo']);
  ok(/not for your role/.test(r.error ?? ''), 'own echo hidden');
  r = await call(U.super, 'public.mark_notification_read($1)', ['n-echo']);
  ok(r.value.read === true, 'super admin oversight');
}

console.log(`\nphase4b clinical-comms: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
