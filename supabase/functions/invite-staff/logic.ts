// Pure invite/team logic for the invite-staff Edge Function.
// No Deno or supabase-js imports: unit-tested under Node (type stripping)
// and type-checked with tsc. Parity: backend/src/admin/admin.service.ts
// (resolveInviteRole, assertNotPrivilegedInviteTarget) and
// backend/src/staff/staff.service.ts (deactivate/reactivate guards).

export type AccessRole = 'SUPER_ADMIN' | 'ADMIN' | 'DOCTOR' | 'STAFF_GROOMER';
// profiles.clinical_role enum values (foundation migration).
export type ProfileClinicalRole = 'vet' | 'groomer' | 'staff';
// Legacy "User"."clinicalRole" enum values.
export type LegacyClinicalRole = 'VET' | 'VET_ASSISTANT' | 'GROOMER';
export type ProfileStatus = 'ACTIVE' | 'INVITED' | 'DEACTIVATED';
export type TeamAction =
  | 'invite'
  | 'resend'
  | 'revoke'
  | 'deactivate'
  | 'reactivate';

export interface ResolvedInviteRole {
  role: 'DOCTOR' | 'STAFF_GROOMER';
  profileClinicalRole: ProfileClinicalRole;
  legacyClinicalRole: LegacyClinicalRole;
  /** Frontend spelling (lib accessRole): 'vet' | 'staffGroomer'. */
  accessRole: 'vet' | 'staffGroomer';
  /** Frontend clinical spelling: 'vet' | 'vetAssistant' | 'groomer'. */
  clinicalRole: 'vet' | 'vetAssistant' | 'groomer';
  label: string;
}

export class InviteError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const ROLE_REFUSED =
  'Role must be Doctor or Staff & Groomer — the admin/super admin ' +
  'role cannot be granted.';

/** Lowercase + strip separators so every spelling collapses to one key:
 *  SUPER_ADMIN / superAdmin / super-admin / " Super Admin " -> superadmin. */
export function normalizeRoleSpelling(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

const PRIVILEGED_KEYS = new Set([
  'admin',
  'administrator',
  'superadmin',
  'superadministrator',
  'owner',
  'root',
]);

export function isPrivilegedRoleSpelling(value: unknown): boolean {
  return PRIVILEGED_KEYS.has(normalizeRoleSpelling(value));
}

const ACCESS_KEYS: Record<string, 'vet' | 'staffGroomer' | 'groomer'> = {
  vet: 'vet',
  doctor: 'vet',
  veterinarian: 'vet',
  staffgroomer: 'staffGroomer',
  staff: 'staffGroomer',
  groomer: 'groomer',
};

const CLINICAL_KEYS: Record<string, 'vet' | 'vetAssistant' | 'groomer'> = {
  vet: 'vet',
  veterinarian: 'vet',
  vetassistant: 'vetAssistant',
  staff: 'vetAssistant',
  groomer: 'groomer',
};

/**
 * Invite role combos. ADMIN / SUPER_ADMIN are refused under every
 * spelling, in either field, before anything is created. Unknown roles
 * are refused with the same message (no oracle for valid spellings).
 */
export function resolveInviteRole(
  accessRole: unknown,
  clinicalRole?: unknown,
): ResolvedInviteRole {
  if (
    isPrivilegedRoleSpelling(accessRole) ||
    (clinicalRole != null && clinicalRole !== '' &&
      isPrivilegedRoleSpelling(clinicalRole))
  ) {
    throw new InviteError(400, 'role_not_grantable', ROLE_REFUSED);
  }
  const access = ACCESS_KEYS[normalizeRoleSpelling(accessRole)];
  if (!access) throw new InviteError(400, 'role_not_grantable', ROLE_REFUSED);

  let clinical: 'vet' | 'vetAssistant' | 'groomer' | undefined;
  if (clinicalRole != null && clinicalRole !== '') {
    clinical = CLINICAL_KEYS[normalizeRoleSpelling(clinicalRole)];
    if (!clinical) {
      throw new InviteError(400, 'role_not_grantable', ROLE_REFUSED);
    }
  }

  if (access === 'vet') {
    if (clinical && clinical !== 'vet') {
      throw new InviteError(
        400,
        'invalid_role_combo',
        'A Doctor invite must have the Veterinarian clinical role.',
      );
    }
    return {
      role: 'DOCTOR',
      profileClinicalRole: 'vet',
      legacyClinicalRole: 'VET',
      accessRole: 'vet',
      clinicalRole: 'vet',
      label: 'Doctor',
    };
  }

  const effective =
    clinical ?? (access === 'groomer' ? 'groomer' : 'vetAssistant');
  if (effective === 'groomer') {
    return {
      role: 'STAFF_GROOMER',
      profileClinicalRole: 'groomer',
      legacyClinicalRole: 'GROOMER',
      accessRole: 'staffGroomer',
      clinicalRole: 'groomer',
      label: 'Groomer (Staff & Groomer access)',
    };
  }
  if (effective === 'vetAssistant' && access === 'staffGroomer') {
    return {
      role: 'STAFF_GROOMER',
      profileClinicalRole: 'staff',
      legacyClinicalRole: 'VET_ASSISTANT',
      accessRole: 'staffGroomer',
      clinicalRole: 'vetAssistant',
      label: 'Staff & Groomer',
    };
  }
  throw new InviteError(
    400,
    'invalid_role_combo',
    'Staff & Groomer invites take the Vet Assistant or Groomer clinical role.',
  );
}

export interface InviteInput {
  name: string;
  email: string;
  resolved: ResolvedInviteRole;
  /** Canonical payload for the create_invite_record RPC. */
  rpcPayload: {
    name: string;
    email: string;
    accessRole: string;
    clinicalRole: string;
  };
}

const INVITE_KEYS = new Set(['action', 'name', 'email', 'accessRole', 'clinicalRole']);
const TARGET_KEYS = new Set(['action', 'id', 'profileId', 'legacyUserId']);

function rejectUnknownKeys(
  body: Record<string, unknown>,
  allowed: Set<string>,
): void {
  for (const key of Object.keys(body)) {
    if (!allowed.has(key)) {
      // Whitelist (DTO parity): status/role/legacy ids can never be
      // smuggled in beside the documented fields.
      throw new InviteError(400, 'invalid_request', 'Invalid request.');
    }
  }
}

export function parseAction(body: unknown): TeamAction {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new InviteError(400, 'invalid_request', 'Invalid request.');
  }
  const action = (body as Record<string, unknown>).action;
  if (action == null || action === 'invite') return 'invite';
  if (
    action === 'resend' ||
    action === 'revoke' ||
    action === 'deactivate' ||
    action === 'reactivate'
  ) {
    return action;
  }
  throw new InviteError(400, 'invalid_request', 'Invalid request.');
}

