// Phase 3 bootstrap() proof harness — real Postgres via PGlite (WASM).
// Applies Prisma migrations + Supabase phase 1/2/3 migrations, seeds
// demo-ish rows + one profile per role, asserts bootstrap() shape and
// capability gating parity with NestJS GET /bootstrap.
// Run: node supabase/tests/phase3-bootstrap.test.mjs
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
ok(true, 'all migrations incl. phase3 apply');

const U = {
  super: '11111111-1111-1111-1111-111111111111',
  admin: '22222222-2222-2222-2222-222222222222',
  doctor: '33333333-3333-3333-3333-333333333333',
  staff: '44444444-4444-4444-4444-444444444444',
  dead: '77777777-7777-7777-7777-777777777777',
};
await db.exec(`
  insert into auth.users values
    ('${U.super}','superadmin@example.com'),('${U.admin}','joanne@carepaws.test'),
    ('${U.doctor}','rafael.alvarez@carepaws.test'),('${U.staff}','miguel.cruz@carepaws.test'),
    ('${U.dead}','gone@carepaws.test');
  insert into public."User" (id,email,"passwordHash",name,role,"clinicalRole",status,contact,"notificationPrefs","createdAt","updatedAt") values
    ('legacy-super','superadmin@example.com','x','Super Admin','SUPER_ADMIN',null,'ACTIVE',null,null,now(),now()),
    ('legacy-admin','joanne@carepaws.test','x','Joanne','ADMIN',null,'ACTIVE','0917',null,now(),now()),
    ('legacy-doctor','rafael.alvarez@carepaws.test','x','Rafael','DOCTOR','VET','ACTIVE','0918','{"triage":false}'::jsonb,now(),now()),
    ('legacy-staff','miguel.cruz@carepaws.test','x','Miguel','STAFF_GROOMER','GROOMER','ACTIVE','0919',null,now(),now()),
    ('legacy-dead','gone@carepaws.test','x','Gone','STAFF_GROOMER','VET_ASSISTANT','DEACTIVATED',null,null,now(),now());
  insert into public.profiles (id,email,name,access_role,status,legacy_user_id) values
    ('${U.super}','superadmin@example.com','Super Admin','SUPER_ADMIN','ACTIVE','legacy-super'),
    ('${U.admin}','joanne@carepaws.test','Joanne','ADMIN','ACTIVE','legacy-admin'),
    ('${U.doctor}','rafael.alvarez@carepaws.test','Rafael','DOCTOR','ACTIVE','legacy-doctor'),
    ('${U.staff}','miguel.cruz@carepaws.test','Miguel','STAFF_GROOMER','ACTIVE','legacy-staff'),
    ('${U.dead}','gone@carepaws.test','Gone','STAFF_GROOMER','DEACTIVATED','legacy-dead');
  insert into public."Client" (id,name,phone,"phoneDigits",email,"createdAt","updatedAt")
    values ('c1','Maria','0917','0917','maria@x.test',now(),now());
  insert into public."Pet" (id,name,species,breed,sex,"birthDate","weightKg","petCode","ownerId","ownerName","createdAt","updatedAt")
    values ('p1','Biscuit','DOG','Aspen','M',now(),5,'PET-1','c1','Maria',now(),now());
  insert into public."VisitNote" (id,"petId",date,vet,subjective,objective,assessment,plan,"createdAt","updatedAt")
    values ('v1','p1','2026-12-01','Rafael','s','o','a','p',now(),now());
  insert into public."Service" (id,name,"durationMinutes","priceCentavos",role,active,"sortOrder","createdAt","updatedAt") values
    ('sv-test','Vet Consultation',30,50000,'VET',true,1,now(),now()),
    ('sv-old','Retired Service',30,10000,'VET',false,2,now(),now());
  insert into public."PromoCode" (id,code,label,detail,active,"sortOrder","discountType","discountValue","createdAt","updatedAt")
    values ('pc1','PAW10','10% off','d',true,1,'PERCENT',10,now(),now());
  insert into public."Appointment" (id,"petId","serviceId","serviceName","serviceKind","staffId",start,"durationMinutes",status,price,"createdAt","updatedAt")
    values ('a1','p1','sv-test','Vet Consultation','CLINICAL','legacy-doctor',now()+interval '1 day',30,'CONFIRMED',500,now(),now());
  insert into public."WaitingEntry" (id,"appointmentId","queueNumber",stage,"checkedInAt","createdAt","updatedAt")
    values ('w1','a1',1,'WAITING',now(),now(),now());
  insert into public."TriageCase" (id,"petId",summary,urgency,recommendation,route,"reviewStatus","createdAt","updatedAt") values
    ('t-low','p1','mild','LOW','monitor','HOME_CARE','NEW',now(),now()),
    ('t-urgent','p1','bleeding','URGENT','book now','BOOK','NEW',now()+interval '1 hour',now());
  insert into public."Thread" (id,title,subtitle,unread,"petId","clientId","assigneeId","createdAt","updatedAt")
    values ('th1','Biscuit checkup','Maria',true,'p1','c1','legacy-doctor',now(),now());
  insert into public."ThreadMessage" (id,"threadId",author,text,at,kind,"createdAt") values
    ('m1','th1','AI','hello',now(),'TEXT',now()),
    ('m2','th1','VET','hi there',now()+interval '1 minute','TEXT',now());
  insert into public."Product" (id,name,"priceCentavos",stock,need,category,"createdAt","updatedAt")
    values ('pr1','Shampoo',25000,3,'Grooming','shampoo & grooming',now(),now());
  insert into public."ProductBatch" (id,"productId","batchCode",expiry,qty,"createdAt","updatedAt")
    values ('b1','pr1','B-1',to_char((now() at time zone 'Asia/Manila')::date + 10,'YYYY-MM-DD'),3,now(),now());
  insert into public."Supplier" (id,name,contact,phone,email,"createdAt","updatedAt")
    values ('sup1','PetSupply Co','Ana','0917','ana@x.test',now(),now());
  insert into public."SupplierProduct" ("supplierId","productId") values ('sup1','pr1');
  insert into public."PurchaseOrder" (id,"supplierId",status,"createdAt","updatedAt")
    values ('po1','sup1','DRAFT',now(),now());
  insert into public."PurchaseOrderLine" (id,"purchaseOrderId","productId",qty,"unitPriceCentavos")
    values ('pol1','po1','pr1',2,20000);
  insert into public."Order" (id,"placedAt",status,"pickupCode",method,"clientId","clientName","discountCentavos","createdAt","updatedAt")
    values ('o1',now(),'PENDING_PAYMENT','PC-1','Cash','c1','Maria',5000,now(),now());
  insert into public."OrderLine" (id,"orderId","productId",qty,"unitPriceCentavos")
    values ('ol1','o1','pr1',1,25000);
  insert into public."Invoice" (id,"petName","ownerName","visitDate",description,amount,status,"issuedAt","dueAt","createdAt","updatedAt") values
    ('i-open','Biscuit','Maria','2026-12-01','visit',500,'UNPAID',now(),now()-interval '2 days',now(),now()),
    ('i-paid','Biscuit','Maria','2026-11-01','visit',300,'PAID',now(),now(),now(),now());
  update public."Invoice" set "paidAt"=now() where id='i-paid';
  insert into public."Reminder" (id,"petId",type,label,"dueAt",status,"createdAt","updatedAt")
    values ('r1','p1','VACCINE','Rabies booster','2027-01-15','PENDING',now(),now());
  insert into public."Announcement" (id,title,body,audience,channel,status,"createdAt","updatedAt")
    values ('an1','Holiday hours','Closed Dec 25','ALL','IN_APP','SENT',now(),now());
  insert into public."MessageTemplate" (id,name,channel,category,body,"createdAt","updatedAt")
    values ('mt1','Vaccine due','BOTH','Vaccination','Hi {{petName}}',now(),now());
  insert into public."LeaveRequest" (id,"memberId","memberName",kind,"startDate","endDate",reason,status,"createdAt","updatedAt") values
    ('l1','legacy-staff','Miguel','LEAVE','2027-01-01','2027-01-02','rest','PENDING',now(),now()),
    ('l2','legacy-doctor','Rafael','LEAVE','2027-01-03','2027-01-03','flu','PENDING',now(),now());
  insert into public."ClinicNotification" (id,kind,title,body,href,"actorId","recipientUserId","createdAt") values
    ('n1','BOOKING','t','b','/x','legacy-admin','legacy-staff',now()),
    ('n2','TRIAGE','urgent','b','/x',null,null,now());
  update public."ClinicNotification" set urgent=true, at=now() where id='n2';
  insert into public."Feedback" (id,"ownerId","petName",rating,comment,"createdAt")
    values ('f1','c1','Biscuit',5,'great',now());
  insert into public."Branch" (id,name,address,phone,hours,"sortOrder","createdAt","updatedAt")
    values ('br1','Main','Addr','0917','Mon-Sat 9-6',1,now(),now());
  insert into public."AuditEntry" (id,at,"actorId","actorName",action,target,detail)
    values ('au1',now(),'legacy-admin','Joanne','Created triage case','t1','d');
  insert into public."StaffAvailability" (id,"staffId",days,"createdAt","updatedAt")
    values ('av1','legacy-doctor','[{"day":1,"enabled":true,"blocks":[{"start":"09:00","end":"18:00"}]}]'::jsonb,now(),now());
  insert into public."ClinicSettings" (id,"clinicName","clinicPhone","clinicAddress","clinicHours","slotMinutes","reminderLeadHours","createdAt","updatedAt")
    values ('current','CarePaws Veterinary Clinic','+63','Addr','Mon-Sat',30,24,now(),now());
`);

