// ---------------------------------------------------------------------------
// CarePaws dashboard — access model (Phase F).
//
// Pure and client-safe: no server APIs, no next/headers, no Date. Safe to
// import from client components, server components, and unit tests.
// The permission matrix mirrors the admin-role plan §1.2, plus the
// Super Admin role above the single Admin (full capabilities, protected).
// ---------------------------------------------------------------------------

import type { IconName } from '@/components/ui/icons';
// Runtime import of the seed store: data.ts only imports access.ts as
// `import type`, so there is no runtime cycle.
import {
  __store,
  getNotifications,
  NOTIFICATION_KINDS,
  type ClinicNotification,
  type NotificationKind,
} from './data';
import type { DemoUser } from './data';

export type AccessRole = 'superAdmin' | 'admin' | 'vet' | 'staffGroomer';

/** Highest first: Super Admin sits above the single Admin (Joanne). */
export const ACCESS_ROLES: readonly AccessRole[] = [
  'superAdmin',
  'admin',
  'vet',
  'staffGroomer',
];

/** Display label per access role. Doctor = the vet login, Staff & Groomer = merged role. */
export const ACCESS_ROLE_LABEL: Record<AccessRole, string> = {
  superAdmin: 'Super Admin',
  admin: 'Admin',
  vet: 'Doctor',
  staffGroomer: 'Staff & Groomer',
};

/** Action-level capabilities from the plan §1.2 permission matrix. */
export type Capability =
  | 'overview'
  | 'myWork'
  | 'notifications'
  | 'bookings'
  | 'schedule'
  | 'checkin'
  | 'patients'
  | 'patientsMedicalEdit'
  | 'clients'
  | 'triageConfirm'
  | 'triageOverride'
  | 'inbox'
  | 'ordersAdvance'
  | 'ordersCancelRefund'
  | 'billing'
  | 'inventoryManage'
  | 'inventorySignoff'
  | 'availabilityOwn'
  | 'availabilityOthers'
  | 'reminders'
  | 'announcements'
  | 'analytics'
  | 'teamView'
  | 'teamManage'
  | 'rolesEditor'
  | 'auditLog'
  | 'settingsClinic'
  | 'settingsSelf';

/**
 * Permission matrix: capability × role. Rows follow plan §1.2.
 * - Triage is hidden for staffGroomer entirely (Joanne, 2026-10-17):
 *   triageConfirm/triageOverride false, nav + route + actions all gated.
 * - staffGroomer decides grooming bookings only; the capability stays true and the
 *   service-line restriction is enforced in the booking server actions.
 * - availabilityOwn is false for admin: the admin is not clinical staff (plan §1.1).
 * - superAdmin holds every capability, including availabilityOwn and the
 *   locked admin-only/clinical-authority cells.
 */
export const PERMISSION_MATRIX: Record<Capability, Record<AccessRole, boolean>> = {
  overview: { superAdmin: true, admin: true, vet: true, staffGroomer: true },
  myWork: { superAdmin: true, admin: true, vet: true, staffGroomer: true },
  notifications: { superAdmin: true, admin: true, vet: true, staffGroomer: true },
  bookings: { superAdmin: true, admin: true, vet: true, staffGroomer: true },
  schedule: { superAdmin: true, admin: true, vet: true, staffGroomer: true },
  checkin: { superAdmin: true, admin: true, vet: true, staffGroomer: true },
  patients: { superAdmin: true, admin: true, vet: true, staffGroomer: true },
  patientsMedicalEdit: { superAdmin: true, admin: true, vet: true, staffGroomer: false },
  clients: { superAdmin: true, admin: true, vet: true, staffGroomer: true },
  triageConfirm: { superAdmin: true, admin: true, vet: true, staffGroomer: false },
  triageOverride: { superAdmin: true, admin: true, vet: true, staffGroomer: false },
  inbox: { superAdmin: true, admin: true, vet: true, staffGroomer: true },
  ordersAdvance: { superAdmin: true, admin: true, vet: true, staffGroomer: true },
  ordersCancelRefund: { superAdmin: true, admin: true, vet: false, staffGroomer: false },
  billing: { superAdmin: true, admin: true, vet: true, staffGroomer: false },
  inventoryManage: { superAdmin: true, admin: true, vet: true, staffGroomer: true },
  inventorySignoff: { superAdmin: true, admin: true, vet: true, staffGroomer: false },
  availabilityOwn: { superAdmin: true, admin: false, vet: true, staffGroomer: true },
  availabilityOthers: { superAdmin: true, admin: true, vet: false, staffGroomer: false },
  reminders: { superAdmin: true, admin: true, vet: true, staffGroomer: true },
  announcements: { superAdmin: true, admin: true, vet: true, staffGroomer: true },
  analytics: { superAdmin: true, admin: true, vet: true, staffGroomer: false },
  teamView: { superAdmin: true, admin: true, vet: true, staffGroomer: true },
  teamManage: { superAdmin: true, admin: true, vet: false, staffGroomer: false },
  rolesEditor: { superAdmin: true, admin: true, vet: false, staffGroomer: false },
  auditLog: { superAdmin: true, admin: true, vet: false, staffGroomer: false },
  settingsClinic: { superAdmin: true, admin: true, vet: false, staffGroomer: false },
  settingsSelf: { superAdmin: true, admin: true, vet: true, staffGroomer: true },
};

