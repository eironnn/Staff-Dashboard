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

  // Commerce (module 5) mirroring the frontend seed pr1-pr6/sp1/sp3/
  // po1/po2/o1. Money in integer centavos (pesos x 100).
  const seedProducts = [
    { id: 'pr1', name: 'Grass-fed Lamb & Oat Adult Dog Food', priceCentavos: 124000, stock: 18, restricted: false, need: 'Food', category: 'food' },
    { id: 'pr2', name: 'Salmon & Sweet Potato Kitten Food', priceCentavos: 28500, stock: 40, restricted: false, need: 'Food', category: 'food' },
    { id: 'pr3', name: 'Freeze-dried Chicken Treats', priceCentavos: 32000, stock: 24, restricted: false, need: 'Food', category: 'food' },
    { id: 'pr4', name: 'Oatmeal & Honey Pet Shampoo', priceCentavos: 39000, stock: 0, restricted: false, need: 'Grooming', category: 'shampoo & grooming' },
    { id: 'pr6', name: 'Flea & Tick Spot-On (3 doses)', priceCentavos: 115000, stock: 9, restricted: true, need: 'Medicine', category: 'flea & tick' },
  ];
  for (const product of seedProducts) {
    await prisma.product.upsert({
      where: { id: product.id },
      update: {},
      create: product,
    });
  }
  const seedBatches = [
    { id: 'b1', productId: 'pr2', batchCode: 'SF-2407', expiry: '2026-10-05', qty: 6 },
    { id: 'b2', productId: 'pr6', batchCode: 'FT-2410', expiry: '2026-10-30', qty: 9 },
    { id: 'b3', productId: 'pr2', batchCode: 'SF-2411', expiry: '2026-11-10', qty: 20 },
    { id: 'b5', productId: 'pr1', batchCode: 'LB-2409', expiry: '2027-03-15', qty: 18 },
  ];
  for (const batch of seedBatches) {
    await prisma.productBatch.upsert({
      where: { id: batch.id },
      update: {},
      create: batch,
    });
  }
  const seedSuppliers = [
    { id: 'sp1', name: 'Manila Pet Supply Co.', contact: 'Rosa Lim', phone: '+63 917 555 0142', email: 'orders@mpetsupply.ph', productIds: ['pr1', 'pr2', 'pr3'] },
    { id: 'sp3', name: 'VetCare Pharma', contact: 'Dr. Liza Chua', phone: '+63 919 555 0377', email: 'supply@vetcarepharma.ph', productIds: ['pr6'] },
  ];
  for (const { productIds, ...supplier } of seedSuppliers) {
    await prisma.supplier.upsert({
      where: { id: supplier.id },
      update: {},
      create: supplier,
    });
    for (const productId of productIds) {
      await prisma.supplierProduct.upsert({
        where: {
          supplierId_productId: { supplierId: supplier.id, productId },
        },
        update: {},
        create: { supplierId: supplier.id, productId },
      });
    }
  }
  await prisma.purchaseOrder.upsert({
    where: { id: 'po1' },
    update: {},
    create: {
      id: 'po1',
      supplierId: 'sp1',
      status: 'DRAFT',
      lines: {
        create: [
          { productId: 'pr1', qty: 10, unitPriceCentavos: 112000 },
          { productId: 'pr3', qty: 12, unitPriceCentavos: 29000 },
        ],
      },
    },
  });
  await prisma.purchaseOrder.upsert({
    where: { id: 'po2' },
    update: {},
    create: {
      id: 'po2',
      supplierId: 'sp3',
      status: 'SENT',
      lines: {
        create: [{ productId: 'pr6', qty: 10, unitPriceCentavos: 104000 }],
      },
    },
  });
  await prisma.order.upsert({
    where: { id: 'o1' },
    update: {},
    create: {
      id: 'o1',
      status: 'PAID',
      pickupCode: 'PC-4820',
      method: 'GCash',
      lines: {
        create: [
          { productId: 'pr3', qty: 2, unitPriceCentavos: 32000 },
          { productId: 'pr2', qty: 3, unitPriceCentavos: 28500 },
        ],
      },
    },
  });
  await prisma.invoice.upsert({
    where: { id: 'seed-invoice-biscuit' },
    update: {},
    create: {
      id: 'seed-invoice-biscuit',
      ownerId: maria.id,
      petName: biscuit.name,
      ownerName: maria.name,
      ownerEmail: maria.email,
      visitDate: new Date().toISOString().slice(0, 10),
      description: 'Health checkup',
      amount: 650,
      status: 'UNPAID',
      dueAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    },
  });


  // Comms/admin (module 6): settings singleton, announcements,
  // notifications, templates, leave, feedback, branches — frontend seed.
  await prisma.clinicSettings.upsert({
    where: { id: 'current' },
    update: {},
    create: {
      id: 'current',
      clinicName: 'CarePaws Veterinary Clinic',
      clinicPhone: '+63 2 8712 4409',
      clinicAddress: 'Unit 12, Greenhills Shopping Centre, Shaw Blvd',
      clinicHours: 'Mon–Sat, 9:00 AM – 6:00 PM',
      slotMinutes: 30,
      reminderLeadHours: 24,
    },
  });
  await prisma.announcement.upsert({
    where: { id: 'an1' },
    update: {},
    create: {
      id: 'an1', title: 'Holiday hours for next week',
      body: 'The clinic will close early at 3:00 PM on Friday for the long weekend. Grooming slots that day move to Thursday — reply here and we will rebook you.',
      audience: 'ALL', status: 'DRAFT',
    },
  });
  await prisma.announcement.upsert({
    where: { id: 'an3' },
    update: {},
    create: {
      id: 'an3', title: 'Flu-season reminder',
      body: 'Flu season is here — keep vaccinations up to date, especially for senior pets and puppies. Ask us about boosters at your next visit.',
      audience: 'ALL', status: 'SENT', sentAt: new Date(),
      audienceCount: 1284,
    },
  });
  await prisma.clinicNotification.upsert({
    where: { id: 'n1' },
    update: {},
    create: {
      id: 'n1', kind: 'BOOKING',
      title: 'Booking request needs a decision',
      body: 'Biscuit — Vet Consultation, tomorrow 9:30 AM. The owner noted limping on the front-left paw.',
      href: '/bookings',
    },
  });
  await prisma.clinicNotification.upsert({
    where: { id: 'n2' },
    update: {},
    create: {
      id: 'n2', kind: 'TRIAGE', urgent: true,
      title: 'Urgent triage case awaiting review',
      body: 'Biscuit — limping on the front-left paw since yesterday, high urgency.',
      href: '/triage',
    },
  });
  await prisma.clinicNotification.upsert({
    where: { id: 'n5' },
    update: {},
    create: {
      id: 'n5', kind: 'ORDER', read: true,
      title: 'Order PC-9102 paid, needs preparation',
      body: 'Grass-fed Lamb & Oat Adult Dog Food × 1 — paid, waiting to be prepared.',
      href: '/orders',
    },
  });
  await prisma.messageTemplate.upsert({
    where: { id: 'mt1' },
    update: {},
    create: {
      id: 'mt1', name: 'Appointment reminder', channel: 'BOTH',
      category: 'Appointments',
      body: 'Hi {{ownerName}}! Just a friendly reminder: {{petName}}’s appointment is on {{date}}. Reply YES to confirm.',
    },
  });
  await prisma.messageTemplate.upsert({
    where: { id: 'mt4' },
    update: {},
    create: {
      id: 'mt4', name: 'Grooming reminder', channel: 'SMS',
      category: 'Grooming',
      body: 'Hi {{ownerName}}! It’s been a while — {{petName}} is due for a grooming session. Shall we book one in?',
    },
  });
  await prisma.leaveRequest.upsert({
    where: { id: 'lr1' },
    update: {},
    create: {
      id: 'lr1', memberId: staff.id, memberName: staff.name,
      kind: 'LEAVE', startDate: '2026-11-02', endDate: '2026-11-04',
      reason: 'Family trip to Baguio — flights already booked.',
      status: 'PENDING',
    },
  });
  await prisma.feedback.upsert({
    where: { id: 'fb1' },
    update: {},
    create: {
      id: 'fb1', ownerId: maria.id, petName: 'Biscuit', rating: 5,
      comment: 'Dr. Alvarez was thorough and explained everything before doing it. Biscuit barely noticed the shots.',
      serviceId: 'sv1',
    },
  });
  await prisma.branch.upsert({
    where: { id: 'br-main' },
    update: {},
    create: {
      id: 'br-main', name: 'CarePaws Greenhills (Main)',
      address: '148 Ortigas Ave, Greenhills, San Juan City',
      phone: '+63 2 8724 0101',
      hours: 'Mon–Sat 9:00 AM–7:00 PM · Sun 10:00 AM–4:00 PM',
      sortOrder: 0,
    },
  });
  await prisma.branch.upsert({
    where: { id: 'br-bgc' },
    update: {},
    create: {
      id: 'br-bgc', name: 'CarePaws BGC Satellite',
      address: 'Unit 3F, High Street South Corporate Plaza, BGC, Taguig City',
      phone: '+63 2 8845 0202',
      hours: 'Tue–Sat 10:00 AM–6:00 PM',
      sortOrder: 1,
    },
  });

  // Services catalog (sv1–sv7) + promo codes, mirroring lib/data.ts.
  // Upserts keep the catalog canonical on re-seed (name/duration/price/
  // role/active/sortOrder refreshed); nothing else is touched. The
  // migration inserts the same rows ON CONFLICT DO NOTHING so a fresh
  // migrate deploy works before seeding.
  const services: Array<{
    id: string; name: string; durationMinutes: number;
    priceCentavos: number; role: ClinicalRole; sortOrder: number;
  }> = [
    { id: 'sv1', name: 'Vet Consultation', durationMinutes: 30, priceCentavos: 85000, role: 'VET', sortOrder: 1 },
    { id: 'sv2', name: 'Vaccination', durationMinutes: 20, priceCentavos: 70000, role: 'VET_ASSISTANT', sortOrder: 2 },
    { id: 'sv3', name: 'Health Checkup', durationMinutes: 30, priceCentavos: 65000, role: 'VET', sortOrder: 3 },
    { id: 'sv4', name: 'Full Grooming', durationMinutes: 120, priceCentavos: 145000, role: 'GROOMER', sortOrder: 4 },
    { id: 'sv5', name: 'Bath & Brush', durationMinutes: 60, priceCentavos: 75000, role: 'GROOMER', sortOrder: 5 },
    { id: 'sv6', name: 'Nail Trim & Ears', durationMinutes: 20, priceCentavos: 35000, role: 'GROOMER', sortOrder: 6 },
    { id: 'sv7', name: 'Microchipping', durationMinutes: 15, priceCentavos: 120000, role: 'VET_ASSISTANT', sortOrder: 7 },
  ];
  for (const service of services) {
    const { id, ...fields } = service;
    await prisma.service.upsert({
      where: { id },
      update: { ...fields, active: true },
      create: { id, ...fields, active: true },
    });
  }
  const promoCodes = [
    { code: 'PAWELCOME10', label: '10% off your first visit', detail: 'New clients only. One use per pet.', sortOrder: 1 },
    { code: 'GROOM15', label: '15% off Full Grooming', detail: 'Any breed, every Tuesday.', sortOrder: 2 },
    { code: 'VETFREE', label: 'Free vet consult', detail: 'With any paid vaccination.', sortOrder: 3 },
  ];
  for (const promo of promoCodes) {
    const { code, ...fields } = promo;
    await prisma.promoCode.upsert({
      where: { code },
      update: { ...fields, active: true },
      create: { code, ...fields, active: true },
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
