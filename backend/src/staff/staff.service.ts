import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { User } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { toPublicUser, type PublicUser } from '../auth/auth.service';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import type { DayHoursDto } from './dto';
import { NotificationsService } from '../comms/notifications.service';
import { PrismaService } from '../prisma/prisma.service';

export interface StaffMemberView extends PublicUser {
  focus: string | null;
  years: number | null;
  bio: string | null;
  contact: string | null;
  deactivatedAt: Date | null;
}

function toStaffView(user: User): StaffMemberView {
  return {
    ...toPublicUser(user),
    focus: user.focus,
    years: user.years,
    bio: user.bio,
    contact: user.contact,
    deactivatedAt: user.deactivatedAt,
  };
}

@Injectable()
export class StaffService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async list(): Promise<StaffMemberView[]> {
    const users = await this.prisma.user.findMany({
      orderBy: [{ role: 'asc' }, { name: 'asc' }],
    });
    return users.map(toStaffView);
  }

  /**
   * teamManage capability (admin + super admin). The super admin can never
   * be deactivated by anyone (including themselves or another super
   * admin); the single admin can be deactivated only by the super admin
   * (admin self/other still refused, keeping exactly-one-admin intact
   * until the super admin acts).
   */
  async deactivate(
    actor: AuthenticatedUser,
    id: string,
  ): Promise<StaffMemberView> {
    const target = await this.mustFind(id);
    if (target.role === 'SUPER_ADMIN') {
      throw new ForbiddenException(
        'The super admin account cannot be deactivated.',
      );
    }
    if (target.role === 'ADMIN' && actor.role !== 'SUPER_ADMIN') {
      throw new ForbiddenException(
        'The single admin account can only be deactivated by the super admin.',
      );
    }
    if (target.status === 'DEACTIVATED') {
      throw new BadRequestException(`${target.name} is already deactivated.`);
    }
    if (target.status === 'INVITED') {
      throw new BadRequestException(
        `${target.name} hasn't accepted their invite yet — revoke the invite instead of deactivating.`,
      );
    }
    const updated = await this.prisma.user.update({
      where: { id },
      data: { status: 'DEACTIVATED', deactivatedAt: new Date() },
    });
    // Kill live sessions so deactivation takes effect immediately.
    await this.prisma.refreshToken.updateMany({
      where: { userId: id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Deactivated staff member',
      target: target.name,
      detail: `${actor.name} deactivated ${target.name}.`,
    });
    await this.notifyStatus(actor, target, 'deactivated');
    return toStaffView(updated);
  }

  async reactivate(
    actor: AuthenticatedUser,
    id: string,
  ): Promise<StaffMemberView> {
    const target = await this.mustFind(id);
    // Mirror of deactivate: super admin never, admin only by super admin.
    if (target.role === 'SUPER_ADMIN') {
      throw new ForbiddenException(
        'The super admin account cannot be reactivated.',
      );
    }
    if (target.role === 'ADMIN' && actor.role !== 'SUPER_ADMIN') {
      throw new ForbiddenException(
        'The single admin account can only be reactivated by the super admin.',
      );
    }
    if (target.status === 'ACTIVE') {
      throw new BadRequestException(`${target.name} is already active.`);
    }
    // Reactivating a pending invite would flip it ACTIVE without the
    // invitee ever setting a password — the accept link is the only way in.
    if (target.status === 'INVITED') {
      throw new BadRequestException(
        `${target.name} hasn't accepted their invite yet — resend the invite link instead of reactivating.`,
      );
    }
    const updated = await this.prisma.user.update({
      where: { id },
      data: { status: 'ACTIVE', deactivatedAt: null },
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Reactivated staff member',
      target: target.name,
      detail: `${actor.name} reactivated ${target.name}.`,
    });
    await this.notifyStatus(actor, target, 'reactivated');
    return toStaffView(updated);
  }

  private async notifyStatus(
    actor: AuthenticatedUser,
    target: User,
    status: 'deactivated' | 'reactivated',
  ): Promise<void> {
    await this.notifications.emitSafe({
      kind: 'TEAM',
      title: `Team member ${status}: ${target.name}`,
      body: `${target.name} was ${status} by ${actor.name}.`,
      href: '/admin/team',
      actorId: actor.id,
      recipientRole: 'ADMIN',
      sourceRef: `user:${target.id}`,
      event: `member-${status}`,
      // Repeat deactivate/reactivate flips are new events.
      dedupeKey: `team:${status}:${target.id}:${Date.now()}`,
    });
  }

  // ------------------------------------------------------------ availability

  /** Weekly hours for one staff member (lib/data.ts getWeeklyHours). */
  async getWeeklyHours(staffId: string): Promise<{ staffId: string; days: DayHoursDto[] }> {
    await this.mustFind(staffId);
    const row = await this.prisma.staffAvailability.findUnique({
      where: { staffId },
    });
    if (!row) {
      throw new NotFoundException(`No availability for staff ${staffId}.`);
    }
    return { staffId, days: row.days as unknown as DayHoursDto[] };
  }

  /**
   * Replace a staff member's weekly hours (frontend updateWeeklyHours;
   * restoreWeeklyHours is the same write with a caller snapshot).
   * Rule (lib/access.ts): own hours need availabilityOwn (Doctor/Staff),
   * anyone else's need availabilityOthers (Admin only). The admin is not
   * clinical staff, so admin always takes the "others" branch. The super
   * admin edits anyone's hours; nobody else edits the super admin's.
   */
  async updateWeeklyHours(
    actor: AuthenticatedUser,
    staffId: string,
    days: DayHoursDto[],
  ): Promise<{ staffId: string; days: DayHoursDto[] }> {
    const target = await this.mustFind(staffId);
    this.assertCanEditAvailability(actor, staffId, target.role);
    const normalized = normalizeDays(days);
    await this.prisma.staffAvailability.upsert({
      where: { staffId },
      update: { days: normalized as never },
      create: { staffId, days: normalized as never },
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Updated availability',
      target: target.name,
      detail: `Weekly hours for ${target.name} updated by ${actor.name}.`,
    });
    return { staffId, days: normalized };
  }

  private assertCanEditAvailability(
    actor: AuthenticatedUser,
    staffId: string,
    targetRole: User['role'],
  ): void {
    if (actor.role === 'SUPER_ADMIN') return; // full access, incl. own
    if (targetRole === 'SUPER_ADMIN') {
      throw new ForbiddenException(
        'Only the super admin can edit the super admin’s hours.',
      );
    }
    if (actor.role === 'ADMIN') return; // availabilityOthers
    if (actor.id === staffId) return; // availabilityOwn
    throw new ForbiddenException(
      'Availability: edit others\u2019 hours is not available for your role.',
    );
  }

  private async mustFind(id: string): Promise<User> {
    const user = await this.prisma.user.findUnique({ where: { id } });
    if (!user) throw new NotFoundException('Staff member not found.');
    return user;
  }
}

/** Validate + sort a DayHours[] payload: exactly days 0-6 once each,
 * every block start < end. Disabled days keep no blocks (frontend shape). */
export function normalizeDays(days: DayHoursDto[]): DayHoursDto[] {
  if (!Array.isArray(days) || days.length !== 7) {
    throw new BadRequestException('Weekly hours must cover all 7 days.');
  }
  const seen = new Set<number>();
  for (const d of days) {
    if (seen.has(d.day)) {
      throw new BadRequestException(`Duplicate day ${d.day} in weekly hours.`);
    }
    seen.add(d.day);
    for (const b of d.blocks ?? []) {
      if (b.start >= b.end) {
        throw new BadRequestException(
          `Time block ${b.start}-${b.end} must start before it ends.`,
        );
      }
    }
  }
  return [...days]
    .sort((a, b) => a.day - b.day)
    .map((d) => ({
      day: d.day,
      enabled: d.enabled,
      blocks: d.enabled ? d.blocks : [],
    }));
}
