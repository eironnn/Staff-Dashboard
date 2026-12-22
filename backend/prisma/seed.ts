/**
 * Seed: exactly one admin (Joanne) + doctor + staff/groomer demo accounts,
 * passwords from env (never hard-coded), plus two sample pets/appointments so
 * the thin slice is demoable. Refuses to create a second admin.
 *
 * Run: npm run seed   (requires DATABASE_URL + SEED_*_PASSWORD in .env)
 */
import { PrismaClient, type AccessRole, type ClinicalRole } from '@prisma/client';
import * as bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

export function assertSingleAdmin(
  existingAdminEmail: string | null,
  seedAdminEmail: string,
): void {
  if (
    existingAdminEmail &&
    existingAdminEmail.toLowerCase() !== seedAdminEmail.toLowerCase()
  ) {
    throw new Error(
      `Refusing to seed a second admin: ${existingAdminEmail} is already the single admin.`,
    );
  }
}

function required(name: string): string {
  const value = process.env[name];
  if (!value || value.startsWith('<')) {
    throw new Error(`${name} must be set in backend/.env before seeding.`);
  }
  if (name.endsWith('_PASSWORD') && value.length < 8) {
    throw new Error(`${name} must be at least 8 characters.`);
  }
  return value;
}

interface SeedAccount {
  email: string;
  password: string;
  name: string;
  role: AccessRole;
  clinicalRole: ClinicalRole | null;
  initials: string;
  focus?: string;
  years?: number;
  contact?: string;
}

async function upsertAccount(account: SeedAccount) {
  const passwordHash = await bcrypt.hash(account.password, 12);
  return prisma.user.upsert({
    where: { email: account.email.toLowerCase() },
    update: { passwordHash, status: 'ACTIVE', deactivatedAt: null },
    create: {
      email: account.email.toLowerCase(),
      passwordHash,
      name: account.name,
      role: account.role,
      clinicalRole: account.clinicalRole,
      initials: account.initials,
      focus: account.focus ?? null,
      years: account.years ?? null,
      contact: account.contact ?? null,
      status: 'ACTIVE',
    },
  });
}