async function as(role, uid, sql) {
  await db.exec(`set role ${role}; set test.uid = '${uid ?? ''}';`);
  try { const r = await db.query(sql); return { rows: r.rows }; }
  catch (e) { return { error: e.message }; }
  finally { await db.exec(`reset role; set test.uid = '';`); }
}
const boot = async (uid) => {
  const r = await as('authenticated', uid, 'select public.bootstrap() as b');
  return r.error ? { error: r.error } : r.rows[0].b;
};

const KEYS = ['staff','pets','petRecords','appointments','queue','waitlist','recurringRules',
  'clients','reminders','triage','threads','threadDetails','products','batches','suppliers',
  'purchaseOrders','orders','invoices','refunds','dayClose','announcements','notifications',
  'templates','leaveRequests','branches','feedback','audit','settings','permissions',
  'notificationPrefs','profile','services','promoCodes','availability'];
ok(KEYS.length === 34, 'key list sanity (34 keys in NestJS payload)');

const admin = await boot(U.admin);
ok(!admin.error, 'admin bootstrap runs: ' + (admin.error ?? ''));
ok(KEYS.every((k) => k in admin), 'admin payload has all NestJS keys');
ok(admin.staff.length === 5 && admin.staff.some((s) => s.role === 'SUPER_ADMIN'), 'staff list incl super admin (DB enum order, NestJS parity)');
ok(!('passwordHash' in admin.staff[0]), 'staff rows carry no passwordHash');
ok(admin.pets[0].owner.name === 'Maria', 'pet owner select nested');
ok(admin.petRecords[0].visits.length === 1 && admin.petRecords[0].owner.id === 'c1', 'pet record aggregate');
ok(admin.appointments[0].pet.petCode === 'PET-1' && admin.appointments[0].staff.name === 'Rafael', 'appointment pet/staff selects');
ok(admin.queue[0].appointment.id === 'a1', 'queue nested appointment');
ok(admin.clients[0].pets.length === 1, 'client pets nested');
ok(admin.triage[0].id === 't-urgent', 'triage NEW urgency order');
ok(admin.triage[0].pet.owner.email === 'maria@x.test', 'triage pet owner nested');
ok(admin.threads[0].lastMessage.id === 'm2', 'thread lastMessage');
ok(admin.threadDetails[0].messages.length === 2 && admin.threadDetails[0].messages[0].id === 'm1', 'thread detail messages oldest first');
ok(admin.products[0].price === 250 && admin.products[0].lowStock === true, 'product price pesos + lowStock');
ok(admin.products[0].batches[0].expiryStatus === 'expiring' && admin.products[0].batches[0].daysUntilExpiry === 10, 'batch expiry derivation');
ok(admin.suppliers[0].productIds[0] === 'pr1', 'supplier productIds');
ok(admin.purchaseOrders[0].totalCentavos === 40000 && admin.purchaseOrders[0].total === 400, 'PO totals');
ok(admin.orders[0].subtotalCentavos === 25000 && admin.orders[0].totalCentavos === 20000 && admin.orders[0].total === 200, 'order totals with discount');
ok(admin.invoices[0].id === 'i-open' && admin.invoices[0].effectiveStatus === 'OVERDUE' && admin.invoices[0].amountCentavos === 50000, 'invoice overdue derivation + sort');
ok(admin.announcements[0].audience === 'all' && admin.announcements[0].status === 'sent', 'announcement mapping');
ok(admin.templates[0].channel === 'Both', 'template channel mapping');
ok(admin.leaveRequests.length === 2 && admin.leaveRequests[0].kind === 'leave', 'admin sees all leave, mapped');
ok(admin.notifications.length === 2, 'admin oversight notifications');
ok(admin.feedback.feedback.length === 1 && admin.feedback.summary.average === 5, 'feedback + summary');
ok(admin.audit.entries[0].actor === 'Joanne' && admin.audit.total === 1, 'audit entries shape');
ok(admin.settings.clinic.name === 'CarePaws Veterinary Clinic' && admin.settings.booking.slotMinutes === 30, 'settings mapped view');
ok(admin.permissions && typeof admin.permissions.overrides === 'object', 'admin permissions object');
ok(admin.profile.email === 'joanne@carepaws.test' && admin.profile.phone === '0917', 'own profile');
ok(admin.services.some((s) => s.id === 'sv-old') && admin.services.filter((x) => !x.active).length === 1, 'admin sees inactive service too');
ok(admin.services.find((s) => s.id === 'sv-test').price === 500 && admin.services.find((s) => s.id === 'sv-test').serviceKind === 'CLINICAL', 'service mapping');
ok(admin.promoCodes.some((p) => p.code === 'PAW10'), 'promo codes for billing role');
ok(admin.availability.length === 3, 'availability clinical staff only (doctor/staff/dead)');
ok(admin.availability.find((a) => a.staffId === 'legacy-doctor').days[0].enabled === true, 'availability days passthrough');
ok(admin.availability.find((a) => a.staffId === 'legacy-staff').days.length === 7, 'availability empty week fallback');
ok(admin.dayClose === null, 'dayClose null when open');
ok(admin.notificationPrefs.booking === true, 'prefs default true');

