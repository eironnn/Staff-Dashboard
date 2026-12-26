/**
 * Full demo dataset seed: mirrors every collection the frontend hydrates
 * (lib/remote.ts) from the lib/data.ts seed store, so all screens display
 * populated database data instead of empty states. Data lives in
 * demo-data.ts (generated, date-tokenized); a few extra rows are added
 * here for statuses the frontend seed lacks (being-groomed / ready /
 * cancelled appointments, order pipeline states, sent reminder).
 *
 * Idempotency contract (seed runs on every Render deploy):
 * - Every row has a stable deterministic id (`seed-*`, or the id an
 *   earlier partial seed already used live, e.g. `pr1`, `an3`,
 *   `seed-appt-clinical`) and is written with upsert.
 * - `update` touches ONLY temporal fields (start/due/at/expiry/...),
 *   resolved relative to Asia/Manila today at seed time, so demo data
 *   always looks current. Content/status edits made in the app are
 *   never clobbered. The one exception is the pre-existing account
 *   password reset in seed.ts.
 * - Clients/pets match on natural keys (phoneDigits / owner+name) so
 *   rows created by the earlier thin seed are reused, not duplicated.
 *
 * Ana Reyes (groomer, frontend staff s3) is seeded as an INVITED
 * STAFF_GROOMER account with an unusable random password hash: she
 * displays in team/appointments/leave, cannot sign in, and the admin
 * can resend her invite to activate her. Exactly-one-admin is
 * untouched. Deliberately not seeded: DayClose (a closed day would
 * misrepresent today; absent = open), permission overrides (absent =
 * defaults), refresh tokens.
 */
import { randomBytes } from 'crypto';
import type {
  AppointmentStatus, OrderStatus, PrismaClient, User,
} from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { DEMO_DATA } from './demo-data';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
const D = DEMO_DATA as unknown as Record<string, Row[] | Row>;
const rows = (key: string): Row[] => D[key] as Row[];

// ---------------------------------------------------------------- dates

/** Asia/Manila calendar day (YYYY-MM-DD) for an instant. */
export function manilaToday(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function addDays(ymd: string, days: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** Resolve @D±n / @M±n tokens inside prose or a bare date string. */
export function resolveText(value: string, today: string): string {
  return value
    .replace(/@D([+-]\d+)(?!T)/g, (_, n) => addDays(today, Number(n)))
    .replace(/@M([+-]\d+)/g, (_, n) => {
      const [y, m] = today.split('-').map(Number);
      const total = y * 12 + (m - 1) + Number(n);
      return `${MONTHS[total % 12]} ${Math.floor(total / 12)}`;
    });
}

/** "@D+1" -> YYYY-MM-DD relative to Manila today. */
export function resolveDate(value: string, today: string): string {
  return resolveText(value, today);
}

/** "@D-2T09:30:00" -> Date at that Asia/Manila wall time. */
export function resolveDateTime(value: string, today: string): Date {
  const m = value.match(/^@D([+-]\d+)T(\d{2}:\d{2}:\d{2})$/);
  if (m) return new Date(`${addDays(today, Number(m[1]))}T${m[2]}+08:00`);
  return new Date(`${resolveDate(value, today)}T00:00:00+08:00`);
}

/** Wall-time string for fields stored verbatim (announcement schedule). */
export function resolveWall(value: string, today: string): string {
  const m = value.match(/^@D([+-]\d+)T(\d{2}:\d{2}:\d{2})$/);
  return m ? `${addDays(today, Number(m[1]))}T${m[2]}` : resolveText(value, today);
}

function resolveDeep<T>(value: T, today: string): T {
  if (typeof value === 'string') return resolveText(value, today) as T;
  if (Array.isArray(value)) return value.map((v) => resolveDeep(v, today)) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, resolveDeep(v, today)]),
    ) as T;
  }
  return value;
}

// ---------------------------------------------------------------- enums

const APPT_STATUS: Record<string, AppointmentStatus> = {
  confirmed: 'CONFIRMED', requestPending: 'REQUEST_PENDING', booked: 'BOOKED',
  beingGroomed: 'BEING_GROOMED', readyForPickup: 'READY_FOR_PICKUP',
  completed: 'COMPLETED', cancelled: 'CANCELLED',
};
const ORDER_STATUS: Record<string, OrderStatus> = {
  pendingPayment: 'PENDING_PAYMENT', paid: 'PAID', preparing: 'PREPARING',
  readyForPickup: 'READY_FOR_PICKUP', pickedUp: 'PICKED_UP', cancelled: 'CANCELLED',
};
const upper = <T extends string>(v: string): T =>
  v.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase() as T;

