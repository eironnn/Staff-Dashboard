import {
  BadRequestException, ForbiddenException, Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { AccessRole, ClinicNotification } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { PrismaService } from '../prisma/prisma.service';

export const NOTIFICATION_KINDS = [
  'booking', 'triage', 'inbox', 'order',
  'inventory', 'reminder', 'announcement', 'team',
] as const;
export type NotificationKindName = (typeof NOTIFICATION_KINDS)[number];

export type NotificationPrefs = Record<NotificationKindName, boolean>;

export function defaultPrefs(): NotificationPrefs {
  return {
    booking: true, triage: true, inbox: true, order: true,
    inventory: true, reminder: true, announcement: true, team: true,
  };
}

export function normalizePrefs(raw: unknown): NotificationPrefs {
  const prefs = defaultPrefs();
  if (raw && typeof raw === 'object') {
    for (const kind of NOTIFICATION_KINDS) {
      const v = (raw as Record<string, unknown>)[kind];
      if (typeof v === 'boolean') prefs[kind] = v;
    }
  }
  return prefs;
}

/** lib/access.ts notificationVisible, verbatim role scoping. */
export function notificationVisible(
  role: AccessRole,
  n: Pick<ClinicNotification, 'kind' | 'urgent' | 'reminderScope'>,
): boolean {
  if (role === 'ADMIN') return true;
  switch (n.kind) {
    case 'BOOKING':
      return role === 'DOCTOR';
    case 'TRIAGE':
      return role === 'DOCTOR' && n.urgent === true;
    case 'INBOX':
      return true;
    case 'ORDER':
    case 'INVENTORY':
      return role === 'STAFF_GROOMER';
    case 'REMINDER':
      return (
        (role === 'DOCTOR' && n.reminderScope === 'CLINICAL') ||
        (role === 'STAFF_GROOMER' && n.reminderScope === 'GROOMING')
      );
    case 'ANNOUNCEMENT':
      return true;
    case 'TEAM':
      return false;
  }
}

export function mapNotification(n: ClinicNotification) {
  return {
    id: n.id,
    kind: n.kind.toLowerCase(),
    title: n.title,
    body: n.body,
    at: n.at,
    read: n.read,
    href: n.href,
    urgent: n.urgent ?? undefined,
    reminderScope: n.reminderScope?.toLowerCase(),
  };
}

@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Role-scoped + own prefs-filtered list, newest first. */
  async list(actor: AuthenticatedUser) {
    const [rows, prefs] = await Promise.all([
      this.prisma.clinicNotification.findMany({ orderBy: { at: 'desc' } }),
      this.getPrefs(actor),
    ]);
    return rows
      .filter(
        (n) =>
          notificationVisible(actor.role, n) &&
          prefs[n.kind.toLowerCase() as NotificationKindName],
      )
      .map(mapNotification);
  }

  async unreadCount(actor: AuthenticatedUser) {
    const list = await this.list(actor);
    return { count: list.filter((n) => !n.read).length };
  }

  async markRead(actor: AuthenticatedUser, id: string) {
    const n = await this.mustFindVisible(actor, id);
    const updated = n.read
      ? n
      : await this.prisma.clinicNotification.update({
          where: { id }, data: { read: true },
        });
    return mapNotification(updated);
  }

  async unmarkRead(actor: AuthenticatedUser, id: string) {
    await this.mustFindVisible(actor, id);
    const updated = await this.prisma.clinicNotification.update({
      where: { id }, data: { read: false },
    });
    return mapNotification(updated);
  }

  async markAllRead(actor: AuthenticatedUser) {
    const rows = await this.prisma.clinicNotification.findMany();
    const ids = rows
      .filter((n) => notificationVisible(actor.role, n) && !n.read)
      .map((n) => n.id);
    if (ids.length > 0) {
      await this.prisma.clinicNotification.updateMany({
        where: { id: { in: ids } }, data: { read: true },
      });
    }
    return this.list(actor);
  }

  /** Undo of mark-all: caller snapshot of previously-unread ids. */
  async restoreUnread(actor: AuthenticatedUser, ids: string[]) {
    const rows = await this.prisma.clinicNotification.findMany({
      where: { id: { in: ids } },
    });
    const visible = rows
      .filter((n) => notificationVisible(actor.role, n))
      .map((n) => n.id);
    if (visible.length > 0) {
      await this.prisma.clinicNotification.updateMany({
        where: { id: { in: visible } }, data: { read: false },
      });
    }
    return this.list(actor);
  }

  // ------------------------------------------------------------ own prefs

  async getPrefs(actor: AuthenticatedUser): Promise<NotificationPrefs> {
    const user = await this.prisma.user.findUnique({
      where: { id: actor.id },
      select: { notificationPrefs: true },
    });
    return normalizePrefs(user?.notificationPrefs);
  }

  async updatePref(
    actor: AuthenticatedUser, kind: string, value: boolean,
  ): Promise<NotificationPrefs> {
    if (!NOTIFICATION_KINDS.includes(kind as NotificationKindName)) {
      throw new BadRequestException(`Unknown notification type ${kind}`);
    }
    if (typeof value !== 'boolean') {
      throw new BadRequestException('Invalid preference value.');
    }
    const prefs = await this.getPrefs(actor);
    prefs[kind as NotificationKindName] = value;
    await this.savePrefs(actor, prefs);
    return prefs;
  }

  async resetPrefs(actor: AuthenticatedUser): Promise<NotificationPrefs> {
    const prefs = defaultPrefs();
    await this.savePrefs(actor, prefs);
    return prefs;
  }

  async restorePrefs(
    actor: AuthenticatedUser,
    input: Record<string, unknown>,
  ): Promise<NotificationPrefs> {
    const prefs = defaultPrefs();
    for (const kind of NOTIFICATION_KINDS) {
      const v = input?.[kind];
      if (typeof v !== 'boolean') {
        throw new BadRequestException(`Invalid preference for ${kind}.`);
      }
      prefs[kind] = v;
    }
    await this.savePrefs(actor, prefs);
    return prefs;
  }

  private async savePrefs(
    actor: AuthenticatedUser, prefs: NotificationPrefs,
  ): Promise<void> {
    await this.prisma.user.update({
      where: { id: actor.id },
      data: { notificationPrefs: prefs as never },
    });
    await this.audit.record({
      actorId: actor.id, actorName: actor.name,
      action: 'Updated notification preferences', target: actor.name,
      detail: 'Notification type preferences changed in Settings.',
    });
  }

  private async mustFindVisible(
    actor: AuthenticatedUser, id: string,
  ): Promise<ClinicNotification> {
    const n = await this.prisma.clinicNotification.findUnique({
      where: { id },
    });
    if (!n) throw new NotFoundException(`Unknown notification ${id}`);
    if (!notificationVisible(actor.role, n)) {
      throw new ForbiddenException('That notification is not for your role.');
    }
    return n;
  }
}