const staff = await boot(U.staff);
ok(!staff.error, 'staff bootstrap runs');
ok(staff.triage.length === 0, 'staff: no triage');
ok(staff.invoices.length === 0 && staff.refunds.length === 0 && staff.dayClose === null && staff.promoCodes.length === 0, 'staff: no billing collections');
ok(staff.feedback.length === 0 && staff.audit.length === 0, 'staff: no feedback/audit');
ok(staff.permissions === null, 'staff: permissions null');
ok(!staff.services.some((s) => s.id === 'sv-old'), 'staff: active services only');
ok(staff.leaveRequests.length === 1 && staff.leaveRequests[0].memberId === 'legacy-staff', 'staff: own leave only');
ok(staff.notifications.length === 1 && staff.notifications[0].id === 'n1', 'staff: recipient notification only');
ok(staff.pets.length === 1 && staff.orders.length === 1 && staff.products.length === 1, 'staff: all-role collections present');
ok(staff.profile.email === 'miguel.cruz@carepaws.test', 'staff own profile');

const doctor = await boot(U.doctor);
ok(doctor.triage.length === 2 && doctor.invoices.length === 2, 'doctor: triage + billing present');
ok(doctor.audit.length === 0 && doctor.permissions === null, 'doctor: no audit/permissions');
ok(doctor.feedback.feedback.length === 1, 'doctor: feedback (analytics)');
ok(doctor.notificationPrefs.triage === false, 'doctor prefs honored');
ok(doctor.notifications.length === 0, 'doctor: urgent triage notif filtered by prefs');
ok(doctor.leaveRequests.length === 1 && doctor.leaveRequests[0].memberId === 'legacy-doctor', 'doctor: own leave only');
ok(!doctor.services.some((s) => s.id === 'sv-old'), 'doctor: active services only');