/** Action-level check shared by nav, pages, and (later) server actions.
 *  Consults the admin-set permission overrides (roles editor) before the
 *  base matrix. The Super Admin and Admin rows are fixed — overrides
 *  never apply to them (only vet/staffGroomer consult overrides). */
export function can(role: AccessRole, capability: Capability): boolean {
  if (role === 'vet' || role === 'staffGroomer') {
    const o = __store.permissionOverrides[capability]?.[role];
    if (typeof o === 'boolean') return o;
  }
  return PERMISSION_MATRIX[capability][role];
}

/** Human labels for the roles-page matrix rows (plan §1.2 order). */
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
  availabilityOthers: 'Availability: edit others\u2019 hours',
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

/**
 * Critical permissions: at least one clinical role (Doctor / Staff &
 * Groomer) must always hold each of these — the roles editor blocks saving
 * a set that would leave one holderless.
 */
export const CRITICAL_CAPABILITIES: readonly Capability[] = [
  'triageOverride',
  'ordersCancelRefund',
];

/** Capabilities only Super Admin/Admin hold — never editable for clinical roles. */
const ADMIN_ONLY_CAPABILITIES: readonly Capability[] = [
  'teamManage',
  'rolesEditor',
  'auditLog',
  'settingsClinic',
  'availabilityOthers',
];

/** Capabilities that stay with the Doctor by clinical authority. */
const VET_ONLY_CAPABILITIES: readonly Capability[] = [
  'triageConfirm',
  'triageOverride',
  'patientsMedicalEdit',
  'inventorySignoff',
];

/**
 * Whether the roles editor may change this cell. The Super Admin and
 * Admin columns are always fixed (neither is editable).
 */
export function isPermissionEditable(
  capability: Capability,
  role: 'vet' | 'staffGroomer',
): boolean {
  if ((ADMIN_ONLY_CAPABILITIES as readonly Capability[]).includes(capability))
    return false;
  if (
    role === 'staffGroomer' &&
    (VET_ONLY_CAPABILITIES as readonly Capability[]).includes(capability)
  )
    return false;
  return true;
}

/** Footnote reason for a non-editable cell. Null when editable. */
export function lockReason(
  capability: Capability,
  role: 'vet' | 'staffGroomer',
): string | null {
  if (isPermissionEditable(capability, role)) return null;
  return (ADMIN_ONLY_CAPABILITIES as readonly Capability[]).includes(capability)
    ? 'Admin only'
    : 'Clinical authority: vet only';
}

// ---------------------------------------------------------------------------
// Navigation visibility — one source of truth for SideNav / BottomNav.
// Route visibility derives from capabilities via can(), so the roles
// editor's overrides change what each role sees (2026-12-22 audit item 4).
// NOTE: can() reads permissionOverrides from the store; client bundles
// hold a seed copy, so nav items must be computed server-side (layout)
// and passed as props — never call visibleNav in a client component.
// ---------------------------------------------------------------------------

export interface NavItem {
  href: string;
  label: string;
  /** Key into the 67-icon SVG set (components/ui/icons). */
  icon: IconName;
  /** Capability that makes this route visible. An array means any-of
   *  (Availability: own hours for clinical roles, others' for admin).
   *  Visibility goes through can(), so roles-editor overrides remove
   *  the nav item — the editor is enforcement, not decoration. */
  capability: Capability | readonly Capability[];
  /** Section heading the item renders under in the SideNav.
   *  'daily' = "Daily flow — in order", 'clinic' = "Clinic",
   *  'plan' = "Plan & review", 'admin' = "Admin". Undefined items
   *  (Settings, Team) render ungrouped, before the Admin section. */
  section?: 'daily' | 'clinic' | 'plan' | 'admin';
}

