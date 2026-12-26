/**
 * Seed: exactly one admin (Joanne) + doctor + staff/groomer demo accounts,
 * passwords from env (never hard-coded), the services catalog + promo
 * codes, and the full demo dataset (demo-seed.ts) mirroring every
 * frontend screen's collections. Refuses to create a second admin.
 * Idempotent: safe on every deploy (see demo-seed.ts header).
 *
 * Run: npm run seed   (requires DATABASE_URL + SEED_*_PASSWORD in .env)
 */
import { PrismaClient, type AccessRole, type ClinicalRole } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { seedDemoData } from './demo-seed';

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

  // Full demo dataset for every frontend screen (clients, pets,
  // appointments, triage, inbox, commerce, billing, comms/admin, ...).
  const demoCounts = await seedDemoData(prisma, { admin, doctor, staff });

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
  // Discount semantics mirror the labels (Slice C redemption). The
  // upsert refreshes discount fields but never usageLimit/remainingUses/
  // expiresAt, so re-seeding cannot resurrect spent uses.
  const promoCodes = [
    { code: 'PAWELCOME10', label: '10% off your first visit', detail: 'New clients only. One use per pet.', sortOrder: 1, discountType: 'PERCENT' as const, discountValue: 10, serviceId: null, oncePerPet: true },
    { code: 'GROOM15', label: '15% off Full Grooming', detail: 'Any breed, every Tuesday.', sortOrder: 2, discountType: 'PERCENT' as const, discountValue: 15, serviceId: 'sv4', oncePerPet: false },
    { code: 'VETFREE', label: 'Free vet consult', detail: 'With any paid vaccination.', sortOrder: 3, discountType: 'PERCENT' as const, discountValue: 100, serviceId: 'sv1', oncePerPet: false },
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
  console.log('Demo dataset:', JSON.stringify(demoCounts));
}

if (require.main === module) {
  main()
    .catch((error) => {
      console.error(error);
      process.exit(1);
    })
    .finally(() => prisma.$disconnect());
}
