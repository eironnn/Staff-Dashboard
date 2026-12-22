import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Reminder } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { PrismaService } from '../prisma/prisma.service';
import type { CreateReminderDto, RestoreReminderDto } from './dto';

/**
 * Reminders — parity with the frontend createReminder / sendReminder /
 * reopenReminder / deleteReminder / restoreReminder actions. The
 * reminders capability is all-role. Sending is instant; "sent" is
 * in-app state only until real SMS/push delivery lands.
 */
@Injectable()
export class RemindersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Pending first (soonest due), then sent (newest) — frontend getReminders. */
  async list(): Promise<Reminder[]> {
    const reminders = await this.prisma.reminder.findMany({
      include: { pet: { select: { id: true, name: true, petCode: true } } },
    });
    return reminders.sort((a, b) => {
      if (a.status !== b.status) return a.status === 'PENDING' ? -1 : 1;
      return a.status === 'PENDING'
        ? a.dueAt.localeCompare(b.dueAt)
        : b.createdAt.getTime() - a.createdAt.getTime();
    }) as Reminder[];
  }

  async create(
    actor: AuthenticatedUser,
    dto: CreateReminderDto,
  ): Promise<Reminder> {
    const pet = await this.prisma.pet.findUnique({ where: { id: dto.petId } });
    if (!pet) throw new NotFoundException(`Unknown pet ${dto.petId}.`);
    const label = dto.label.trim();
    if (!label) throw new BadRequestException('Enter a reminder label.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dto.dueAt)) {
      throw new BadRequestException('Enter a valid due date.');
    }
    const created = await this.prisma.reminder.create({
      data: {
        petId: dto.petId,
        type: dto.type,
        label,
        dueAt: dto.dueAt,
        status: dto.sendNow ? 'SENT' : 'PENDING',
        sentAt: dto.sendNow ? new Date() : null,
        source: dto.source?.trim() || null,
      },
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: dto.sendNow ? 'Sent reminder' : 'Created reminder',
      target: `${label} · ${pet.name}`,
      detail: dto.sendNow
        ? `Reminder sent to ${pet.name}'s owner by ${actor.name} (in-app state; no SMS/push yet).`
        : `Reminder set for ${pet.name} by ${actor.name}, due ${dto.dueAt}.`,
    });
    return created;
  }

  /** Send a pending reminder (instant; in-app state only). */
  async send(actor: AuthenticatedUser, id: string): Promise<Reminder> {
    const reminder = await this.mustFind(id);
    if (reminder.status === 'SENT') {
      throw new ConflictException('That reminder was already sent.');
    }
    const updated = await this.prisma.reminder.update({
      where: { id },
      data: { status: 'SENT', sentAt: new Date() },
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Sent reminder',
      target: `${reminder.label} · ${id}`,
      detail: `Reminder sent by ${actor.name} (in-app state; no SMS/push yet).`,
    });
    return updated;
  }

  /** Undo a send: sent → pending again. */
  async reopen(actor: AuthenticatedUser, id: string): Promise<Reminder> {
    const reminder = await this.mustFind(id);
    if (reminder.status !== 'SENT') {
      throw new ConflictException('That reminder is not sent.');
    }
    const updated = await this.prisma.reminder.update({
      where: { id },
      data: { status: 'PENDING', sentAt: null },
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Reopened reminder',
      target: `${reminder.label} · ${id}`,
      detail: `Reminder reopened by ${actor.name}.`,
    });
    return updated;
  }

  /** Delete a reminder; returns the snapshot so Undo can restore it. */
  async remove(
    actor: AuthenticatedUser,
    id: string,
  ): Promise<{ ok: true; reminder: Reminder }> {
    const reminder = await this.mustFind(id);
    await this.prisma.reminder.delete({ where: { id } });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Deleted reminder',
      target: `${reminder.label} · ${id}`,
      detail: `Reminder deleted by ${actor.name}.`,
    });
    return { ok: true, reminder };
  }

  /** Re-insert a deleted reminder exactly (Undo of delete). */
  async restore(
    actor: AuthenticatedUser,
    dto: RestoreReminderDto,
  ): Promise<Reminder> {
    const existing = await this.prisma.reminder.findUnique({
      where: { id: dto.id },
    });
    if (existing) {
      throw new ConflictException('That reminder is already there.');
    }
    const pet = await this.prisma.pet.findUnique({ where: { id: dto.petId } });
    if (!pet) throw new NotFoundException(`Unknown pet ${dto.petId}.`);
    const restored = await this.prisma.reminder.create({
      data: {
        id: dto.id,
        petId: dto.petId,
        type: dto.type,
        label: dto.label,
        dueAt: dto.dueAt,
        status: dto.status,
        sentAt: dto.status === 'SENT' ? new Date() : null,
        source: dto.source?.trim() || null,
      },
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Restored reminder',
      target: `${dto.label} · ${dto.id}`,
      detail: `Reminder restored by ${actor.name}.`,
    });
    return restored;
  }

  private async mustFind(id: string): Promise<Reminder> {
    const reminder = await this.prisma.reminder.findUnique({ where: { id } });
    if (!reminder) throw new NotFoundException(`Unknown reminder ${id}.`);
    return reminder;
  }
}
