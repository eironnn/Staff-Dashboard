/**
 * Seed: exactly one admin (Joanne) + doctor + staff/groomer demo accounts,
 * passwords from env (never hard-coded), the services catalog + promo
 * codes, and the full demo dataset (demo-seed.ts) mirroring every
 * frontend screen's collections. Refuses to create a second admin.
 * Optionally also seeds the single super admin from SUPER_ADMIN_EMAIL /
 * SUPER_ADMIN_PASSWORD (see resolveSuperAdminSeed) — the only way that
 * role is ever created; it cannot be invited or granted in the app.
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

export interface SuperAdminSeedEnv {
  SUPER_ADMIN_EMAIL?: string;
  SUPER_ADMIN_PASSWORD?: string;
  SUPER_ADMIN_NAME?: string;
}

export interface SuperAdminSeedExisting {
  /** Email of the SUPER_ADMIN row already in the DB, if any. */
  superAdminEmail: string | null;
  /** Role of the account that already owns the env email, if any. */
  emailOwnerRole: AccessRole | null;
}

export type SuperAdminSeedDecision =
  | { action: 'skip'; level: 'info' | 'error'; message: string }
  | { action: 'upsert'; email: string; password: string; name: string };

/**
 * Pure env-gating decision for the optional super admin seed, so the
 * rules are unit-testable without a DB. Never throws: every problem is a
 * skip, because the seed runs in the Render start command and a super
 * admin misconfiguration must not fail the deploy.
 * - Both email+password absent/blank (or .env.example placeholders):
 *   skip (info) — super admin simply not configured.
 * - Exactly one set, invalid email, or password < 12 chars: skip (error).
 * - A SUPER_ADMIN already exists under a different email: skip (error);
 *   never create a second one.
 * - The env email already belongs to a non-super-admin account (e.g. the
 *   single admin): skip (error); never hijack that account.
 * - Otherwise upsert: same-email re-seed resets the password to env.
 */
export function resolveSuperAdminSeed(
  env: SuperAdminSeedEnv,
  existing: SuperAdminSeedExisting,
): SuperAdminSeedDecision {
  const clean = (v: string | undefined): string => {
    const t = (v ?? '').trim();
    return t.startsWith('<') ? '' : t;
  };
  const email = clean(env.SUPER_ADMIN_EMAIL).toLowerCase();
  const password = env.SUPER_ADMIN_PASSWORD ?? '';
  const hasPassword = clean(password) !== '';
  if (!email && !hasPassword) {
    return {
      action: 'skip', level: 'info',
      message:
        'Super admin not configured ' +
        '(SUPER_ADMIN_EMAIL/SUPER_ADMIN_PASSWORD unset) — skipping.',
    };
  }
  if (!email || !hasPassword) {
    return {
      action: 'skip', level: 'error',
      message:
        'Super admin seed skipped: SUPER_ADMIN_EMAIL and ' +
        'SUPER_ADMIN_PASSWORD must both be set (only one is).',
    };
  }
  if (!/^\S+@\S+\.\S+$/.test(email)) {
    return {
      action: 'skip', level: 'error',
      message:
        'Super admin seed skipped: SUPER_ADMIN_EMAIL is not a valid ' +
        'email address.',
    };
  }
  if (password.length < 12) {
    return {
      action: 'skip', level: 'error',
      message:
        'Super admin seed skipped: SUPER_ADMIN_PASSWORD must be at ' +
        'least 12 characters.',
    };
  }
  if (
    existing.superAdminEmail &&
    existing.superAdminEmail.toLowerCase() !== email
  ) {
    return {
      action: 'skip', level: 'error',
      message:
        `Super admin seed skipped: ${existing.superAdminEmail} is ` +
        'already the single super admin; refusing to create a second.',
    };
  }
  if (existing.emailOwnerRole && existing.emailOwnerRole !== 'SUPER_ADMIN') {
    return {
      action: 'skip', level: 'error',
      message:
        `Super admin seed skipped: ${email} already belongs to a ` +
        `${existing.emailOwnerRole} account; refusing to hijack it.`,
    };
  }
  return {
    action: 'upsert',
    email,
    password,
    name: clean(env.SUPER_ADMIN_NAME).slice(0, 120) || 'Super Admin',
  };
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
  /** Also refresh name/role/clinicalRole/initials on re-seed (super admin
   *  only; demo accounts keep in-app edits). */
  syncProfile?: boolean;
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
    update: {
      passwordHash, status: 'ACTIVE', deactivatedAt: null,
      ...(account.syncProfile
        ? {
            name: account.name, role: account.role,
            clinicalRole: account.clinicalRole, initials: account.initials,
          }
        : {}),
    },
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

  // Optional single super admin, env-only. Runs after every seed/demo
  // account exists so an env email colliding with one of them (incl. the
  // single admin) is detected and skipped instead of hijacking it. Any
  // misconfiguration logs and skips — it never fails the deploy.
  const superAdminEnvEmail = (process.env.SUPER_ADMIN_EMAIL ?? '')
    .trim().toLowerCase();
  const [existingSuperAdmin, superAdminEmailOwner] = await Promise.all([
    prisma.user.findFirst({
      where: { role: 'SUPER_ADMIN' },
      select: { email: true },
    }),
    superAdminEnvEmail && !superAdminEnvEmail.startsWith('<')
      ? prisma.user.findUnique({
          where: { email: superAdminEnvEmail },
          select: { role: true },
        })
      : Promise.resolve(null),
  ]);
  const superAdminDecision = resolveSuperAdminSeed(process.env, {
    superAdminEmail: existingSuperAdmin?.email ?? null,
    emailOwnerRole: superAdminEmailOwner?.role ?? null,
  });
  if (superAdminDecision.action === 'skip') {
    if (superAdminDecision.level === 'error') {
      console.error(superAdminDecision.message);
    } else {
      console.log(superAdminDecision.message);
    }
  } else {
    const superAdmin = await upsertAccount({
      email: superAdminDecision.email,
      password: superAdminDecision.password,
      name: superAdminDecision.name,
      role: 'SUPER_ADMIN',
      clinicalRole: null,
      initials: 'SA',
      syncProfile: true,
    });
    console.log(`Seeded super admin=${superAdmin.email} (exactly one).`);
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
