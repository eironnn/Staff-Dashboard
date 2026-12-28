import { ForbiddenException } from '@nestjs/common';
import type { AccessRole } from '@prisma/client';
import type { AuthenticatedUser } from '../auth/authenticated-user';

/**
 * Capability model mirrored from frontend lib/access.ts (plan §1.2).
 * The roles editor saves sparse overrides for the two clinical roles;
 * the super admin row is full (every capability, incl. availabilityOwn)
 * and the admin row is fixed — overrides never apply to either. Locked cells
 * (admin-only / vet-only) are never editable, and the guard ignores any
 * stored override for them defensively.
 */
export type Capability =
  | 'overview' | 'myWork' | 'notifications' | 'bookings' | 'schedule'
  | 'checkin' | 'patients' | 'patientsMedicalEdit' | 'clients'
  | 'triageConfirm' | 'triageOverride' | 'inbox' | 'ordersAdvance'
  | 'ordersCancelRefund' | 'billing' | 'inventoryManage'
  | 'inventorySignoff' | 'availabilityOwn' | 'availabilityOthers'
  | 'reminders' | 'announcements' | 'analytics' | 'teamView'
  | 'teamManage' | 'rolesEditor' | 'auditLog' | 'settingsClinic'
  | 'settingsSelf';

export const CAPABILITIES: readonly Capability[] = [
  'overview', 'myWork', 'notifications', 'bookings', 'schedule',
  'checkin', 'patients', 'patientsMedicalEdit', 'clients',
  'triageConfirm', 'triageOverride', 'inbox', 'ordersAdvance',
  'ordersCancelRefund', 'billing', 'inventoryManage',
  'inventorySignoff', 'availabilityOwn', 'availabilityOthers',
  'reminders', 'announcements', 'analytics', 'teamView',
  'teamManage', 'rolesEditor', 'auditLog', 'settingsClinic',
  'settingsSelf',
];

type ClinicalAccessRole = 'DOCTOR' | 'STAFF_GROOMER';

/** Sparse overrides: capability -> clinical role -> allowed. */
export type PermissionOverrides = Partial<
  Record<Capability, Partial<Record<ClinicalAccessRole, boolean>>>
>;

/** Frontend key names (vet/staffGroomer) accepted on save, stored as-is. */
export type FrontendPermissionOverrides = Partial<
  Record<Capability, Partial<Record<'vet' | 'staffGroomer', boolean>>>
>;

export const PERMISSION_MATRIX: Record<
  Capability,
  Record<AccessRole, boolean>
> = {
  overview: { SUPER_ADMIN: true, ADMIN: true, DOCTOR: true, STAFF_GROOMER: true },
  myWork: { SUPER_ADMIN: true, ADMIN: true, DOCTOR: true, STAFF_GROOMER: true },
  notifications: { SUPER_ADMIN: true, ADMIN: true, DOCTOR: true, STAFF_GROOMER: true },
  bookings: { SUPER_ADMIN: true, ADMIN: true, DOCTOR: true, STAFF_GROOMER: true },
  schedule: { SUPER_ADMIN: true, ADMIN: true, DOCTOR: true, STAFF_GROOMER: true },
  checkin: { SUPER_ADMIN: true, ADMIN: true, DOCTOR: true, STAFF_GROOMER: true },
  patients: { SUPER_ADMIN: true, ADMIN: true, DOCTOR: true, STAFF_GROOMER: true },
  patientsMedicalEdit: { SUPER_ADMIN: true, ADMIN: true, DOCTOR: true, STAFF_GROOMER: false },
  clients: { SUPER_ADMIN: true, ADMIN: true, DOCTOR: true, STAFF_GROOMER: true },
  triageConfirm: { SUPER_ADMIN: true, ADMIN: true, DOCTOR: true, STAFF_GROOMER: false },
  triageOverride: { SUPER_ADMIN: true, ADMIN: true, DOCTOR: true, STAFF_GROOMER: false },
  inbox: { SUPER_ADMIN: true, ADMIN: true, DOCTOR: true, STAFF_GROOMER: true },
  ordersAdvance: { SUPER_ADMIN: true, ADMIN: true, DOCTOR: true, STAFF_GROOMER: true },
  ordersCancelRefund: { SUPER_ADMIN: true, ADMIN: true, DOCTOR: false, STAFF_GROOMER: false },
  billing: { SUPER_ADMIN: true, ADMIN: true, DOCTOR: true, STAFF_GROOMER: false },
  inventoryManage: { SUPER_ADMIN: true, ADMIN: true, DOCTOR: true, STAFF_GROOMER: true },
  inventorySignoff: { SUPER_ADMIN: true, ADMIN: true, DOCTOR: true, STAFF_GROOMER: false },
  availabilityOwn: { SUPER_ADMIN: true, ADMIN: false, DOCTOR: true, STAFF_GROOMER: true },
  availabilityOthers: { SUPER_ADMIN: true, ADMIN: true, DOCTOR: false, STAFF_GROOMER: false },
  reminders: { SUPER_ADMIN: true, ADMIN: true, DOCTOR: true, STAFF_GROOMER: true },
  announcements: { SUPER_ADMIN: true, ADMIN: true, DOCTOR: true, STAFF_GROOMER: true },
  analytics: { SUPER_ADMIN: true, ADMIN: true, DOCTOR: true, STAFF_GROOMER: false },
  teamView: { SUPER_ADMIN: true, ADMIN: true, DOCTOR: true, STAFF_GROOMER: true },
  teamManage: { SUPER_ADMIN: true, ADMIN: true, DOCTOR: false, STAFF_GROOMER: false },
  rolesEditor: { SUPER_ADMIN: true, ADMIN: true, DOCTOR: false, STAFF_GROOMER: false },
  auditLog: { SUPER_ADMIN: true, ADMIN: true, DOCTOR: false, STAFF_GROOMER: false },
  settingsClinic: { SUPER_ADMIN: true, ADMIN: true, DOCTOR: false, STAFF_GROOMER: false },
  settingsSelf: { SUPER_ADMIN: true, ADMIN: true, DOCTOR: true, STAFF_GROOMER: true },
};

