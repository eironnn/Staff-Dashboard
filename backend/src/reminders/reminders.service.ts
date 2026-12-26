import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Reminder } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { NotificationsService } from '../comms/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import type { CreateReminderDto, RestoreReminderDto } from './dto';

/** Vaccination due within this many days (or already overdue) reminds. */
export const VACCINE_LEAD_DAYS = 30;
/** Confirmed/booked appointment starting within this many days reminds. */
export const APPOINTMENT_LEAD_DAYS = 7;

const MANILA_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Manila',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** YYYY-MM-DD plus n days (UTC math on the date string). */
function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export interface GenerateRemindersResult {
  created: Reminder[];
  createdCount: number;
  skippedCount: number;
}

/**
 * Reminders — parity with the frontend createReminder / sendReminder /
 * reopenReminder / deleteReminder / restoreReminder actions. The
 * reminders capability is all-role. Sending is instant; "sent" is
 * in-app state only until real SMS/push delivery lands.
 *
 * Slice B adds due-date generation: scan vaccination due dates and
 * upcoming confirmed/booked appointments and create PENDING reminders
 * staff then review/send. Dedupe is by unique dedupeKey plus a
 * pet+type+dueAt match against existing reminders (manual ones
 * included), so re-running creates nothing twice. In-app only — no
 * SMS/email is sent by generation.
 */
