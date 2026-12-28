import {
  BadRequestException, ForbiddenException, Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  Branch, ClinicalRole, Feedback, LeaveRequest, User,
} from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { randomBytes } from 'crypto';
import {
  assertCapability, can, CAPABILITIES, CAPABILITY_LABEL, CRITICAL_CAPABILITIES,
  isPermissionEditable, normalizeOverrides,
  type Capability, type PermissionOverrides,
} from '../access/capabilities';
import { AuditService } from '../audit/audit.service';
import { newInviteToken, toPublicUser } from '../auth/auth.service';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { NotificationsService } from '../comms/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { DEFAULT_SETTINGS } from './settings.service';
import type {
  CreateLeaveRequestDto, InviteStaffDto, SavePermissionsDto, UpdateBranchDto,
} from './dto';

const ROLE_LABEL: Record<string, string> = {
  SUPER_ADMIN: 'Super Admin',
  ADMIN: 'Admin', DOCTOR: 'Doctor', STAFF_GROOMER: 'Staff & Groomer',
};
const CLINICAL_LABEL: Record<ClinicalRole, string> = {
  VET: 'Veterinarian', VET_ASSISTANT: 'Vet Assistant', GROOMER: 'Groomer',
};
const LEAVE_KIND_LABEL: Record<string, string> = {
  LEAVE: 'Leave', SHIFT_SWAP: 'Shift swap',
};

/**
 * Invite role combos. Admin and super admin are refused on every path
 * (the super admin is created only by the env-gated seed):
 * - vet (+ clinicalRole absent/'vet')        -> DOCTOR / VET
 * - staffGroomer (+ absent/'vetAssistant')   -> STAFF_GROOMER / VET_ASSISTANT
 * - staffGroomer + 'groomer', or the accessRole 'groomer' alias
 *                                            -> STAFF_GROOMER / GROOMER
 * Anything else (vet+groomer, staffGroomer+vet, admin, superAdmin,
 * unknown) throws.
 */
function resolveInviteRole(
  accessRole: string,
  clinicalRole?: string,
): {
  role: 'DOCTOR' | 'STAFF_GROOMER';
  clinicalRole: ClinicalRole;
  focus: string;
  label: string;
} {
  const bad = (msg: string) => new BadRequestException(msg);
  if (
    accessRole === 'superAdmin' || accessRole === 'SUPER_ADMIN' ||
    accessRole === 'super_admin' || accessRole === 'admin' ||
    accessRole === 'ADMIN'
  ) {
    throw bad(
      'Role must be Doctor or Staff & Groomer — the admin/super admin ' +
        'role cannot be granted.',
    );
  }
  if (accessRole === 'vet') {
    if (clinicalRole && clinicalRole !== 'vet') {
      throw bad('A Doctor invite must have the Veterinarian clinical role.');
    }
    return {
      role: 'DOCTOR', clinicalRole: 'VET',
      focus: 'Veterinarian', label: 'Doctor',
    };
  }
  if (accessRole === 'staffGroomer' || accessRole === 'groomer') {
    const clinical = clinicalRole
      ?? (accessRole === 'groomer' ? 'groomer' : 'vetAssistant');
    if (clinical === 'groomer') {
      return {
        role: 'STAFF_GROOMER', clinicalRole: 'GROOMER',
        focus: 'Groomer', label: 'Groomer (Staff & Groomer access)',
      };
    }
    if (clinical === 'vetAssistant' && accessRole === 'staffGroomer') {
      return {
        role: 'STAFF_GROOMER', clinicalRole: 'VET_ASSISTANT',
        focus: 'Clinic staff', label: 'Staff & Groomer',
      };
    }
    throw bad(
      'Staff & Groomer invites take the Vet Assistant or Groomer clinical role.',
    );
  }
  throw bad(
    'Role must be Doctor or Staff & Groomer — the admin/super admin ' +
      'role cannot be granted.',
  );
}

function initialsFor(name: string): string {
  return name.trim().split(/\s+/).map((w) => w[0] ?? '')
    .join('').slice(0, 2).toUpperCase();
}