export const CAPABILITY_LABEL: Record<Capability, string> = {
  overview: 'Overview / Today',
  myWork: 'My Work queue',
  notifications: 'Notifications',
  bookings: 'Bookings (confirm / decline / reschedule)',
  schedule: 'Appointments',
  checkin: 'Check-in & waiting room',
  patients: 'Patients & pet profiles',
  patientsMedicalEdit: 'Patients: medical-note edits',
  clients: 'Clients',
  triageConfirm: 'Triage: confirm assessment',
  triageOverride: 'Triage: override urgency',
  inbox: 'Inbox',
  ordersAdvance: 'Orders: advance status',
  ordersCancelRefund: 'Orders: cancel / refund',
  billing: 'Billing',
  inventoryManage: 'Inventory: view & manage stock',
  inventorySignoff: 'Inventory: restricted-product sign-off',
  availabilityOwn: 'Availability: edit own hours',
  availabilityOthers: 'Availability: edit others’ hours',
  reminders: 'Reminders',
  announcements: 'Announcements',
  analytics: 'Analytics',
  teamView: 'Team (view)',
  teamManage: 'Team management',
  rolesEditor: 'Role & permission editor',
  auditLog: 'Activity / audit log',
  settingsClinic: 'Settings: clinic profile & booking prefs',
  settingsSelf: 'Settings: personal',
};

export const CRITICAL_CAPABILITIES: readonly Capability[] = [
  'triageOverride',
  'ordersCancelRefund',
];

const ADMIN_ONLY_CAPABILITIES: readonly Capability[] = [
  'teamManage', 'rolesEditor', 'auditLog', 'settingsClinic',
  'availabilityOthers',
];

const VET_ONLY_CAPABILITIES: readonly Capability[] = [
  'triageConfirm', 'triageOverride', 'patientsMedicalEdit',
  'inventorySignoff',
];

export function isPermissionEditable(
  capability: Capability,
  role: ClinicalAccessRole,
): boolean {
  if (ADMIN_ONLY_CAPABILITIES.includes(capability)) return false;
  if (role === 'STAFF_GROOMER' && VET_ONLY_CAPABILITIES.includes(capability))
    return false;
  return true;
}

/** Normalize stored JSON (either key spelling) to backend role keys. */
export function normalizeOverrides(raw: unknown): PermissionOverrides {
  const out: PermissionOverrides = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!CAPABILITIES.includes(key as Capability)) continue;
    if (!val || typeof val !== 'object') continue;
    const cell: Partial<Record<ClinicalAccessRole, boolean>> = {};
    const v = val as Record<string, unknown>;
    const doctor = v.DOCTOR ?? v.vet;
    const staff = v.STAFF_GROOMER ?? v.staffGroomer;
    if (typeof doctor === 'boolean') cell.DOCTOR = doctor;
    if (typeof staff === 'boolean') cell.STAFF_GROOMER = staff;
    if (cell.DOCTOR !== undefined || cell.STAFF_GROOMER !== undefined) {
      out[key as Capability] = cell;
    }
  }
  return out;
}

/** Frontend can(): overrides first for clinical roles; super admin/admin rows fixed. */
export function can(
  role: AccessRole,
  capability: Capability,
  overrides: PermissionOverrides = {},
): boolean {
  if (role === 'DOCTOR' || role === 'STAFF_GROOMER') {
    if (isPermissionEditable(capability, role)) {
      const o = overrides[capability]?.[role];
      if (typeof o === 'boolean') return o;
    }
  }
  return PERMISSION_MATRIX[capability][role];
}

interface SettingsReader {
  clinicSettings?: {
    findUnique: (args: {
      where: { id: string };
    }) => Promise<{ permissionOverrides: unknown } | null>;
  };
}

/** Load live overrides from the ClinicSettings singleton ({} if absent). */
export async function loadOverrides(
  prisma: SettingsReader,
): Promise<PermissionOverrides> {
  const row = await prisma.clinicSettings?.findUnique({
    where: { id: 'current' },
  });
  return normalizeOverrides(row?.permissionOverrides);
}

/**
 * Service-layer capability assert with live overrides. Used where a
 * service previously re-checked roles, so an override grant/deny is
 * honored identically at the guard and in the service.
 */
export async function assertCapability(
  prisma: SettingsReader,
  actor: AuthenticatedUser,
  capability: Capability,
  message?: string,
): Promise<void> {
  const overrides = await loadOverrides(prisma);
  if (!can(actor.role, capability, overrides)) {
    throw new ForbiddenException(
      message ??
        `${CAPABILITY_LABEL[capability]} is not available for your role.`,
    );
  }
}
