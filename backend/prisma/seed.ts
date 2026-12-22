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

  const biscuit = await prisma.pet.upsert({
    where: { petCode: 'CP-0001' },
    update: {},
    create: {
      name: 'Biscuit',
      species: 'DOG',
      breed: 'Golden Retriever',
      sex: 'Male',
      birthDate: new Date('2021-03-14'),
      weightKg: 28.4,
      petCode: 'CP-0001',
      ownerName: 'Sample Owner',
    },
  });
  const mochi = await prisma.pet.upsert({
    where: { petCode: 'CP-0002' },
    update: {},
    create: {
      name: 'Mochi',
      species: 'CAT',
      breed: 'Domestic Shorthair',
      sex: 'Female',
      birthDate: new Date('2022-07-02'),
      weightKg: 4.6,
      petCode: 'CP-0002',
      ownerName: 'Sample Owner',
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