/** InviteStaffDto parity: name <=120, email <=200, same email regex. */
export function validateInviteInput(body: Record<string, unknown>): InviteInput {
  rejectUnknownKeys(body, INVITE_KEYS);
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const email =
    typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!name || name.length > 120) {
    throw new InviteError(400, 'invalid_name', 'Enter the team member’s name.');
  }
  if (email.length > 200 || !/^\S+@\S+\.\S+$/.test(email)) {
    throw new InviteError(400, 'invalid_email', 'Enter a valid email address.');
  }
  const resolved = resolveInviteRole(body.accessRole, body.clinicalRole);
  return {
    name,
    email,
    resolved,
    rpcPayload: {
      name,
      email,
      // create_invite_record accepts the frontend spellings; send the
      // canonical pair so the legacy row matches the profile exactly.
      accessRole: resolved.accessRole,
      clinicalRole: resolved.clinicalRole,
    },
  };
}

/** Target id for resend/revoke/deactivate/reactivate: legacy User id or
 *  profile uuid (Phase 4 RPCs accept both). Bounded, no whitespace. */
export function validateTargetId(body: Record<string, unknown>): string {
  rejectUnknownKeys(body, TARGET_KEYS);
  const raw = body.id ?? body.profileId ?? body.legacyUserId;
  const id = typeof raw === 'string' ? raw.trim() : '';
  if (!id || id.length > 128 || /\s/.test(id)) {
    throw new InviteError(400, 'invalid_request', 'Invalid request.');
  }
  return id;
}

export interface TeamTarget {
  role: AccessRole;
  status: ProfileStatus;
  name: string;
}

/**
 * StaffService/AdminService guard parity. Returns 'apply' when the RPC
 * state flip should run, or 'repair-session' when the profile is already
 * in the target state and only the Auth ban/unban needs (re)applying —
 * that keeps a failed ban retryable instead of a dead-end error.
 */