/** Phase A nav order: daily flow first (in clinic order), then Clinic,
 *  then Plan & review, then ungrouped Settings/Team, then Admin. */
export const NAV_ITEMS: readonly NavItem[] = [
  // Daily flow — in order
  { href: '/', label: 'Today', icon: 'home', capability: 'overview', section: 'daily' },
  { href: '/appointments', label: 'Appointments', icon: 'calendar', capability: 'schedule', section: 'daily' },
  { href: '/checkin', label: 'Check-in', icon: 'checkCircle', capability: 'checkin', section: 'daily' },
  { href: '/triage', label: 'Triage', icon: 'alert', capability: 'triageConfirm', section: 'daily' },
  { href: '/inbox', label: 'Inbox', icon: 'chat', capability: 'inbox', section: 'daily' },
  { href: '/orders', label: 'Orders', icon: 'bag', capability: 'ordersAdvance', section: 'daily' },
  { href: '/my-work', label: 'My Work', icon: 'checkCircle', capability: 'myWork', section: 'daily' },
  // Clinic
  { href: '/patients', label: 'Patients', icon: 'person', capability: 'patients', section: 'clinic' },
  { href: '/clients', label: 'Clients', icon: 'phone', capability: 'clients', section: 'clinic' },
  { href: '/bookings', label: 'Bookings', icon: 'clipboard', capability: 'bookings', section: 'clinic' },
  { href: '/availability', label: 'Availability', icon: 'clock', capability: ['availabilityOwn', 'availabilityOthers'], section: 'clinic' },
  { href: '/inventory', label: 'Inventory', icon: 'cart', capability: 'inventoryManage', section: 'clinic' },
  // Plan & review
  { href: '/billing', label: 'Billing', icon: 'wallet', capability: 'billing', section: 'plan' },
  { href: '/reminders', label: 'Reminders', icon: 'bell', capability: 'reminders', section: 'plan' },
  { href: '/announcements', label: 'Announcements', icon: 'send', capability: 'announcements', section: 'plan' },
  { href: '/analytics', label: 'Analytics', icon: 'monitor', capability: 'analytics', section: 'plan' },
  // Ungrouped (as before)
  { href: '/team', label: 'Team', icon: 'stethoscope', capability: 'teamView' },
  { href: '/settings', label: 'Settings', icon: 'settings', capability: 'settingsSelf' },
  { href: '/admin', label: 'Admin', icon: 'shield', capability: 'teamManage', section: 'admin' },
];

/** Nav entries a role may see — capability-driven, overrides included. */
export function visibleNav(role: AccessRole): NavItem[] {
  return NAV_ITEMS.filter((it) =>
    (Array.isArray(it.capability) ? it.capability : [it.capability]).some(
      (cap) => can(role, cap),
    ),
  );
}

/** Guard for admin-tier server actions and routes. Despite the legacy
 *  name, this accepts BOTH the single Admin and the Super Admin above
 *  her; it throws 'Admin only' for clinical roles. Target-level rules
 *  (Super Admin row untouchable, Admin row Super-Admin-only) are enforced
 *  separately where a team row is the target. */
export function requireAdmin(user: DemoUser): void {
  if (user.role !== 'admin' && user.role !== 'superAdmin')
    throw new Error('Admin only');
}

/**
 * Whether an actor may manage (deactivate/reactivate/clinical-role/invite
 * actions on) a team row with the given access role. The Super Admin row
 * is protected from everyone, including the Super Admin; the single
 * Admin row is manageable only by the Super Admin; clinical rows are
 * manageable by Admin and Super Admin. An absent target role is a legacy
 * clinical row.
 */
export function canManageTeamMember(
  actorRole: AccessRole,
  targetRole: AccessRole | undefined,
): boolean {
  if (targetRole === 'superAdmin') return false;
  if (targetRole === 'admin') return actorRole === 'superAdmin';
  return actorRole === 'admin' || actorRole === 'superAdmin';
}

/** Type guard for role strings coming from outside (cookie, form input). */
export function isAccessRole(value: unknown): value is AccessRole {
  return (
    typeof value === 'string' &&
    (ACCESS_ROLES as readonly string[]).includes(value)
  );
}

