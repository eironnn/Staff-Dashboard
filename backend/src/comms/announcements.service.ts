import {
  BadRequestException, Injectable, NotFoundException,
} from '@nestjs/common';
import type { Announcement } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { NotificationsService } from '../comms/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import type {
  CreateAnnouncementDto, RestoreAnnouncementDto,
} from './dto';

const AUDIENCE_LABEL: Record<string, string> = {
  ALL: 'All app users',
  APP_USERS: 'Pet owners with upcoming appointments',
};

function audienceOf(input: string): 'ALL' | 'APP_USERS' {
  return input === 'all' || input === 'ALL' ? 'ALL' : 'APP_USERS';
}

export function mapAnnouncement(a: Announcement) {
  return {
    id: a.id,
    title: a.title,
    body: a.body,
    audience: a.audience === 'ALL' ? 'all' : 'app-users',
    status: a.status.toLowerCase(),
    createdAt: a.createdAt,
    sentAt: a.sentAt,
    scheduledFor: a.scheduledFor,
    audienceCount: a.audienceCount,
  };
}

/** Announcements: all roles keep the full composer (settled decision). */
@Injectable()
export class AnnouncementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async list() {
    const rows = await this.prisma.announcement.findMany({
      orderBy: { createdAt: 'asc' },
    });
    return rows.map(mapAnnouncement);
  }

  async get(id: string) {
    return mapAnnouncement(await this.mustFind(id));
  }

  async saveDraft(actor: AuthenticatedUser, dto: CreateAnnouncementDto) {
    const title = dto.title.trim();
    const body = dto.body.trim();
    if (!title) throw new BadRequestException('Give the announcement a title.');
    if (!body) throw new BadRequestException('Write the announcement body.');
    const audience = audienceOf(dto.audience);
    const created = await this.prisma.announcement.create({
      data: { title, body, audience, status: 'DRAFT' },
    });
    await this.audit.record({
      actorId: actor.id, actorName: actor.name,
      action: 'Saved announcement draft', target: title,
      detail: `Audience: ${AUDIENCE_LABEL[audience]}.`,
    });
    return mapAnnouncement(created);
  }

  async schedule(actor: AuthenticatedUser, id: string, at: string) {
    const a = await this.mustFind(id);
    if (a.status === 'SENT') {
      throw new BadRequestException('That announcement was already sent.');
    }
    const norm = at.length === 16 ? `${at}:00` : at;
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(norm)) {
      throw new BadRequestException('Pick a date and time to schedule.');
    }
    const updated = await this.prisma.announcement.update({
      where: { id },
      data: { status: 'SCHEDULED', scheduledFor: norm },
    });
    await this.audit.record({
      actorId: actor.id, actorName: actor.name,
      action: 'Scheduled announcement', target: a.title,
      detail: `Scheduled for ${norm.replace('T', ' ')}.`,
    });
    return mapAnnouncement(updated);
  }

  async unschedule(actor: AuthenticatedUser, id: string) {
    const a = await this.mustFind(id);
    if (a.status !== 'SCHEDULED') {
      throw new BadRequestException(`Announcement ${id} is not scheduled.`);
    }
    const updated = await this.prisma.announcement.update({
      where: { id },
      data: { status: 'DRAFT', scheduledFor: null },
    });
    await this.audit.record({
      actorId: actor.id, actorName: actor.name,
      action: 'Undid announcement schedule', target: a.title,
      detail: 'Back to draft.',
    });
    return mapAnnouncement(updated);
  }

  /** Send is recorded in-app state until real push/SMS delivery exists. */
  async send(actor: AuthenticatedUser, id: string) {
    const a = await this.mustFind(id);
    if (a.status === 'SENT') {
      throw new BadRequestException('That announcement was already sent.');
    }
    const updated = await this.prisma.announcement.update({
      where: { id },
      data: {
        status: 'SENT', sentAt: new Date(), scheduledFor: null,
        audienceCount: a.audienceCount ?? 1284,
      },
    });
    await this.audit.record({
      actorId: actor.id, actorName: actor.name,
      action: 'Sent announcement', target: a.title,
      detail: `Sent to ${AUDIENCE_LABEL[a.audience]}.`,
    });
    await this.notifications.emitSafe({
      kind: 'ANNOUNCEMENT',
      title: `Announcement sent: ${a.title}`,
      body: `Sent to ${AUDIENCE_LABEL[a.audience]} by ${actor.name}.`,
      href: '/announcements',
      actorId: actor.id,
      sourceRef: `announcement:${id}`,
      event: 'announcement-sent',
      dedupeKey: `announcement:sent:${id}`,
    });
    return mapAnnouncement(updated);
  }

  async undoSend(actor: AuthenticatedUser, id: string) {
    const a = await this.mustFind(id);
    if (a.status !== 'SENT') {
      throw new BadRequestException(`Announcement ${id} was not sent.`);
    }
    const updated = await this.prisma.announcement.update({
      where: { id },
      data: { status: 'DRAFT', sentAt: null },
    });
    await this.audit.record({
      actorId: actor.id, actorName: actor.name,
      action: 'Undid announcement send', target: a.title,
      detail: 'Back to draft.',
    });
    await this.notifications.retractSafe({
      dedupeKey: `announcement:sent:${id}`,
    });
    return mapAnnouncement(updated);
  }

  async delete(actor: AuthenticatedUser, id: string) {
    const a = await this.mustFind(id);
    if (a.status === 'SENT') {
      throw new BadRequestException('Sent announcements stay in the record.');
    }
    await this.prisma.announcement.delete({ where: { id } });
    await this.audit.record({
      actorId: actor.id, actorName: actor.name,
      action: 'Deleted announcement', target: a.title,
      detail: `${a.status === 'SCHEDULED' ? 'Scheduled' : 'Draft'} announcement removed.`,
    });
    return mapAnnouncement(a);
  }

  async restore(actor: AuthenticatedUser, dto: RestoreAnnouncementDto) {
    const existing = await this.prisma.announcement.findUnique({
      where: { id: dto.id },
    });
    if (existing) {
      throw new BadRequestException('That announcement is already back.');
    }
    const created = await this.prisma.announcement.create({
      data: {
        id: dto.id, title: dto.title, body: dto.body,
        audience: audienceOf(dto.audience),
        status: dto.status.toUpperCase() === 'SCHEDULED' ? 'SCHEDULED' : 'DRAFT',
        scheduledFor: dto.scheduledFor ?? null,
        audienceCount: dto.audienceCount ?? null,
      },
    });
    await this.audit.record({
      actorId: actor.id, actorName: actor.name,
      action: 'Undid announcement delete', target: dto.title,
      detail: 'Restored.',
    });
    return mapAnnouncement(created);
  }

  private async mustFind(id: string): Promise<Announcement> {
    const a = await this.prisma.announcement.findUnique({ where: { id } });
    if (!a) throw new NotFoundException(`Unknown announcement ${id}`);
    return a;
  }
}