export function guardTeamAction(
  action: Exclude<TeamAction, 'invite'>,
  callerRole: AccessRole,
  target: TeamTarget,
): 'apply' | 'repair-session' {
  if (action === 'resend' || action === 'revoke') {
    if (target.role === 'SUPER_ADMIN' || target.role === 'ADMIN') {
      throw new InviteError(
        403,
        'privileged_target',
        'Admin and super admin accounts cannot be invited or revoked here.',
      );
    }
    if (target.status !== 'INVITED') {
      throw new InviteError(
        400,
        'not_invited',
        action === 'resend'
          ? 'Only pending invites can be resent.'
          : 'Only pending invites can be revoked.',
      );
    }
    return 'apply';
  }

  // deactivate / reactivate
  if (target.role === 'SUPER_ADMIN') {
    throw new InviteError(
      403,
      'privileged_target',
      action === 'deactivate'
        ? 'The super admin account cannot be deactivated.'
        : 'The super admin account cannot be reactivated.',
    );
  }
  if (target.role === 'ADMIN' && callerRole !== 'SUPER_ADMIN') {
    throw new InviteError(
      403,
      'privileged_target',
      action === 'deactivate'
        ? 'The single admin account can only be deactivated by the super admin.'
        : 'The single admin account can only be reactivated by the super admin.',
    );
  }
  if (target.status === 'INVITED') {
    throw new InviteError(
      400,
      'still_invited',
      action === 'deactivate'
        ? `${target.name} hasn't accepted their invite yet — revoke the invite instead of deactivating.`
        : `${target.name} hasn't accepted their invite yet — resend the invite link instead of reactivating.`,
    );
  }
  if (action === 'deactivate' && target.status === 'DEACTIVATED') {
    return 'repair-session';
  }
  if (action === 'reactivate' && target.status === 'ACTIVE') {
    return 'repair-session';
  }
  return 'apply';
}

/** Supabase Auth ban duration: ~100 years ≈ permanent; 'none' unbans. */
export const BAN_DURATION = '876000h';
export const UNBAN_DURATION = 'none';

/**
 * CORS: when ALLOWED_ORIGINS is configured, echo only a listed origin;
 * otherwise '*' (the Authorization bearer token, not cookies, carries
 * auth, so a wildcard origin grants nothing by itself).
 */
export function corsHeaders(
  origin: string | null,
  allowedOrigins: string | undefined,
): Record<string, string> {
  const list = (allowedOrigins ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers':
      'authorization, apikey, content-type, x-client-info',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
  if (list.length === 0) {
    headers['Access-Control-Allow-Origin'] = '*';
  } else if (origin && list.includes(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}

/** Map an RPC/PostgREST error to a safe client error. Known parity
 *  messages from our own RPCs pass through; everything else is generic
 *  so table/constraint details never leak. */
const SAFE_RPC_MESSAGES = [
  'That email already has an account.',
  'Only pending invites can be resent.',
  'Only pending invites can be revoked.',
  'The super admin account cannot be deactivated.',
  'The super admin account cannot be reactivated.',
  'The single admin account can only be deactivated by the super admin.',
  'The single admin account can only be reactivated by the super admin.',
  'Admin and super admin accounts cannot be invited or revoked here.',
  'Staff member not found.',
];

export function safeRpcError(
  error: { message?: string; code?: string } | null | undefined,
  fallback: string,
): InviteError {
  const message = error?.message ?? '';
  if (SAFE_RPC_MESSAGES.includes(message)) {
    const status =
      message === 'Staff member not found.'
        ? 404
        : message.startsWith('The ') || message.startsWith('Admin and')
          ? 403
          : 400;
    return new InviteError(status, 'rejected', message);
  }
  if (/already deactivated|already active|hasn't accepted/.test(message)) {
    return new InviteError(400, 'rejected', message);
  }
  if (error?.code === '42501' || message === 'forbidden') {
    return new InviteError(403, 'forbidden', 'Forbidden.');
  }
  return new InviteError(500, 'internal', fallback);
}

/**
 * Effective status when legacy "User" and profiles disagree (transition
 * dual-write gaps, e.g. invite accepted via Supabase before the legacy
 * row syncs). Conservative: INVITED only when every record is INVITED
 * (so resend/revoke can never touch an accepted account), DEACTIVATED
 * only when every record is DEACTIVATED (so deactivate re-applies the
 * flip + ban), otherwise ACTIVE.
 */
export function effectiveStatus(
  statuses: Array<ProfileStatus | null | undefined>,
): ProfileStatus {
  const present = statuses.filter(Boolean) as ProfileStatus[];
  if (present.length === 0) return 'INVITED';
  if (present.every((s) => s === 'INVITED')) return 'INVITED';
  if (present.every((s) => s === 'DEACTIVATED')) return 'DEACTIVATED';
  return 'ACTIVE';
}