async function main(): Promise<void> {
  const adminEmail = required('SEED_ADMIN_EMAIL');
  const existingAdmin = await prisma.user.findFirst({
    where: { role: 'ADMIN' },
    select: { email: true },
  });
  assertSingleAdmin(existingAdmin?.email ?? null, adminEmail);

  const admin = await upsertAccount({
    email: adminEmail,
    password: required('SEED_ADMIN_PASSWORD'),
    name: 'Joanne',
    role: 'ADMIN',
    clinicalRole: null,
    initials: 'J',
  });
  const doctor = await upsertAccount({
    email: required('SEED_DOCTOR_EMAIL'),
    password: required('SEED_DOCTOR_PASSWORD'),
    name: 'Dr. Rafael Alvarez',
    role: 'DOCTOR',
    clinicalRole: 'VET',
    initials: 'RA',
    focus: 'Internal medicine, dermatology',
    years: 14,
    contact: '+63 917 555 0142',
  });
  const staff = await upsertAccount({
    email: required('SEED_STAFF_EMAIL'),
    password: required('SEED_STAFF_PASSWORD'),
    name: 'Miguel Cruz',
    role: 'STAFF_GROOMER',
    clinicalRole: 'VET_ASSISTANT',
    initials: 'MC',
    focus: 'Vaccinations, microchipping, client care',
    years: 6,
    contact: '+63 917 555 0143',
  });

  // Clients (module 3) mirroring the frontend seed owners o1/o2.
  const maria = await prisma.client.upsert({
    where: { phoneDigits: '639175550201' },
    update: {},
    create: {
      name: 'Maria Santos',
      phone: '+63 917 555 0201',
      phoneDigits: '639175550201',
      email: 'maria.santos@test.com',
      address: '24 Annapolis St, Greenhills',
      visitCount: 12,
      lifetimeSpend: 9840,
      noShows: 1,
    },
  });
  const diego = await prisma.client.upsert({
    where: { phoneDigits: '639175550211' },
    update: {},
    create: {
      name: 'Diego Ramos',
      phone: '+63 917 555 0211',
      phoneDigits: '639175550211',
      email: 'diego.ramos@test.com',
      address: '8 Missouri St, Greenhills',
      visitCount: 8,
      lifetimeSpend: 7120,
      noShows: 0,
    },
  });

  const biscuit = await prisma.pet.upsert({
    where: { petCode: 'CP-0001' },
    update: { ownerId: maria.id },
    create: {
      name: 'Biscuit',
      species: 'DOG',
      breed: 'Golden Retriever',
      sex: 'Male',
      birthDate: new Date('2021-03-14'),
      weightKg: 28.4,
      petCode: 'CP-0001',
      ownerId: maria.id,
      ownerName: maria.name,
      ownerPhone: maria.phone,
      ownerEmail: maria.email,
      ownerAddress: maria.address,
    },
  });
  const mochi = await prisma.pet.upsert({
    where: { petCode: 'CP-0002' },
    update: { ownerId: diego.id },
    create: {
      name: 'Mochi',
      species: 'CAT',
      breed: 'Domestic Shorthair',
      sex: 'Female',
      birthDate: new Date('2022-07-02'),
      weightKg: 4.6,
      petCode: 'CP-0002',
      ownerId: diego.id,
      ownerName: diego.name,
      ownerPhone: diego.phone,
      ownerEmail: diego.email,
      ownerAddress: diego.address,
    },
  });

  // Sample patient record + reminder so module 3 is demoable.
  await prisma.visitNote.upsert({
    where: { id: 'seed-visit-biscuit-1' },
    update: {},
    create: {
      id: 'seed-visit-biscuit-1',
      petId: biscuit.id,
      authorId: doctor.id,
      date: '2026-12-10',
      vet: doctor.name,
      subjective: 'Owner reports reduced appetite for two days.',
      objective: 'Temp 38.6C, mild dehydration, abdomen non-painful.',
      assessment: 'Likely dietary indiscretion; monitor.',
      plan: 'Bland diet 3 days, recheck if vomiting persists.',
      dischargeInstructions: 'Small frequent meals; return if lethargic.',
      consentSigned: true,
    },
  });
  await prisma.vaccination.upsert({
    where: { id: 'seed-vacc-biscuit-rabies' },
    update: {},
    create: {
      id: 'seed-vacc-biscuit-rabies',
      petId: biscuit.id,
      name: 'Anti-rabies',
      dateGiven: '2026-01-15',
      dueDate: '2027-01-15',
    },
  });
  await prisma.reminder.upsert({
    where: { id: 'seed-reminder-biscuit-rabies' },
    update: {},
    create: {
      id: 'seed-reminder-biscuit-rabies',
      petId: biscuit.id,
      type: 'VACCINE',
      label: 'Anti-rabies booster due',
      dueAt: '2027-01-15',
      status: 'PENDING',
      source: 'Anti-rabies',
    },
  });

  await prisma.appointment.upsert({
    where: { id: 'seed-appt-clinical' },
    update: {},
    create: {
      id: 'seed-appt-clinical',
      petId: biscuit.id,
      serviceId: 'sv1',
      serviceName: 'Vet Consultation',
      serviceKind: 'CLINICAL',
      staffId: doctor.id,
      start: new Date(Date.now() + 24 * 60 * 60 * 1000),
      durationMinutes: 30,
      status: 'REQUEST_PENDING',
      price: 850,
      sickPet: true,
      triageSummary: 'Sample triage summary from seed data.',
    },
  });
  await prisma.appointment.upsert({
    where: { id: 'seed-appt-grooming' },
    update: {},
    create: {
      id: 'seed-appt-grooming',
      petId: mochi.id,
      serviceId: 'sv5',
      serviceName: 'Bath & Brush',
      serviceKind: 'GROOMING',
      staffId: staff.id,
      start: new Date(Date.now() + 48 * 60 * 60 * 1000),
      durationMinutes: 60,
      status: 'REQUEST_PENDING',
      price: 750,
    },
  });

  // Weekly hours mirroring the frontend seed (Mon-Sat doctor, Tue-Sat staff).
  const fullWeek = (enabledDays: number[], start: string, end: string) =>
    [0, 1, 2, 3, 4, 5, 6].map((day) => ({
      day,
      enabled: enabledDays.includes(day),
      blocks: enabledDays.includes(day) ? [{ start, end }] : [],
    }));
  await prisma.staffAvailability.upsert({
    where: { staffId: doctor.id },
    update: {},
    create: {
      staffId: doctor.id,
      days: fullWeek([0, 1, 2, 3, 4, 5], '09:00', '18:00'),
    },
  });
  await prisma.staffAvailability.upsert({
    where: { staffId: staff.id },
    update: {},
    create: {
      staffId: staff.id,
      days: fullWeek([1, 2, 3, 4, 5], '09:00', '17:00'),
    },
  });
  await prisma.waitlistEntry.upsert({
    where: { id: 'seed-waitlist-1' },
    update: {},
    create: {
      id: 'seed-waitlist-1',
      petName: 'Luna',
      contact: '+63 917 555 0322',
      note: 'Saturday morning grooming slot',
    },
  });
  await prisma.recurringRule.upsert({
    where: { id: 'seed-recurring-1' },
    update: {},
    create: {
      id: 'seed-recurring-1',
      label: 'Biscuit monthly checkup',
      petId: biscuit.id,
      serviceId: 'sv3',
      serviceName: 'Health Checkup',
      serviceKind: 'CLINICAL',
      staffId: doctor.id,
      weekday: 0,
      time: '10:00',
      frequency: 'BIWEEKLY',
      status: 'ACTIVE',
    },
  });

  // Triage + inbox (module 4) mirroring the frontend seed tc1 / th_clinic.
  await prisma.triageCase.upsert({
    where: { id: 'seed-triage-biscuit-limping' },
    update: {},
    create: {
      id: 'seed-triage-biscuit-limping',
      petId: biscuit.id,
      summary:
        'Limping on the front-left paw since yesterday morning; no swelling seen.',
      urgency: 'HIGH',
      recommendation: 'Book a visit at the clinic — a vet should take a look.',
      route: 'BOOK',
      reviewStatus: 'NEW',
    },
  });
  await prisma.triageCase.upsert({
    where: { id: 'seed-triage-mochi-appetite' },
    update: {},
    create: {
      id: 'seed-triage-mochi-appetite',
      petId: mochi.id,
      summary:
        'Eating less than usual for two days; still drinking water and using the litter box.',
      urgency: 'MODERATE',
      recommendation:
        'Chat with the clinic team — they can advise on the next step.',
      route: 'CHAT',
      reviewStatus: 'REVIEWED',
      verdict: 'CONFIRMED',
      verdictById: doctor.id,
      verdictNote: 'Matches AI read',
      verdictAt: new Date(),
      previousUrgency: 'MODERATE',
    },
  });
  const clinicThread = await prisma.thread.upsert({
    where: { id: 'seed-thread-clinic' },
    update: {},
    create: {
      id: 'seed-thread-clinic',
      title: 'Clinic team',
      subtitle: 'Miguel, Ana and Dr. Alvarez',
      badge: 'Usually replies in ~10 min',
      unread: true,
      assigneeId: staff.id,
    },
  });
  const seedMessages = [
    {
      id: 'seed-msg-clinic-1',
      author: 'VET_ASSISTANT' as const,
      authorUserId: null,
      text: 'Hi, quick question — Mochi has her grooming slot on Tuesday at 9:00 AM. Is the intake note about the matting behind her ears still current?',
      kind: 'TEXT' as const,
      petId: null,
      sentByMe: true,
    },
    {
      id: 'seed-msg-clinic-2',
      author: 'AI' as const,
      authorUserId: null,
      text: 'Health check for Biscuit (Golden Retriever): limping on the front-left paw since yesterday morning. Needs a visit.',
      kind: 'TRIAGE_HANDOFF' as const,
      petId: biscuit.id,
      sentByMe: false,
    },
    {
      id: 'seed-msg-clinic-3',
      author: 'VET_ASSISTANT' as const,
      authorUserId: staff.id,
      text: 'Got Biscuit’s health check — I’ll review the chart and reply here with a recommendation.',
      kind: 'TEXT' as const,
      petId: null,
      sentByMe: false,
    },
    {
      id: 'seed-msg-clinic-4',
      author: 'VET_ASSISTANT' as const,
      authorUserId: null,
      text: 'Thanks! Also — do you have the oatmeal shampoo back in stock yet?',
      kind: 'TEXT' as const,
      petId: null,
      sentByMe: true,
    },
  ];
  for (const [index, seedMessage] of seedMessages.entries()) {
    await prisma.threadMessage.upsert({
      where: { id: seedMessage.id },
      update: {},
      create: {
        ...seedMessage,
        threadId: clinicThread.id,
        at: new Date(Date.now() - (seedMessages.length - index) * 60_000),
      },
    });
  }

  console.log(
    `Seeded admin=${admin.email} doctor=${doctor.email} staff=${staff.email} (exactly one admin).`,
  );
}

if (require.main === module) {
  main()
    .catch((error) => {
      console.error(error);
      process.exit(1);
    })
    .finally(() => prisma.$disconnect());
}