@Injectable()
export class RemindersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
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
    if (dto.sendNow) await this.notifySent(actor, created, pet.name);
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
    await this.notifySent(actor, updated);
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
    await this.notifications.retractSafe({
      dedupeKey: `reminder:sent:${id}`,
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
    await this.notifications.retractSafe({
      dedupeKey: `reminder:sent:${id}`,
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
        dedupeKey: dto.dedupeKey ?? null,
      },
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Restored reminder',
      target: `${dto.label} · ${dto.id}`,
      detail: `Reminder restored by ${actor.name}.`,
    });
    if (dto.status === 'SENT') await this.notifySent(actor, restored);
    return restored;
  }

  /**
   * Generate pending reminders from due dates (Slice B):
   * - Vaccinations: latest dose per pet+name whose dueDate is overdue
   *   or within VACCINE_LEAD_DAYS.
   * - Appointments: CONFIRMED/BOOKED, not no-show, starting within
   *   APPOINTMENT_LEAD_DAYS (grooming line -> GROOMING, else CHECKUP).
   * Existing reminders (any status) with the same dedupeKey or the
   * same pet+type+dueAt are skipped and counted.
   */
  async generate(
    actor: AuthenticatedUser,
  ): Promise<GenerateRemindersResult> {
    const today = MANILA_DAY.format(new Date());
    const vaccineHorizon = addDays(today, VACCINE_LEAD_DAYS);
    const apptHorizon = new Date(
      Date.now() + APPOINTMENT_LEAD_DAYS * 86_400_000,
    );

    const [vaccinations, appointments, existing] = await Promise.all([
      this.prisma.vaccination.findMany({
        where: { dueDate: { lte: vaccineHorizon } },
        include: { pet: { select: { id: true, name: true } } },
        orderBy: { dueDate: 'asc' },
      }),
      this.prisma.appointment.findMany({
        where: {
          status: { in: ['CONFIRMED', 'BOOKED'] },
          noShowAt: null,
          start: { gt: new Date(), lte: apptHorizon },
        },
        include: { pet: { select: { id: true, name: true } } },
        orderBy: { start: 'asc' },
      }),
      this.prisma.reminder.findMany({
        select: { petId: true, type: true, dueAt: true, dedupeKey: true },
      }),
    ]);

    const seenKeys = new Set(
      existing.map((r) => r.dedupeKey).filter(Boolean) as string[],
    );
    const seenSlots = new Set(
      existing.map((r) => `${r.petId}|${r.type}|${r.dueAt}`),
    );

    interface Candidate {
      petId: string;
      petName: string;
      type: 'VACCINE' | 'CHECKUP' | 'GROOMING';
      label: string;
      dueAt: string;
      source: string;
      dedupeKey: string;
    }
    const candidates: Candidate[] = [];

    // Only the latest dose per pet+vaccine name can be due; an older
    // dose superseded by a newer one must not remind.
    const latestByPetVaccine = new Map<string, (typeof vaccinations)[number]>();
    for (const v of vaccinations) {
      const key = `${v.petId}|${v.name.toLowerCase()}`;
      const prev = latestByPetVaccine.get(key);
      if (!prev || v.dueDate > prev.dueDate) latestByPetVaccine.set(key, v);
    }
    // A newer dose beyond the horizon also supersedes: check all doses
    // for the candidate pets/names is overkill — dueDate ordering above
    // only sees doses due within the horizon. Guard by querying newer
    // doses for exactly those pet+name pairs.
    const pairs = [...latestByPetVaccine.values()];
    if (pairs.length > 0) {
      const newer = await this.prisma.vaccination.findMany({
        where: {
          OR: pairs.map((v) => ({
            petId: v.petId,
            name: v.name,
            dueDate: { gt: v.dueDate },
          })),
        },
        select: { petId: true, name: true },
      });
      const superseded = new Set(
        newer.map((v) => `${v.petId}|${v.name.toLowerCase()}`),
      );
      for (const v of pairs) {
        if (superseded.has(`${v.petId}|${v.name.toLowerCase()}`)) continue;
        candidates.push({
          petId: v.petId,
          petName: v.pet.name,
          type: 'VACCINE',
          label: `${v.name} booster due`,
          dueAt: v.dueDate,
          source: v.name,
          dedupeKey: `auto:vaccination:${v.id}`,
        });
      }
    }

    for (const a of appointments) {
      candidates.push({
        petId: a.petId,
        petName: a.pet.name,
        type: a.serviceKind === 'GROOMING' ? 'GROOMING' : 'CHECKUP',
        label: `${a.serviceName} appointment`,
        dueAt: MANILA_DAY.format(a.start),
        source: `Appointment · ${MANILA_DAY.format(a.start)}`,
        dedupeKey: `auto:appointment:${a.id}`,
      });
    }

    const created: Reminder[] = [];
    let skippedCount = 0;
    for (const c of candidates) {
      const slot = `${c.petId}|${c.type}|${c.dueAt}`;
      if (seenKeys.has(c.dedupeKey) || seenSlots.has(slot)) {
        skippedCount++;
        continue;
      }
      try {
        const row = await this.prisma.reminder.create({
          data: {
            petId: c.petId,
            type: c.type,
            label: c.label,
            dueAt: c.dueAt,
            status: 'PENDING',
            source: c.source,
            dedupeKey: c.dedupeKey,
          },
          include: { pet: { select: { id: true, name: true, petCode: true } } },
        });
        created.push(row as Reminder);
        seenKeys.add(c.dedupeKey);
        seenSlots.add(slot);
      } catch {
        // Unique dedupeKey raced a concurrent generation: count as skip.
        skippedCount++;
      }
    }

    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Generated reminders',
      target: 'Reminders',
      detail: `${created.length} reminder(s) generated from due dates by ${actor.name} (${skippedCount} already covered; in-app only, nothing sent).`,
    });
    return { created, createdCount: created.length, skippedCount };
  }

  /** Sent-reminder row, scoped to the clinic half the type belongs
   *  to (grooming -> Staff & Groomer, everything else clinical). */
  private async notifySent(
    actor: AuthenticatedUser,
    reminder: Reminder,
    petName?: string,
  ): Promise<void> {
    await this.notifications.emitSafe({
      kind: 'REMINDER',
      title: `Reminder sent: ${reminder.label}`,
      body:
        `${petName ? `${petName} — ` : ''}${reminder.label}, ` +
        `due ${reminder.dueAt}. Sent by ${actor.name}.`,
      href: '/reminders',
      reminderScope: reminder.type === 'GROOMING' ? 'GROOMING' : 'CLINICAL',
      actorId: actor.id,
      sourceRef: `reminder:${reminder.id}`,
      event: 'reminder-sent',
      dedupeKey: `reminder:sent:${reminder.id}`,
    });
  }

  private async mustFind(id: string): Promise<Reminder> {
    const reminder = await this.prisma.reminder.findUnique({ where: { id } });
    if (!reminder) throw new NotFoundException(`Unknown reminder ${id}.`);
    return reminder;
  }
}