// ---------------------------------------------------------------- extras
// Statuses/rows the frontend seed lacks, so pipeline screens are full.
// Dates are tokens relative to seed day, like demo-data.ts.

const EXTRA_APPOINTMENTS: Row[] = [
  { id: 'extra-grooming-now', petId: 'p4', serviceId: 'sv4', staffId: 's3', start: '@D+0T09:30:00', durationMinutes: 120, status: 'beingGroomed', price: 1450, sickPet: false },
  { id: 'extra-ready-pickup', petId: 'p3', serviceId: 'sv5', staffId: 's3', start: '@D+0T08:00:00', durationMinutes: 60, status: 'readyForPickup', price: 750, sickPet: false },
  { id: 'extra-today-waiting', petId: 'p6', serviceId: 'sv3', staffId: 's1', start: '@D+0T11:00:00', durationMinutes: 30, status: 'confirmed', price: 650, sickPet: false },
  { id: 'extra-today-done', petId: 'p5', serviceId: 'sv3', staffId: 's1', start: '@D+0T08:30:00', durationMinutes: 30, status: 'completed', price: 650, sickPet: false },
  { id: 'extra-cancelled', petId: 'p5', serviceId: 'sv1', staffId: 's1', start: '@D-1T15:00:00', durationMinutes: 30, status: 'cancelled', price: 850, sickPet: false, cancelNote: 'Owner rescheduled — work conflict.' },
  { id: 'extra-tomorrow-clinical', petId: 'p6', serviceId: 'sv2', staffId: 's2', start: '@D+1T10:30:00', durationMinutes: 20, status: 'confirmed', price: 700, sickPet: false },
  { id: 'extra-tomorrow-grooming', petId: 'p5', serviceId: 'sv6', staffId: 's3', start: '@D+1T13:00:00', durationMinutes: 20, status: 'booked', price: 350, sickPet: false },
  { id: 'extra-pending-coco', petId: 'p3', serviceId: 'sv3', staffId: 's1', start: '@D+2T09:00:00', durationMinutes: 30, status: 'requestPending', price: 650, sickPet: true, triageSummary: 'Scratching at the left ear since yesterday; slight head tilt.' },
];

const EXTRA_ORDERS: Row[] = [
  { id: 'seed-order-preparing', placedAt: '@D+0T08:15:00', status: 'preparing', pickupCode: 'PC-7315', method: 'GCash', lines: [{ productId: 'pr10', qty: 1, unitPrice: 640 }, { productId: 'pr7', qty: 1, unitPrice: 295 }] },
  { id: 'seed-order-ready', placedAt: '@D-1T16:40:00', status: 'readyForPickup', pickupCode: 'PC-2084', method: 'Cash', lines: [{ productId: 'pr4', qty: 1, unitPrice: 390 }] },
  { id: 'seed-order-picked-up', placedAt: '@D-3T11:05:00', status: 'pickedUp', pickupCode: 'PC-6641', method: 'Card', lines: [{ productId: 'pr8', qty: 1, unitPrice: 760 }, { productId: 'pr12', qty: 2, unitPrice: 380 }] },
  { id: 'seed-order-pending-payment', placedAt: '@D+0T09:05:00', status: 'pendingPayment', pickupCode: 'PC-5520', method: 'GCash', lines: [{ productId: 'pr13', qty: 1, unitPrice: 980 }] },
  { id: 'seed-order-cancelled', placedAt: '@D-2T13:25:00', status: 'cancelled', pickupCode: 'PC-3907', method: 'GCash', lines: [{ productId: 'pr1', qty: 1, unitPrice: 1240 }] },
];

const EXTRA_REMINDERS: Row[] = [
  { id: 'extra-grooming-luna', petId: 'p4', type: 'grooming', label: 'Full Groom follow-up due', dueAt: '@D+4', status: 'pending', source: 'Full Grooming' },
  { id: 'extra-vaccine-coco', petId: 'p3', type: 'vaccine', label: 'Rabies booster due', dueAt: '@D-2', status: 'sent', source: 'Rabies', sentAt: '@D-2T09:00:00' },
];

// Ids an earlier partial seed already created live; reuse them for the
// corresponding mirror row instead of duplicating the display row.
const LEGACY_ID: Record<string, string> = {
  'ap-req-1': 'seed-appt-clinical',
  'ap-req-3': 'seed-appt-grooming',
  tc1: 'seed-triage-biscuit-limping',
  th_clinic: 'seed-thread-clinic',
  m1: 'seed-msg-clinic-1', m2: 'seed-msg-clinic-2',
  m3: 'seed-msg-clinic-3', m4: 'seed-msg-clinic-4',
  wl1: 'seed-waitlist-1',
};
const seedId = (frontendId: string) => LEGACY_ID[frontendId] ?? `seed-${frontendId}`;