// ---------------------------------------------------------------------------
// Notification-center scoping (Phase H, plan §1.2).
//
// Pure and client-safe. Super Admin and Admin see every type (including
// their own actions — they are the oversight surface); the vet sees
// bookings, urgent triage, inbox, and clinical reminders; Staff &
// Groomer sees inbox, orders, inventory, and grooming reminders.
// Announcement notifications reach every role since all roles share
// the composer. Backend-generated rows (slice C) narrow further,
// mirroring the server rule exactly so the client filter never hides
// a row the API sent: recipientUserId -> only that user (+ admin);
// a non-admin actor never sees their own action unless they are the
// recipient; recipientRole -> only that role (+ admin) instead of
// the kind table (grooming bookings reach Staff & Groomer this way).
/** Whether one notification is visible to a viewer. viewerId is the
 *  signed-in user's staff id (null for Super Admin/Admin); omit only for legacy
 *  seed rows, which carry no recipient/actor fields. */
export function notificationVisible(
  role: AccessRole,
  n: ClinicNotification,
  viewerId?: string | null,
): boolean {
  if (role === 'admin' || role === 'superAdmin') return true;
  if (n.recipientUserId) return n.recipientUserId === viewerId;
  if (n.actorId && viewerId && n.actorId === viewerId) return false;
  if (n.recipientRole) return n.recipientRole === role;
  switch (n.kind) {
    case 'booking':
      return role === 'vet';
    case 'triage':
      return role === 'vet' && n.urgent === true;
    case 'inbox':
      return true;
    case 'order':
    case 'inventory':
      return role === 'staffGroomer';
    case 'reminder':
      return (
        (role === 'vet' && n.reminderScope === 'clinical') ||
        (role === 'staffGroomer' && n.reminderScope === 'grooming')
      );
    case 'announcement':
      return true;
    case 'team':
      return false;
  }
}

/** Notifications visible to a role, newest first. Role scoping first, then
 * the role's Settings preferences: types switched off in Settings →
 * Notifications are hidden here (and from the TopBar unread badge, which
 * derives from this). Admin sees every kind. */
export function visibleNotifications(
  role: AccessRole,
  viewerId?: string | null,
): ClinicNotification[] {
  return getNotifications().filter(
    (n) =>
      notificationVisible(role, n, viewerId) &&
      notificationEnabled(role, n.kind),
  );
}

/** Role-scoped unread count for the TopBar bell. */
export function unreadNotificationCount(
  role: AccessRole,
  viewerId?: string | null,
): number {
  return visibleNotifications(role, viewerId).filter((n) => !n.read).length;
}

// ---------------------------------------------------------------------------
// Phase I: per-role notification preferences.
//
// The toggles on /settings use the same kinds as notificationVisible above:
// - superAdmin/admin: every kind
// - vet: booking requests, urgent triage, inbox, clinical reminders
// - staffGroomer: inbox, orders, inventory, grooming reminders
// ---------------------------------------------------------------------------

const KIND_LABEL: Record<NotificationKind, string> = {
  booking: 'Booking requests',
  triage: 'Urgent triage alerts',
  inbox: 'Inbox messages',
  order: 'Order updates',
  inventory: 'Inventory alerts',
  reminder: 'Reminders',
  announcement: 'Announcements',
  team: 'Team updates',
};

/** Preference entries the Settings screen shows for a role. Pure. */
export function notificationPrefKinds(
  role: AccessRole,
): { kind: NotificationKind; label: string }[] {
  if (role === 'admin' || role === 'superAdmin') {
    return NOTIFICATION_KINDS.map((kind) => ({ kind, label: KIND_LABEL[kind] }));
  }
  if (role === 'vet') {
    return [
      { kind: 'booking', label: KIND_LABEL.booking },
      { kind: 'triage', label: KIND_LABEL.triage },
      { kind: 'inbox', label: KIND_LABEL.inbox },
      { kind: 'reminder', label: 'Clinical reminders' },
    ];
  }
  return [
    { kind: 'inbox', label: KIND_LABEL.inbox },
    { kind: 'order', label: KIND_LABEL.order },
    { kind: 'inventory', label: KIND_LABEL.inventory },
    { kind: 'reminder', label: 'Grooming reminders' },
  ];
}

/** Whether a notification kind is switched on for a role. Defaults to on
 * for kinds the store has never recorded (defensive; the seed sets all). */
export function notificationEnabled(
  role: AccessRole,
  kind: NotificationKind,
): boolean {
  return __store.notificationPrefs[role]?.[kind] !== false;
}