const sup = await boot(U.super);
ok(sup.triage.length === 2 && sup.invoices.length === 2 && sup.audit.entries.length === 1, 'super: full collections');
ok(sup.permissions !== null && sup.services.some((s) => s.id === 'sv-old'), 'super: permissions + inactive services');
ok(sup.leaveRequests.length === 2 && sup.notifications.length === 2, 'super: oversight leave/notifications');

// Overrides flow through can(): grant staff billing, then revoke.
await as('authenticated', U.admin, `select public.set_permission_override('billing','STAFF_GROOMER',true)`);
const staffGranted = await boot(U.staff);
ok(staffGranted.invoices.length === 2, 'override grant: staff billing appears');
await as('authenticated', U.admin, `select public.set_permission_override('billing','STAFF_GROOMER',null)`);
ok((await boot(U.staff)).invoices.length === 0, 'override removal: staff billing gone');
const adminPerms = await boot(U.admin);
ok(adminPerms.permissions.overrides && !('billing' in adminPerms.permissions.overrides), 'permissions overrides reflect removal');

// Denials
ok(!!(await as('anon', null, 'select public.bootstrap()')).error, 'anon bootstrap denied');
ok(!!(await boot(U.dead)).error, 'deactivated profile bootstrap denied');
ok(!!(await as('authenticated', '99999999-9999-9999-9999-999999999999', 'select public.bootstrap()')).error, 'no-profile bootstrap denied');

// Supporting RPCs
const rec = await as('authenticated', U.staff, `select public.pet_record('p1') as r`);
ok(rec.rows?.[0]?.r?.name === 'Biscuit', 'pet_record RPC');
ok(!!(await as('anon', null, `select public.pet_record('p1')`)).error, 'anon pet_record denied');
const td = await as('authenticated', U.staff, `select public.thread_detail('th1') as r`);
ok(td.rows?.[0]?.r?.messages?.length === 2, 'thread_detail RPC');
const av = await as('authenticated', U.staff, `select public.staff_availability('legacy-doctor') as r`);
ok(av.rows?.[0]?.r?.days?.[0]?.enabled === true, 'staff_availability RPC');
ok(!!(await as('authenticated', U.staff, `select public.staff_availability('legacy-staff')`)).error, 'staff_availability unset = not found (NestJS parity)');

console.log(`\nPhase 3 bootstrap proof: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