export function mapLeave(r: LeaveRequest) {
  return {
    id: r.id, memberId: r.memberId, memberName: r.memberName,
    kind: r.kind === 'LEAVE' ? 'leave' : 'shiftSwap',
    startDate: r.startDate, endDate: r.endDate, reason: r.reason,
    status: r.status.toLowerCase(),
    decidedBy: r.decidedBy ?? undefined,
    decidedAt: r.decidedAt ?? undefined,
  };
}

export function mapBranch(b: Branch) {
  return {
    id: b.id, name: b.name, address: b.address,
    phone: b.phone, hours: b.hours,
  };
}

export function mapFeedback(f: Feedback) {
  return {
    id: f.id, ownerId: f.ownerId, petName: f.petName, rating: f.rating,
    comment: f.comment, createdAt: f.createdAt,
    serviceId: f.serviceId ?? undefined,
  };
}

/**
 * Admin workspace: team invite/clinical role, roles-editor permissions,
 * leave decisions, audit-log read, feedback, branches. Every route is
 * capability-gated to locked admin-only cells (teamManage / rolesEditor /
 * auditLog) except feedback (analytics) and branch list.
 */
@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  // ------------------------------------------------------------ team admin

  /**
   * Invite a team member. Access role is Doctor or Staff & Groomer only —
   * admin and super admin can never be granted (super admin is env-seeded). A groomer can be invited directly
   * (staffGroomer + clinicalRole 'groomer', or accessRole 'groomer' as an
   * alias) instead of inviting as staff and patching the clinical role
   * afterwards. No email is sent: the response carries the one-time
   * accept token (plaintext, shown once) for the admin to share as a
   * link; only its SHA-256 hash is stored, expiring in 7 days.
   */
  async invite(actor: AuthenticatedUser, dto: InviteStaffDto) {
    const name = dto.name.trim();
    const email = dto.email.trim().toLowerCase();
    if (!name) {
      throw new BadRequestException('Enter the team member’s name.');
    }
    if (!/^\S+@\S+\.\S+$/.test(email)) {
      throw new BadRequestException('Enter a valid email address.');
    }
    const { role, clinicalRole, focus, label } = resolveInviteRole(
      dto.accessRole, dto.clinicalRole,
    );
    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) {
      throw new BadRequestException('That email already has an account.');
    }
    // Invited accounts get an unusable random password; they cannot sign
    // in until accept-invite sets one (status INVITED blocks login).
    const passwordHash = await bcrypt.hash(randomBytes(32).toString('hex'), 12);
    const invite = newInviteToken();
    const created = await this.prisma.user.create({
      data: {
        name, email, passwordHash,
        role, clinicalRole,
        initials: initialsFor(name),
        focus,
        years: 0, bio: '', contact: email,
        status: 'INVITED', invitedAt: new Date(),
        inviteTokenHash: invite.tokenHash,
        inviteExpiresAt: invite.expiresAt,
      },
    });
    await this.audit.record({
      actorId: actor.id, actorName: actor.name,
      action: 'Invited team member', target: name,
      detail: `Invited as ${label} (${email}). Accept link expires in 7 days; no email sent.`,
    });
    await this.notifyInvitePending(created.id, name, label, email);
    return {
      ...toPublicUser(created),
      focus: created.focus, years: created.years, bio: created.bio,
      contact: created.contact, invitedAt: created.invitedAt,
      // Plaintext token, returned once. Never stored or logged.
      inviteToken: invite.token,
      inviteExpiresAt: invite.expiresAt,
    };
  }

  /**
   * Rotate a pending invite's accept token (the old link dies at once)
   * and return the new plaintext token once. Still no email — the admin
   * shares the new link manually.
   */
  async resendInvite(actor: AuthenticatedUser, id: string) {
    const target = await this.mustFindUser(id);
    this.assertNotPrivilegedInviteTarget(target);
    if (target.status !== 'INVITED') {
      throw new BadRequestException('Only pending invites can be resent.');
    }
    const invite = newInviteToken();
    const updated = await this.prisma.user.update({
      where: { id },
      data: {
        inviteTokenHash: invite.tokenHash,
        inviteExpiresAt: invite.expiresAt,
        invitedAt: new Date(),
      },
    });
    await this.audit.record({
      actorId: actor.id, actorName: actor.name,
      action: 'Resent invite link', target: target.name,
      detail: `New accept link for ${target.email}; previous link invalidated. No email sent.`,
    });
    // Fresh pending row (new timestamp/unread) for the resent invite.
    await this.notifications.retractSafe({
      dedupeKey: `team:invite:${id}`,
    });
    await this.notifyInvitePending(
      id, target.name, ROLE_LABEL[target.role] ?? target.role, target.email,
    );
    return {
      ...toPublicUser(updated),
      focus: updated.focus, years: updated.years, bio: updated.bio,
      contact: updated.contact, invitedAt: updated.invitedAt,
      inviteToken: invite.token,
      inviteExpiresAt: invite.expiresAt,
    };
  }

  async revokeInvite(actor: AuthenticatedUser, id: string) {
    const target = await this.mustFindUser(id);
    this.assertNotPrivilegedInviteTarget(target);
    if (target.status !== 'INVITED') {
      throw new BadRequestException('Only pending invites can be revoked.');
    }
    await this.prisma.user.delete({ where: { id } });
    await this.audit.record({
      actorId: actor.id, actorName: actor.name,
      action: 'Revoked invite (undo)', target: target.name,
      detail: `Invite to ${target.email} revoked.`,
    });
    await this.notifications.retractSafe({
      sourceRef: `user:${id}`, event: 'invite-pending',
    });
    return { ok: true as const };
  }

  async updateClinicalRole(
    actor: AuthenticatedUser, id: string, roleInput: string,
  ) {
    const map: Record<string, ClinicalRole> = {
      vet: 'VET', vetAssistant: 'VET_ASSISTANT', groomer: 'GROOMER',
      VET: 'VET', VET_ASSISTANT: 'VET_ASSISTANT', GROOMER: 'GROOMER',
    };
    const role = map[roleInput];
    if (!role) {
      throw new BadRequestException(
        'Clinical role must be Veterinarian, Vet Assistant, or Groomer — never admin.',
      );
    }
    const target = await this.mustFindUser(id);
    if (target.role === 'SUPER_ADMIN') {
      throw new ForbiddenException(
        'The super admin account cannot be changed here.',
      );
    }
    if (target.role === 'ADMIN' && actor.role !== 'SUPER_ADMIN') {
      throw new ForbiddenException(
        'The single admin account can only be changed by the super admin.',
      );
    }
    const prev = target.clinicalRole;
    const updated = await this.prisma.user.update({
      where: { id }, data: { clinicalRole: role },
    });
    await this.audit.record({
      actorId: actor.id, actorName: actor.name,
      action: 'Updated clinical role', target: target.name,
      detail: `${prev ? CLINICAL_LABEL[prev] : '—'} → ${CLINICAL_LABEL[role]}.`,
    });
    await this.notifications.emitSafe({
      kind: 'TEAM',
      title: `Clinical role updated: ${target.name}`,
      body:
        `${target.name} is now ${CLINICAL_LABEL[role]} ` +
        `(was ${prev ? CLINICAL_LABEL[prev] : '—'}), changed by ${actor.name}.`,
      href: '/admin/team',
      actorId: actor.id,
      recipientRole: 'ADMIN',
      sourceRef: `user:${id}`,
      event: 'clinical-role-updated',
      // Repeat role changes are new events; nothing retracts the last.
      dedupeKey: `team:clinical-role:${id}:${Date.now()}`,
    });
    return {
      ...toPublicUser(updated),
      previousClinicalRole: prev,
    };
  }

  // ------------------------------------------------------------ permissions

  async getPermissions() {
    const row = await this.prisma.clinicSettings.findUnique({
      where: { id: 'current' },
    });
    return { overrides: normalizeOverrides(row?.permissionOverrides) };
  }

  /** Frontend savePermissions: editable cells only, last-holder guard. */
  async savePermissions(actor: AuthenticatedUser, dto: SavePermissionsDto) {
    const input = dto.overrides ?? {};
    const next: PermissionOverrides = {};
    for (const [key, val] of Object.entries(input)) {
      if (!CAPABILITIES.includes(key as Capability)) {
        throw new BadRequestException(`Unknown capability ${key}`);
      }
      const cap = key as Capability;
      const cell: PermissionOverrides[Capability] = {};
      const pairs: Array<['DOCTOR' | 'STAFF_GROOMER', unknown]> = [
        ['DOCTOR', val?.DOCTOR ?? val?.vet],
        ['STAFF_GROOMER', val?.STAFF_GROOMER ?? val?.staffGroomer],
      ];
      for (const [role, v] of pairs) {
        if (v === undefined) continue;
        if (typeof v !== 'boolean') {
          throw new BadRequestException(
            `Invalid value for ${key}/${role === 'DOCTOR' ? 'vet' : 'staffGroomer'}`,
          );
        }
        if (!isPermissionEditable(cap, role)) {
          throw new BadRequestException(
            `${CAPABILITY_LABEL[cap]} is not editable for ${ROLE_LABEL[role]}.`,
          );
        }
        cell[role] = v;
      }
      if (cell.DOCTOR !== undefined || cell.STAFF_GROOMER !== undefined) {
        next[cap] = cell;
      }
    }
    const { overrides: current } = await this.getPermissions();
    const proposed = (cap: Capability, role: 'DOCTOR' | 'STAFF_GROOMER') => {
      const o = next[cap]?.[role];
      return o !== undefined ? o : can(role, cap, current);
    };
    for (const cap of CRITICAL_CAPABILITIES) {
      const roles = ['DOCTOR', 'STAFF_GROOMER'] as const;
      const before = roles.filter((r) => can(r, cap, current));
      const after = roles.filter((r) => proposed(cap, r));
      if (before.length > 0 && after.length === 0) {
        throw new BadRequestException(
          `Cannot save: no role would keep “${CAPABILITY_LABEL[cap]}”. At least one of Doctor or Staff & Groomer must hold it.`,
        );
      }
    }
    await this.prisma.clinicSettings.upsert({
      where: { id: 'current' },
      update: { permissionOverrides: next as never },
      create: {
        id: 'current', ...DEFAULT_SETTINGS,
        permissionOverrides: next as never,
      },
    });
    await this.audit.record({
      actorId: actor.id, actorName: actor.name,
      action: dto.undo ? 'Undid permission change' : 'Updated role permissions',
      target: 'Roles & permissions',
      detail: dto.undo
        ? 'Restored the previous permission set.'
        : 'Saved permission changes for Doctor and Staff & Groomer.',
    });
    return { overrides: next, previous: current };
  }

  // ------------------------------------------------------------ leave

  async listLeave() {
    const rows = await this.prisma.leaveRequest.findMany();
    return rows
      .sort((a, b) => {
        if (a.status === 'PENDING' && b.status !== 'PENDING') return -1;
        if (b.status === 'PENDING' && a.status !== 'PENDING') return 1;
        return b.startDate.localeCompare(a.startDate);
      })
      .map(mapLeave);
  }

  /**
   * Leave list scoped to the caller: teamManage (admin) sees everyone;
   * anyone else sees only their own requests. Bootstrap uses this so
   * non-admin staff can see the requests they filed.
   */
  async listLeaveFor(actor: AuthenticatedUser, seeAll: boolean) {
    const rows = await this.prisma.leaveRequest.findMany(
      seeAll ? undefined : { where: { memberId: actor.id } },
    );
    return rows
      .sort((a, b) => {
        if (a.status === 'PENDING' && b.status !== 'PENDING') return -1;
        if (b.status === 'PENDING' && a.status !== 'PENDING') return 1;
        return b.startDate.localeCompare(a.startDate);
      })
      .map(mapLeave);
  }

  /**
   * File your own leave / shift-swap request (myWork capability, all
   * roles; roles-editor denial respected). Dates are inclusive
   * YYYY-MM-DD; end must not precede start; a new request may not
   * overlap your own pending/approved requests. Notifies the admin
   * with the same leave-pending row restoreLeave emits.
   */
  async createLeave(actor: AuthenticatedUser, dto: CreateLeaveRequestDto) {
    await assertCapability(
      this.prisma, actor, 'myWork',
      'Leave requests are not available for your role.',
    );
    const kind = dto.kind === 'shiftSwap' || dto.kind === 'SHIFT_SWAP'
      ? 'SHIFT_SWAP' as const
      : dto.kind === 'leave' || dto.kind === 'LEAVE'
        ? 'LEAVE' as const
        : null;
    if (!kind) {
      return { ok: false as const, error: 'Pick leave or shift swap.' };
    }
    const dateRe = /^\d{4}-\d{2}-\d{2}$/;
    if (!dateRe.test(dto.startDate) || !dateRe.test(dto.endDate)) {
      return { ok: false as const, error: 'Enter valid dates.' };
    }
    if (dto.endDate < dto.startDate) {
      return {
        ok: false as const,
        error: 'The end date cannot be before the start date.',
      };
    }
    const reason = dto.reason.trim();
    if (!reason) {
      return { ok: false as const, error: 'Add a reason for the request.' };
    }
    const overlapping = await this.prisma.leaveRequest.findMany({
      where: {
        memberId: actor.id,
        status: { in: ['PENDING', 'APPROVED'] },
        startDate: { lte: dto.endDate },
        endDate: { gte: dto.startDate },
      },
    });
    if (overlapping.length > 0) {
      return {
        ok: false as const,
        error: 'That overlaps one of your pending or approved requests.',
      };
    }
    const created = await this.prisma.leaveRequest.create({
      data: {
        memberId: actor.id,
        memberName: actor.name,
        kind,
        startDate: dto.startDate,
        endDate: dto.endDate,
        reason,
        status: 'PENDING',
      },
    });
    const span = dto.endDate === dto.startDate
      ? dto.startDate : `${dto.startDate} to ${dto.endDate}`;
    await this.audit.record({
      actorId: actor.id, actorName: actor.name,
      action: 'Leave request filed',
      target: actor.name,
      detail: `${LEAVE_KIND_LABEL[kind]} · ${span} · ${reason}`,
    });
    await this.notifications.emitSafe({
      kind: 'TEAM',
      title: `${LEAVE_KIND_LABEL[kind]} request pending`,
      body: `${actor.name} — ${span}. ${reason}`,
      href: '/admin/leave',
      actorId: actor.id,
      recipientRole: 'ADMIN',
      sourceRef: `leave:${created.id}`,
      event: 'leave-pending',
      dedupeKey: `team:leave-pending:${created.id}`,
    });
    return { ok: true as const, request: mapLeave(created) };
  }

  /**
   * Withdraw your own still-pending request — the Undo path of create.
   * Decided requests and other people's requests are refused.
   */
  async deleteLeave(actor: AuthenticatedUser, id: string) {
    await assertCapability(
      this.prisma, actor, 'myWork',
      'Leave requests are not available for your role.',
    );
    const r = await this.prisma.leaveRequest.findUnique({ where: { id } });
    if (!r || r.memberId !== actor.id) {
      return { ok: false as const, error: `Unknown request ${id}.` };
    }
    if (r.status !== 'PENDING') {
      return {
        ok: false as const,
        error: 'That request was already decided and cannot be withdrawn.',
      };
    }
    await this.prisma.leaveRequest.delete({ where: { id } });
    await this.audit.record({
      actorId: actor.id, actorName: actor.name,
      action: 'Leave request withdrawn',
      target: actor.name,
      detail: `${LEAVE_KIND_LABEL[r.kind]} · ${r.startDate} — withdrawn by ${actor.name}.`,
    });
    await this.notifications.retractSafe({
      dedupeKey: `team:leave-pending:${id}`,
    });
    return { ok: true as const, id };
  }

  async decideLeave(
    actor: AuthenticatedUser, id: string, decision: string,
  ) {
    const r = await this.prisma.leaveRequest.findUnique({ where: { id } });
    if (!r) return { ok: false as const, error: `Unknown request ${id}.` };
    if (r.status !== 'PENDING') {
      return { ok: false as const, error: 'That request was already decided.' };
    }
    if (decision !== 'approved' && decision !== 'declined') {
      return {
        ok: false as const,
        error: 'The decision must be approved or declined.',
      };
    }
    const updated = await this.prisma.leaveRequest.update({
      where: { id },
      data: {
        status: decision === 'approved' ? 'APPROVED' : 'DECLINED',
        decidedBy: actor.name, decidedAt: new Date(),
      },
    });
    const span = r.endDate === r.startDate
      ? r.startDate : `${r.startDate} to ${r.endDate}`;
    await this.audit.record({
      actorId: actor.id, actorName: actor.name,
      action: decision === 'approved'
        ? 'Leave request approved' : 'Leave request declined',
      target: r.memberName,
      detail: `${LEAVE_KIND_LABEL[r.kind]} · ${span} · ${r.reason}`,
    });
    await this.notifications.retractSafe({
      dedupeKey: `team:leave-pending:${id}`,
    });
    await this.notifications.emitSafe({
      kind: 'TEAM',
      title: `${LEAVE_KIND_LABEL[r.kind]} request ${decision}`,
      body:
        `${r.memberName} — ${span}. ` +
        `${decision === 'approved' ? 'Approved' : 'Declined'} by ${actor.name}.`,
      // /admin/leave is admin-only; the requester lands on /team.
      href: '/team',
      actorId: actor.id,
      // Addressed to the requester (team rows are otherwise
      // admin-only); admin also sees it via admin-all visibility.
      recipientUserId: r.memberId,
      sourceRef: `leave:${id}`,
      event: 'leave-decision',
      dedupeKey: `team:leave-decision:${id}`,
    });
    return { ok: true as const, request: mapLeave(updated) };
  }

  async restoreLeave(actor: AuthenticatedUser, id: string) {
    const r = await this.prisma.leaveRequest.findUnique({ where: { id } });
    if (!r) return { ok: false as const, error: `Unknown request ${id}.` };
    if (r.status === 'PENDING') {
      return { ok: false as const, error: 'That request is already pending.' };
    }
    const updated = await this.prisma.leaveRequest.update({
      where: { id },
      data: { status: 'PENDING', decidedBy: null, decidedAt: null },
    });
    await this.audit.record({
      actorId: actor.id, actorName: actor.name,
      action: 'Leave request reopened', target: r.memberName,
      detail: `${LEAVE_KIND_LABEL[r.kind]} · ${r.startDate} — decision reverted to pending.`,
    });
    await this.notifications.retractSafe({
      dedupeKey: `team:leave-decision:${id}`,
    });
    await this.notifications.emitSafe({
      kind: 'TEAM',
      title: `${LEAVE_KIND_LABEL[r.kind]} request pending`,
      body:
        `${r.memberName} — ${r.startDate}` +
        `${r.endDate === r.startDate ? '' : ` to ${r.endDate}`}. ` +
        'Decision reverted; needs a new decision.',
      href: '/admin/leave',
      actorId: actor.id,
      recipientRole: 'ADMIN',
      sourceRef: `leave:${id}`,
      event: 'leave-pending',
      dedupeKey: `team:leave-pending:${id}`,
    });
    return { ok: true as const, request: mapLeave(updated) };
  }

  // ------------------------------------------------------------ audit read

  async listAudit(query: {
    limit?: number; offset?: number; actorId?: string;
    action?: string; target?: string;
  }) {
    const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
    const offset = Math.max(query.offset ?? 0, 0);
    const where = {
      ...(query.actorId ? { actorId: query.actorId } : {}),
      ...(query.action
        ? { action: { contains: query.action, mode: 'insensitive' as const } }
        : {}),
      ...(query.target
        ? { target: { contains: query.target, mode: 'insensitive' as const } }
        : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.auditEntry.count({ where }),
      this.prisma.auditEntry.findMany({
        where, orderBy: { at: 'desc' }, take: limit, skip: offset,
      }),
    ]);
    return {
      total, limit, offset,
      entries: rows.map((e) => ({
        id: e.id, at: e.at, actorId: e.actorId, actor: e.actorName,
        action: e.action, target: e.target, detail: e.detail,
      })),
    };
  }

  // ------------------------------------------------------------ feedback

  async listFeedback() {
    const rows = await this.prisma.feedback.findMany({
      orderBy: { createdAt: 'desc' },
    });
    const distribution: Record<number, number> = {
      1: 0, 2: 0, 3: 0, 4: 0, 5: 0,
    };
    let sum = 0;
    for (const f of rows) {
      distribution[f.rating] = (distribution[f.rating] ?? 0) + 1;
      sum += f.rating;
    }
    return {
      feedback: rows.map(mapFeedback),
      summary: {
        total: rows.length,
        average: rows.length
          ? Math.round((sum / rows.length) * 10) / 10 : 0,
        distribution,
      },
    };
  }

  // ------------------------------------------------------------ branches

  async listBranches() {
    const rows = await this.prisma.branch.findMany({
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
    return rows.map(mapBranch);
  }

  async updateBranch(
    actor: AuthenticatedUser, id: string, dto: UpdateBranchDto,
    restore = false,
  ) {
    const b = await this.prisma.branch.findUnique({ where: { id } });
    if (!b) return { ok: false as const, error: `Unknown branch ${id}.` };
    const phone = dto.phone.trim();
    const hours = dto.hours.trim();
    if (!phone) {
      return { ok: false as const, error: 'Enter the branch phone number.' };
    }
    if (!hours) {
      return { ok: false as const, error: 'Enter the branch hours.' };
    }
    const before = `${b.phone} / ${b.hours}`;
    const updated = await this.prisma.branch.update({
      where: { id }, data: { phone, hours },
    });
    await this.audit.record({
      actorId: actor.id, actorName: actor.name,
      action: restore ? 'Branch edit reverted' : 'Updated branch',
      target: b.name,
      detail: restore
        ? `Restored ${phone} / ${hours}.`
        : `${before} → ${phone} / ${hours}`,
    });
    return { ok: true as const, branch: mapBranch(updated) };
  }

  /** Invite-pending row for the admin. actorId is null on purpose:
   *  it is an open item for the admin who sent it, not an echo of
   *  their action, and it is retracted on revoke/accept. */
  private async notifyInvitePending(
    userId: string, name: string, label: string, email: string,
  ): Promise<void> {
    await this.notifications.emitSafe({
      kind: 'TEAM',
      title: `Invite pending: ${name}`,
      body: `Invited as ${label} (${email}) — hasn't accepted yet.`,
      href: '/admin/team',
      actorId: null,
      recipientRole: 'ADMIN',
      sourceRef: `user:${userId}`,
      event: 'invite-pending',
      dedupeKey: `team:invite:${userId}`,
    });
  }

  /**
   * Defensive: admin/super admin rows are never INVITED (seed-created,
   * invite cannot grant them), so resend/revoke must never touch them
   * even if a row somehow ended up in that state.
   */
  private assertNotPrivilegedInviteTarget(target: User): void {
    if (target.role === 'SUPER_ADMIN' || target.role === 'ADMIN') {
      throw new ForbiddenException(
        'Admin and super admin accounts cannot be invited or revoked here.',
      );
    }
  }

  private async mustFindUser(id: string): Promise<User> {
    const user = await this.prisma.user.findUnique({ where: { id } });
    if (!user) throw new NotFoundException(`Unknown team member ${id}`);
    return user;
  }
}