// ---------------------------------------------------------------- seed

export interface SeedUsers { admin: User; doctor: User; staff: User }

export async function seedDemoData(
  prisma: PrismaClient,
  users: SeedUsers,
  now: Date = new Date(),
): Promise<Record<string, number>> {
  const today = manilaToday(now);
  const counts: Record<string, number> = {};
  const bump = (key: string, n = 1) => { counts[key] = (counts[key] ?? 0) + n; };
  const dt = (v: string) => resolveDateTime(v, today);
  const d = (v: string) => resolveDate(v, today);
  const txt = (v: string) => resolveText(v, today);

  // --- Ana Reyes, groomer (INVITED, unusable password; see header) ---
  const anaSeed = rows('staff').find((s) => s.id === 's3') as Row;
  const ana = await prisma.user.upsert({
    where: { email: 'ana.reyes@carepaws.test' },
    update: {},
    create: {
      id: 'seed-user-ana-reyes',
      email: 'ana.reyes@carepaws.test',
      passwordHash: await bcrypt.hash(randomBytes(32).toString('hex'), 12),
      name: anaSeed.name,
      role: 'STAFF_GROOMER',
      clinicalRole: 'GROOMER',
      status: 'INVITED',
      initials: anaSeed.initials,
      photoUrl: anaSeed.photoUrl,
      focus: anaSeed.focus,
      years: anaSeed.years,
      bio: anaSeed.bio,
      contact: anaSeed.contact,
      invitedAt: now,
    },
  });
  bump('users (incl. invited groomer)', 4);
  const staffById: Record<string, User> = {
    s1: users.doctor, s2: users.staff, s3: ana,
  };

  // Fill only missing profile/prefs fields on the seed accounts so
  // staff/team/profile screens display fully without clobbering edits.
  const allPrefs = {
    booking: true, triage: true, inbox: true, order: true,
    inventory: true, reminder: true, announcement: true, team: true,
  };
  const profileFill: Array<[User, Row]> = [
    [users.admin, { contact: '+63 917 555 0101', initials: 'J' }],
    [users.doctor, rows('staff').find((s) => s.id === 's1') as Row],
    [users.staff, rows('staff').find((s) => s.id === 's2') as Row],
    [ana, anaSeed],
  ];
  for (const [user, profile] of profileFill) {
    const fresh = await prisma.user.findUnique({ where: { id: user.id } });
    if (!fresh) continue;
    const patch: Row = {};
    for (const field of ['photoUrl', 'bio', 'focus', 'years', 'contact', 'initials']) {
      if ((fresh as Row)[field] == null && profile[field] != null) {
        patch[field] = profile[field];
      }
    }
    if (fresh.notificationPrefs == null) patch.notificationPrefs = allPrefs;
    if (Object.keys(patch).length > 0) {
      await prisma.user.update({ where: { id: user.id }, data: patch });
    }
  }

  // --- clients (owners) ---
  const clientByOwnerId = new Map<string, Row>();
  for (const owner of rows('owners')) {
    const phoneDigits = String(owner.phone).replace(/\D/g, '');
    const row = await prisma.client.upsert({
      where: { phoneDigits },
      update: { joinedAt: dt(owner.joinedAt) },
      create: {
        id: seedId(owner.id),
        name: owner.name, phone: owner.phone, phoneDigits,
        email: owner.email, address: owner.address,
        unlinkedPets: owner.unlinkedPets ?? [],
        joinedAt: dt(owner.joinedAt),
        visitCount: owner.visitCount,
        lifetimeSpend: owner.lifetimeSpend,
        noShows: owner.noShows,
      },
    });
    clientByOwnerId.set(owner.id, row as Row);
    bump('clients');
  }

  // --- pets + medical sub-records ---
  const ownerOfPet = new Map<string, Row>();
  for (const owner of rows('owners')) {
    for (const petId of owner.petIds ?? []) ownerOfPet.set(petId, owner);
  }
  const petById = new Map<string, Row>();
  const authorByName: Record<string, string> = {
    'Dr. Rafael Alvarez': users.doctor.id,
    'Miguel Cruz': users.staff.id,
    'Ana Reyes': ana.id,
  };
  for (const pet of rows('pets')) {
    const owner = ownerOfPet.get(pet.id) as Row;
    const client = clientByOwnerId.get(owner.id) as Row;
    const fields = {
      name: pet.name,
      species: upper<'DOG' | 'CAT'>(pet.species),
      breed: pet.breed, sex: pet.sex,
      birthDate: dt(pet.birthDate),
      weightKg: pet.weightKg,
      microchip: pet.microchip, photoUrl: pet.photoUrl,
      allergies: pet.allergies ?? [],
      chronicConditions: pet.chronicConditions ?? [],
      ownerId: client.id,
      ownerName: owner.name, ownerPhone: owner.phone,
      ownerEmail: owner.email, ownerAddress: owner.address,
      vitals: resolveDeep(pet.vitals ?? null, today),
      docs: resolveDeep(pet.docs ?? null, today),
    };
    const existing = await prisma.pet.findFirst({
      where: { ownerId: client.id, name: pet.name },
    });
    let row: Row;
    if (existing) {
      const patch: Row = { birthDate: fields.birthDate };
      for (const field of ['microchip', 'photoUrl', 'vitals', 'docs'] as const) {
        if ((existing as Row)[field] == null) patch[field] = fields[field];
      }
      if ((existing.allergies ?? []).length === 0) patch.allergies = fields.allergies;
      if ((existing.chronicConditions ?? []).length === 0) {
        patch.chronicConditions = fields.chronicConditions;
      }
      row = (await prisma.pet.update({
        where: { id: existing.id }, data: patch,
      })) as Row;
    } else {
      row = (await prisma.pet.create({
        data: { id: seedId(pet.id), petCode: pet.petCode, ...fields },
      })) as Row;
    }
    petById.set(pet.id, row);
    bump('pets');

    for (const visit of pet.visits ?? []) {
      await prisma.visitNote.upsert({
        where: { id: seedId(visit.id) },
        update: { date: d(visit.date) },
        create: {
          id: seedId(visit.id), petId: row.id,
          authorId: authorByName[visit.vet] ?? null,
          date: d(visit.date), vet: visit.vet,
          subjective: txt(visit.subjective), objective: txt(visit.objective),
          assessment: txt(visit.assessment), plan: txt(visit.plan),
          dischargeInstructions: txt(visit.dischargeInstructions),
          consentSigned: visit.consentSigned,
        },
      });
      bump('visitNotes');
    }
    for (const vacc of pet.vaccinations ?? []) {
      await prisma.vaccination.upsert({
        where: { id: seedId(vacc.id) },
        update: { dateGiven: d(vacc.dateGiven), dueDate: d(vacc.dueDate) },
        create: {
          id: seedId(vacc.id), petId: row.id, name: vacc.name,
          dateGiven: d(vacc.dateGiven), dueDate: d(vacc.dueDate),
        },
      });
      bump('vaccinations');
    }
    for (const lab of pet.labResults ?? []) {
      await prisma.labResult.upsert({
        where: { id: seedId(lab.id) },
        update: { date: d(lab.date) },
        create: {
          id: seedId(lab.id), petId: row.id, name: lab.name,
          date: d(lab.date), result: txt(lab.result), flag: upper(lab.flag),
        },
      });
      bump('labResults');
    }
    for (const rx of pet.prescriptions ?? []) {
      await prisma.prescription.upsert({
        where: { id: seedId(rx.id) },
        update: { date: d(rx.date) },
        create: {
          id: seedId(rx.id), petId: row.id, medication: rx.medication,
          dosage: rx.dosage, instructions: txt(rx.instructions),
          date: d(rx.date),
        },
      });
      bump('prescriptions');
    }
    for (const [i, w] of (pet.weightHistory ?? []).entries()) {
      await prisma.weightEntry.upsert({
        where: { id: `seed-${pet.id}-weight-${i + 1}` },
        update: { date: d(w.date) },
        create: {
          id: `seed-${pet.id}-weight-${i + 1}`, petId: row.id,
          date: d(w.date), kg: w.kg,
        },
      });
      bump('weightEntries');
    }
    for (const [i, flag] of (pet.allergyFlags ?? []).entries()) {
      await prisma.allergyFlag.upsert({
        where: { id: `seed-${pet.id}-allergy-${i + 1}` },
        update: {},
        create: {
          id: `seed-${pet.id}-allergy-${i + 1}`, petId: row.id,
          allergen: flag.allergen, severity: upper(flag.severity),
          note: txt(flag.note),
        },
      });
      bump('allergyFlags');
    }
    for (const entry of pet.timeline ?? []) {
      await prisma.timelineEntry.upsert({
        where: { id: `seed-${pet.id}-${entry.id}` },
        update: { date: d(entry.date) },
        create: {
          id: `seed-${pet.id}-${entry.id}`, petId: row.id,
          date: d(entry.date), title: entry.title, detail: txt(entry.detail),
          role: entry.role === 'vet' ? 'VET'
            : entry.role === 'groomer' ? 'GROOMER' : 'VET_ASSISTANT',
          staffName: entry.staffName,
        },
      });
      bump('timelineEntries');
    }
  }

  // --- appointments (+ extras) ---
  const serviceById = new Map(rows('services').map((s) => [s.id, s]));
  const appointmentRowId = new Map<string, string>();
  for (const appt of [...rows('appointments'), ...EXTRA_APPOINTMENTS]) {
    const service = serviceById.get(appt.serviceId) as Row;
    const id = seedId(appt.id);
    await prisma.appointment.upsert({
      where: { id },
      update: { start: dt(appt.start) },
      create: {
        id,
        petId: (petById.get(appt.petId) as Row).id,
        serviceId: appt.serviceId,
        serviceName: service.name,
        serviceKind: service.role === 'groomer' ? 'GROOMING' : 'CLINICAL',
        staffId: staffById[appt.staffId].id,
        start: dt(appt.start),
        durationMinutes: appt.durationMinutes,
        status: APPT_STATUS[appt.status],
        price: appt.price,
        sickPet: appt.sickPet ?? false,
        triageSummary: appt.triageSummary ? txt(appt.triageSummary) : null,
        cancelNote: appt.cancelNote ?? null,
      },
    });
    appointmentRowId.set(appt.id, id);
    bump('appointments');
  }

  // --- waiting room queue (mirror + waiting/done extras) ---
  const doneInvoice = await prisma.invoice.upsert({
    where: { id: 'seed-invoice-queue-done' },
    update: { visitDate: today, issuedAt: dt('@D+0T09:05:00'), dueAt: dt('@D+7T00:00:00') },
    create: {
      id: 'seed-invoice-queue-done',
      ownerId: (clientByOwnerId.get('o5') as Row).id,
      petName: 'Pepper',
      ownerName: (ownerOfPet.get('p5') as Row).name,
      ownerEmail: (ownerOfPet.get('p5') as Row).email,
      visitDate: today, description: 'Health Checkup', amount: 650,
      status: 'UNPAID', issuedAt: dt('@D+0T09:05:00'), dueAt: dt('@D+7T00:00:00'),
    },
  });
  bump('invoices');
  const queueRows: Row[] = [
    ...rows('waitingEntries'),
    { id: 'extra-waiting', appointmentId: 'extra-today-waiting', queueNumber: 2, stage: 'waiting', checkedInAt: '@D+0T10:52:00' },
    { id: 'extra-done', appointmentId: 'extra-today-done', queueNumber: 3, stage: 'done', checkedInAt: '@D+0T08:24:00', invoiceId: doneInvoice.id },
  ];
  for (const entry of queueRows) {
    const appointmentId = appointmentRowId.get(entry.appointmentId) as string;
    await prisma.waitingEntry.upsert({
      where: { appointmentId },
      update: { checkedInAt: dt(entry.checkedInAt) },
      create: {
        id: seedId(entry.id), appointmentId,
        queueNumber: entry.queueNumber,
        stage: entry.stage === 'inRoom' ? 'IN_ROOM' : upper<'WAITING' | 'DONE'>(entry.stage),
        checkedInAt: dt(entry.checkedInAt),
        invoiceId: entry.invoiceId ?? null,
      },
    });
    bump('waitingEntries');
  }

  // --- waitlist / availability / recurring ---
  for (const entry of rows('waitlist')) {
    await prisma.waitlistEntry.upsert({
      where: { id: seedId(entry.id) },
      update: { addedAt: dt(entry.addedAt) },
      create: {
        id: seedId(entry.id), petName: entry.petName,
        contact: entry.contact, note: entry.note ?? null,
        notified: entry.notified ?? false, addedAt: dt(entry.addedAt),
      },
    });
    bump('waitlist');
  }
  for (const avail of rows('availability')) {
    const staffId = staffById[avail.staffId].id;
    await prisma.staffAvailability.upsert({
      where: { staffId },
      update: {},
      create: { id: `seed-availability-${avail.staffId}`, staffId, days: avail.days },
    });
    bump('availability');
  }
  for (const rule of rows('recurringRules')) {
    const service = serviceById.get(rule.serviceId) as Row;
    await prisma.recurringRule.upsert({
      where: { id: seedId(rule.id) },
      update: {},
      create: {
        id: seedId(rule.id), label: rule.label,
        petId: (petById.get(rule.petId) as Row).id,
        serviceId: rule.serviceId, serviceName: service.name,
        serviceKind: service.role === 'groomer' ? 'GROOMING' : 'CLINICAL',
        staffId: staffById[rule.staffId].id,
        weekday: rule.weekday, time: rule.time,
        frequency: upper(rule.frequency), status: upper<'ACTIVE' | 'PAUSED'>(rule.status),
      },
    });
    bump('recurringRules');
  }

  // --- reminders (+ extras) ---
  for (const reminder of [...rows('reminders'), ...EXTRA_REMINDERS]) {
    await prisma.reminder.upsert({
      where: { id: seedId(reminder.id) },
      update: {
        dueAt: d(reminder.dueAt),
        sentAt: reminder.sentAt ? dt(reminder.sentAt) : null,
      },
      create: {
        id: seedId(reminder.id),
        petId: (petById.get(reminder.petId) as Row).id,
        type: upper(reminder.type), label: reminder.label,
        dueAt: d(reminder.dueAt), status: upper<'PENDING' | 'SENT'>(reminder.status),
        source: reminder.source ? txt(reminder.source) : null,
        sentAt: reminder.sentAt ? dt(reminder.sentAt) : null,
      },
    });
    bump('reminders');
  }

  // --- triage ---
  for (const tc of rows('triageQueue')) {
    await prisma.triageCase.upsert({
      where: { id: seedId(tc.id) },
      update: {
        createdAt: dt(tc.createdAt),
        verdictAt: tc.verdictAt ? dt(tc.verdictAt) : null,
      },
      create: {
        id: seedId(tc.id),
        petId: (petById.get(tc.petId) as Row).id,
        summary: txt(tc.summary), urgency: upper(tc.urgency),
        recommendation: txt(tc.recommendation),
        route: tc.route === 'homeCare' ? 'HOME_CARE' : upper(tc.route),
        reviewStatus: upper<'NEW' | 'REVIEWED'>(tc.reviewStatus),
        verdict: tc.verdict ? upper<'CONFIRMED' | 'ADJUSTED' | 'DISMISSED'>(tc.verdict) : null,
        verdictById: tc.verdictBy ? staffById[tc.verdictBy].id : null,
        verdictNote: tc.verdictNote ? txt(tc.verdictNote) : null,
        verdictAt: tc.verdictAt ? dt(tc.verdictAt) : null,
        previousUrgency: tc.verdict ? upper<'LOW' | 'MODERATE' | 'HIGH' | 'URGENT'>(tc.urgency) : null,
        createdAt: dt(tc.createdAt),
      },
    });
    bump('triageCases');
  }

  // --- inbox threads + messages ---
  for (const thread of rows('threads')) {
    await prisma.thread.upsert({
      where: { id: seedId(thread.id) },
      update: {},
      create: {
        id: seedId(thread.id), title: thread.title,
        subtitle: thread.subtitle, badge: thread.badge ?? null,
        unread: thread.unread ?? false,
        assigneeId: thread.id === 'th_clinic' ? users.staff.id : null,
      },
    });
    bump('threads');
  }
  for (const message of rows('threadMessages')) {
    await prisma.threadMessage.upsert({
      where: { id: seedId(message.id) },
      update: { at: dt(message.at) },
      create: {
        id: seedId(message.id),
        threadId: seedId(message.threadId),
        author: message.author === 'ai' ? 'AI'
          : message.author === 'vet' ? 'VET'
          : message.author === 'groomer' ? 'GROOMER' : 'VET_ASSISTANT',
        authorUserId: message.id === 'm3' ? users.staff.id : null,
        text: txt(message.text), at: dt(message.at),
        kind: message.kind === 'triageHandoff' ? 'TRIAGE_HANDOFF' : upper<'TEXT' | 'IMAGE' | 'SYSTEM'>(message.kind),
        petId: message.petId ? (petById.get(message.petId) as Row).id : null,
        sentByMe: message.sentByMe ?? false,
      },
    });
    bump('threadMessages');
  }

  // --- commerce: products, batches, suppliers, POs, orders, refunds ---
  for (const product of rows('products')) {
    await prisma.product.upsert({
      where: { id: product.id },
      update: {},
      create: {
        id: product.id, name: product.name,
        priceCentavos: Math.round(product.price * 100),
        stock: product.stock, restricted: product.restricted,
        need: product.need, category: product.category,
        signoffById: product.restricted ? users.doctor.id : null,
        signoffAt: product.restricted ? dt('@D-14T10:00:00') : null,
      },
    });
    bump('products');
  }
  for (const batch of rows('productBatches')) {
    await prisma.productBatch.upsert({
      where: { id: batch.id },
      update: { expiry: d(batch.expiry) },
      create: {
        id: batch.id, productId: batch.productId,
        batchCode: batch.batchCode, expiry: d(batch.expiry), qty: batch.qty,
      },
    });
    bump('productBatches');
  }
  for (const supplier of rows('suppliers')) {
    await prisma.supplier.upsert({
      where: { id: supplier.id },
      update: {},
      create: {
        id: supplier.id, name: supplier.name, contact: supplier.contact,
        phone: supplier.phone, email: supplier.email,
      },
    });
    bump('suppliers');
    for (const productId of supplier.productIds ?? []) {
      await prisma.supplierProduct.upsert({
        where: { supplierId_productId: { supplierId: supplier.id, productId } },
        update: {},
        create: { supplierId: supplier.id, productId },
      });
      bump('supplierProducts');
    }
  }
  for (const po of rows('purchaseOrders')) {
    await prisma.purchaseOrder.upsert({
      where: { id: po.id },
      update: { createdAt: dt(po.createdAt) },
      create: {
        id: po.id, supplierId: po.supplierId, status: upper<'DRAFT' | 'SENT' | 'RECEIVED'>(po.status),
        createdAt: dt(po.createdAt),
        lines: {
          create: (po.lines as Row[]).map((line, i) => ({
            id: `seed-${po.id}-line-${i + 1}`,
            productId: line.productId, qty: line.qty,
            unitPriceCentavos: Math.round(line.unitPrice * 100),
          })),
        },
      },
    });
    bump('purchaseOrders');
    bump('purchaseOrderLines', (po.lines as Row[]).length);
  }
  for (const order of [...rows('orders'), ...EXTRA_ORDERS]) {
    const id = order.id.startsWith('seed-') ? order.id : order.id;
    await prisma.order.upsert({
      where: { id },
      update: { placedAt: dt(order.placedAt) },
      create: {
        id, placedAt: dt(order.placedAt),
        status: ORDER_STATUS[order.status],
        pickupCode: order.pickupCode, method: order.method,
        lines: {
          create: (order.lines as Row[]).map((line, i) => ({
            id: `seed-${id}-line-${i + 1}`,
            productId: line.productId, qty: line.qty,
            unitPriceCentavos: Math.round(line.unitPrice * 100),
          })),
        },
      },
    });
    bump('orders');
    bump('orderLines', (order.lines as Row[]).length);
  }
  const refundRows: Row[] = [
    ...rows('refunds'),
    { id: 'extra-cancelled', orderId: 'seed-order-cancelled', amount: 1240, reason: 'Order cancelled before pickup — full refund.', at: '@D-2T14:00:00', by: 'Joanne' },
  ];
  for (const refund of refundRows) {
    await prisma.refund.upsert({
      where: { id: seedId(refund.id) },
      update: { at: dt(refund.at) },
      create: {
        id: seedId(refund.id), orderId: refund.orderId,
        amountCentavos: Math.round(refund.amount * 100),
        reason: txt(refund.reason), at: dt(refund.at), by: refund.by,
      },
    });
    bump('refunds');
  }

  // --- invoices ---
  for (const invoice of rows('invoices')) {
    const owner = rows('owners').find((o) => o.id === invoice.ownerId) as Row;
    await prisma.invoice.upsert({
      where: { id: seedId(invoice.id) },
      update: {
        visitDate: d(invoice.visitDate),
        issuedAt: dt(invoice.issuedAt), dueAt: dt(invoice.dueAt),
        paidAt: invoice.paidAt ? dt(invoice.paidAt) : null,
      },
      create: {
        id: seedId(invoice.id),
        ownerId: (clientByOwnerId.get(invoice.ownerId) as Row).id,
        petName: invoice.petName, ownerName: owner.name,
        ownerEmail: owner.email,
        visitDate: d(invoice.visitDate), description: invoice.description,
        amount: invoice.amount, status: upper<'PAID' | 'UNPAID' | 'OVERDUE'>(invoice.status),
        issuedAt: dt(invoice.issuedAt), dueAt: dt(invoice.dueAt),
        paidAt: invoice.paidAt ? dt(invoice.paidAt) : null,
        method: invoice.method ? upper<'CASH' | 'CARD' | 'GCASH'>(invoice.method) : null,
      },
    });
    bump('invoices');
  }

  // --- comms/admin ---
  const settings = D.settings as Row;
  await prisma.clinicSettings.upsert({
    where: { id: 'current' },
    update: {},
    create: {
      id: 'current',
      clinicName: settings.clinic.name,
      clinicPhone: settings.clinic.phone,
      clinicAddress: settings.clinic.address,
      clinicHours: settings.clinic.hours,
      slotMinutes: settings.booking.slotMinutes,
      reminderLeadHours: settings.booking.reminderLeadHours,
      notifBookingRequests: settings.notifications.bookingRequests,
      notifTriageAlerts: settings.notifications.triageAlerts,
      notifPickupReady: settings.notifications.pickupReady,
      appearance: settings.appearance,
    },
  });
  bump('clinicSettings');

  for (const announcement of rows('announcements')) {
    await prisma.announcement.upsert({
      where: { id: announcement.id },
      update: {
        createdAt: dt(announcement.createdAt),
        sentAt: announcement.sentAt ? dt(announcement.sentAt) : null,
        scheduledFor: announcement.scheduledFor
          ? resolveWall(announcement.scheduledFor, today) : null,
      },
      create: {
        id: announcement.id, title: announcement.title,
        body: txt(announcement.body),
        audience: announcement.audience === 'all' ? 'ALL' : 'APP_USERS',
        status: upper<'DRAFT' | 'SCHEDULED' | 'SENT'>(announcement.status),
        scheduledFor: announcement.scheduledFor
          ? resolveWall(announcement.scheduledFor, today) : null,
        sentAt: announcement.sentAt ? dt(announcement.sentAt) : null,
        audienceCount: announcement.audienceCount ?? null,
        createdAt: dt(announcement.createdAt),
      },
    });
    bump('announcements');
  }
  for (const notification of rows('notifications')) {
    await prisma.clinicNotification.upsert({
      where: { id: notification.id },
      update: { at: dt(notification.at), dedupeKey: `seed-notif-${notification.id}` },
      create: {
        id: notification.id, kind: upper(notification.kind),
        title: notification.title, body: txt(notification.body),
        at: dt(notification.at), read: notification.read,
        href: notification.href, urgent: notification.urgent ?? null,
        reminderScope: notification.reminderScope
          ? upper<'CLINICAL' | 'GROOMING'>(notification.reminderScope) : null,
        dedupeKey: `seed-notif-${notification.id}`,
        event: 'seed-demo',
      },
    });
    bump('notifications');
  }
  for (const template of rows('messageTemplates')) {
    await prisma.messageTemplate.upsert({
      where: { id: template.id },
      update: {},
      create: {
        id: template.id, name: template.name,
        channel: upper(template.channel), category: template.category,
        body: template.body,
      },
    });
    bump('messageTemplates');
  }
  for (const leave of rows('leaveRequests')) {
    const member = staffById[leave.memberId];
    await prisma.leaveRequest.upsert({
      where: { id: leave.id === 'lr1' ? 'lr1' : seedId(leave.id) },
      update: {
        memberId: member.id, memberName: leave.memberName,
        startDate: d(leave.startDate), endDate: d(leave.endDate),
        decidedAt: leave.decidedAt ? dt(leave.decidedAt) : null,
      },
      create: {
        id: leave.id === 'lr1' ? 'lr1' : seedId(leave.id),
        memberId: member.id, memberName: leave.memberName,
        kind: leave.kind === 'shiftSwap' ? 'SHIFT_SWAP' : 'LEAVE',
        startDate: d(leave.startDate), endDate: d(leave.endDate),
        reason: txt(leave.reason), status: upper<'PENDING' | 'APPROVED' | 'DECLINED'>(leave.status),
        decidedBy: leave.decidedBy ?? null,
        decidedAt: leave.decidedAt ? dt(leave.decidedAt) : null,
      },
    });
    bump('leaveRequests');
  }
  for (const feedback of rows('feedbacks')) {
    await prisma.feedback.upsert({
      where: { id: feedback.id === 'fb1' ? 'fb1' : seedId(feedback.id) },
      update: { createdAt: dt(feedback.createdAt) },
      create: {
        id: feedback.id === 'fb1' ? 'fb1' : seedId(feedback.id),
        ownerId: (clientByOwnerId.get(feedback.ownerId) as Row).id,
        petName: feedback.petName, rating: feedback.rating,
        comment: txt(feedback.comment),
        serviceId: feedback.serviceId ?? null,
        createdAt: dt(feedback.createdAt),
      },
    });
    bump('feedback');
  }
  for (const [i, branch] of rows('branches').entries()) {
    await prisma.branch.upsert({
      where: { id: branch.id },
      update: {},
      create: {
        id: branch.id, name: branch.name, address: branch.address,
        phone: branch.phone, hours: branch.hours, sortOrder: i,
      },
    });
    bump('branches');
  }
  for (const entry of rows('auditLog')) {
    await prisma.auditEntry.upsert({
      where: { id: seedId(entry.id) },
      update: { at: dt(entry.at) },
      create: {
        id: seedId(entry.id), at: dt(entry.at),
        actorId: authorByName[entry.actor]
          ?? (entry.actor === 'Joanne' ? users.admin.id : null),
        actorName: entry.actor, action: entry.action,
        target: txt(entry.target), detail: txt(entry.detail),
      },
    });
    bump('auditEntries');
  }

  return counts;
}
