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
  ) {}

  async list(): Promise<StaffMemberView[]> {
    const users = await this.prisma.user.findMany({
      orderBy: [{ role: 'asc' }, { name: 'asc' }],
    });
    return users.map(toStaffView);
  }

  /**
   * Admin-only (enforced by @Roles on the controller). The single admin can
   * never be deactivated — including by herself.
   */
  async deactivate(
    actor: AuthenticatedUser,
    id: string,
  ): Promise<StaffMemberView> {
    const target = await this.mustFind(id);
    if (target.role === 'ADMIN') {
      throw new ForbiddenException(
        'The single admin account cannot be deactivated.',
      );
    }
    if (target.status === 'DEACTIVATED') {
      throw new BadRequestException(`${target.name} is already deactivated.`);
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
    return toStaffView(updated);
  }

  async reactivate(
    actor: AuthenticatedUser,
    id: string,
  ): Promise<StaffMemberView> {
    const target = await this.mustFind(id);
    if (target.status === 'ACTIVE') {
      throw new BadRequestException(`${target.name} is already active.`);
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
    return toStaffView(updated);
  }

  private async mustFind(id: string): Promise<User> {
    const user = await this.prisma.user.findUnique({ where: { id } });
    if (!user) throw new NotFoundException('Staff member not found.');
    return user;
  }
}
