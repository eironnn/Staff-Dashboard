import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  Appointment,
  Invoice,
  QueueStage,
  RecurringRule,
  WaitlistEntry,
  WaitingEntry,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { NotificationsService } from '../comms/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { serviceKindForRole, wholePesosPrice } from '../services/catalog';
import { claimPromo, recordRedemption, releasePromo } from '../services/promo';
import type {
  CreateAppointmentDto,
  CreateRecurringRuleDto,
  JoinWaitlistDto,
  RestoreWaitlistDto,
} from './dto';

const QUEUE_ORDER: readonly QueueStage[] = ['WAITING', 'IN_ROOM', 'DONE'];
const QUEUE_LABEL: Record<QueueStage, string> = {
  WAITING: 'Waiting',
  IN_ROOM: 'In room',
  DONE: 'Done',
};

/** Service line -> the role that decides its bookings. */
function lineRole(serviceKind: string): 'DOCTOR' | 'STAFF_GROOMER' {
  return serviceKind === 'GROOMING' ? 'STAFF_GROOMER' : 'DOCTOR';
}

const WHEN = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Manila',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

/** "Oct 19, 9:30 AM" in clinic time, for notification copy. */
function formatWhen(at: Date): string {
  return WHEN.format(at);
}

const MANILA_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Manila',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * Appointments full lifecycle — parity with the frontend actions in
 * lib/actions.ts (confirm/decline/reschedule + undos, check-in/queue,
 * waitlist, recurring pause/resume). Role rules are server-enforced here;
 * the frontend capability matrix (lib/access.ts) is the source:
 * - bookings capability: all roles, but Staff & Groomer decide GROOMING
 *   bookings only, and only their own (tightened in the thin slice).
 * - checkin capability: all roles (check-in, queue, waitlist).
 * - recurring: Staff & Groomer manage grooming schedules only.
 * There is deliberately no cancel/complete endpoint: decline is the
 * cancel path and queue Done completes a visit without changing
 * appointment status. Slice B adds delete of a still-pending request
 * (Undo of staff create) and mark/undo no-show (client counter).
 */
@Injectable()
export class AppointmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  list(): Promise<Appointment[]> {
    return this.prisma.appointment.findMany({
      orderBy: { start: 'asc' },
      include: {
        pet: { select: { id: true, name: true, petCode: true } },
        staff: { select: { id: true, name: true, role: true } },
      },
    });
  }

  async get(id: string): Promise<Appointment> {
    return this.mustFind(id);
  }

  /**
   * Create a booking request (status REQUEST_PENDING, awaiting decision).
   * All authenticated roles may create a request; the confirm/decline
   * decision is where clinical-vs-grooming rights bite. Name, kind,
   * duration and price are snapshots derived from the active Service
   * catalog row — never from the client. The assigned staff member must
   * be active clinical staff matching the service line, and must not
   * already hold an overlapping non-cancelled appointment.
   */
  async create(
    actor: AuthenticatedUser,
    dto: CreateAppointmentDto,
  ): Promise<Appointment> {
    const pet = await this.prisma.pet.findUnique({ where: { id: dto.petId } });
    if (!pet) throw new NotFoundException('Pet not found.');
    const service = await this.prisma.service.findUnique({
      where: { id: dto.serviceId },
    });
    if (!service || !service.active) {
      throw new BadRequestException(
        `Unknown or inactive service: ${dto.serviceId}.`,
      );
    }
    const serviceKind = serviceKindForRole(service.role);
    // Whole pesos or reject (never round) — see wholePesosPrice.
    const price = wholePesosPrice(service);
    const staff = await this.assertAssignableStaff(dto.staffId, serviceKind);
    const start = new Date(dto.start);
    await this.assertNoConflict(dto.staffId, start, service.durationMinutes);
    // Promo claim + booking + redemption + audit in one transaction:
    // an invalid/used-up code rejects the whole creation (never a
    // silent full-price booking), and the conditional decrement makes
    // the usage limit race-safe. Discount floors to whole pesos.
    const created = await this.prisma.$transaction(async (tx) => {
      const claim = await claimPromo(tx, {
        code: dto.promoCode,
        totalCentavos: service.priceCentavos,
        wholePesos: true,
        serviceId: service.id,
        petId: pet.id,
      });
      const payable = claim
        ? claim.totalAfterCentavos / 100
        : price;
      const row = await tx.appointment.create({
        data: {
          petId: dto.petId,
          serviceId: service.id,
          serviceName: service.name,
          serviceKind,
          staffId: dto.staffId,
          start,
          durationMinutes: service.durationMinutes,
          status: 'REQUEST_PENDING',
          price: payable,
          promoCode: claim?.code ?? null,
          discountCentavos: claim?.discountCentavos ?? 0,
          sickPet: dto.sickPet ?? false,
          triageSummary: dto.triageSummary ?? null,
          notes: dto.notes?.trim() || null,
          groomingIntake: (dto.groomingIntake ?? undefined) as never,
        },
        include: {
          pet: { select: { id: true, name: true, petCode: true } },
          staff: { select: { id: true, name: true, role: true } },
        },
      });
      if (claim) {
        await recordRedemption(tx, claim, {
          appointmentId: row.id,
          clientId: pet.ownerId,
          petId: pet.id,
        });
      }
      await this.audit.record(
        {
          actorId: actor.id,
          actorName: actor.name,
          action: 'Created booking request',
          target: `${service.name} · ${row.id}`,
          detail:
            `Booking request ${row.id} for ${pet.name} with ${staff.name} created by ${actor.name}.` +
            (claim
              ? ` Promo ${claim.code} redeemed: ${claim.discountCentavos} centavos off, payable ${payable} pesos.`
              : ''),
        },
        tx,
      );
      return row;
    });
    await this.notifyNeedsDecision(actor.id, created, pet.name);
    return created;
  }

  /**
   * Delete a still-pending booking request — the Undo path of staff
   * create (Slice A delete-undo pattern). Decision rights apply, so a
   * groomer cannot delete clinical requests; decided bookings keep the
   * decline/undo-decision lifecycle and cannot be deleted.
   */
  async deletePending(
    actor: AuthenticatedUser,
    id: string,
  ): Promise<{ ok: true }> {
    const appt = await this.mustFind(id);
    this.assertCanDecide(actor, appt);
    if (appt.status !== 'REQUEST_PENDING') {
      throw new BadRequestException(
        `Only a pending booking request can be deleted (${id} is ${appt.status}).`,
      );
    }
    await this.prisma.$transaction(async (tx) => {
      // Undo of create releases any promo use back to the code.
      const released = await releasePromo(tx, { appointmentId: id });
      await tx.appointment.delete({ where: { id } });
      await this.audit.record(
        {
          actorId: actor.id,
          actorName: actor.name,
          action: 'Deleted booking request',
          target: `${appt.serviceName} · ${appt.id}`,
          detail:
            `Pending booking request ${appt.id} deleted by ${actor.name}.` +
            (released && appt.promoCode
              ? ` Promo ${appt.promoCode} use released.`
              : ''),
        },
        tx,
      );
    });
    await this.notifications.retractSafe({
      dedupeKey: `booking:needs-decision:${appt.id}`,
    });
    return { ok: true };
  }

  /**
   * Mark a confirmed/booked visit a no-show (Slice B client counters).
   * Check-in-desk action (checkin capability, all roles, like check-in
   * itself). The visit must be due (start not in the future) and not
   * checked in. Status is unchanged; noShowAt is the marker and the
   * client's noShows counter increments in the same transaction.
   */
  async markNoShow(
    actor: AuthenticatedUser,
    id: string,
  ): Promise<Appointment> {
    const appt = await this.mustFind(id);
    if (appt.status !== 'CONFIRMED' && appt.status !== 'BOOKED') {
      throw new BadRequestException(
        `Only confirmed or booked appointments can be marked no-show (${id} is ${appt.status}).`,
      );
    }
    if (appt.noShowAt) {
      throw new ConflictException('That appointment is already marked no-show.');
    }
    if (appt.start.getTime() > Date.now()) {
      throw new BadRequestException(
        'That appointment has not started yet — it cannot be a no-show.',
      );
    }
    const entry = await this.prisma.waitingEntry.findUnique({
      where: { appointmentId: id },
    });
    if (entry) {
      throw new ConflictException(
        'That appointment was checked in — it is not a no-show.',
      );
    }
    const pet = await this.prisma.pet.findUnique({
      where: { id: appt.petId },
      select: { id: true, name: true, ownerId: true },
    });
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.appointment.update({
        where: { id },
        data: { noShowAt: new Date() },
      });
      if (pet?.ownerId) {
        await tx.client.update({
          where: { id: pet.ownerId },
          data: { noShows: { increment: 1 } },
        });
      }
      return row;
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Marked no-show',
      target: `${appt.serviceName} · ${appt.id}`,
      detail: `Appointment ${appt.id}${pet ? ` for ${pet.name}` : ''} marked no-show by ${actor.name}.`,
    });
    return updated;
  }

  /** Undo a no-show mark: clears the marker and the counter increment. */
  async undoNoShow(
    actor: AuthenticatedUser,
    id: string,
  ): Promise<Appointment> {
    const appt = await this.mustFind(id);
    if (!appt.noShowAt) {
      throw new BadRequestException('That appointment is not marked no-show.');
    }
    const pet = await this.prisma.pet.findUnique({
      where: { id: appt.petId },
      select: { id: true, name: true, ownerId: true },
    });
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.appointment.update({
        where: { id },
        data: { noShowAt: null },
      });
      if (pet?.ownerId) {
        // Floor at 0: the counter is a maintained total, never negative.
        await tx.client.updateMany({
          where: { id: pet.ownerId, noShows: { gt: 0 } },
          data: { noShows: { decrement: 1 } },
        });
      }
      return row;
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Undid no-show mark',
      target: `${appt.serviceName} · ${appt.id}`,
      detail: `No-show mark on appointment ${appt.id} undone by ${actor.name}.`,
    });
    return updated;
  }

  confirm(actor: AuthenticatedUser, id: string): Promise<Appointment> {
    return this.decide(actor, id, 'confirm');
  }

  decline(
    actor: AuthenticatedUser,
    id: string,
    reason?: string,
  ): Promise<Appointment> {
    return this.decide(actor, id, 'decline', reason);
  }

  /** Undo a confirm/decline decision: back to REQUEST_PENDING. */
  async undoDecision(
    actor: AuthenticatedUser,
    id: string,
  ): Promise<Appointment> {
    const appt = await this.mustFind(id);
    this.assertCanDecide(actor, appt);
    if (appt.status !== 'CONFIRMED' && appt.status !== 'CANCELLED') {
      throw new BadRequestException(
        `Nothing to undo for appointment ${id} with status ${appt.status}.`,
      );
    }
    const updated = await this.prisma.appointment.update({
      where: { id },
      data: { status: 'REQUEST_PENDING', cancelNote: null },
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Undid booking decision',
      target: `${appt.serviceName} · ${appt.id}`,
      detail: `Booking ${appt.id} returned to request-pending by ${actor.name}.`,
    });
    await this.notifications.retractSafe({
      sourceRef: `appointment:${appt.id}`,
      events: ['booking-confirmed', 'booking-declined'],
    });
    await this.notifyNeedsDecision(actor.id, updated);
    return updated;
  }

  /**
   * Reschedule a booking request (frontend: only REQUEST_PENDING moves).
   * The previous start is stored so undo works without caller state.
   */
  async reschedule(
    actor: AuthenticatedUser,
    id: string,
    newStart: string,
  ): Promise<Appointment> {
    const appt = await this.mustFind(id);
    this.assertCanDecide(actor, appt);
    if (appt.status !== 'REQUEST_PENDING') {
      throw new BadRequestException(
        `Cannot reschedule appointment ${id} with status ${appt.status}.`,
      );
    }
    const start = new Date(newStart);
    await this.assertNoConflict(
      appt.staffId,
      start,
      appt.durationMinutes,
      appt.id,
    );
    const updated = await this.prisma.appointment.update({
      where: { id },
      data: { start, previousStart: appt.start },
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Rescheduled booking',
      target: `${appt.serviceName} · ${appt.id}`,
      detail: `Booking ${appt.id} moved from ${appt.start.toISOString()} to ${start.toISOString()} by ${actor.name}.`,
    });
    await this.notifications.emitSafe({
      kind: 'BOOKING',
      title: 'Booking request rescheduled',
      body: `${appt.serviceName} moved to ${formatWhen(start)} by ${actor.name}.`,
      href: '/bookings',
      actorId: actor.id,
      recipientRole: lineRole(appt.serviceKind),
      sourceRef: `appointment:${appt.id}`,
      event: 'booking-rescheduled',
      // Target time discriminates repeat reschedules (no undo retracts
      // an earlier one when a later reschedule supersedes it).
      dedupeKey: `booking:rescheduled:${appt.id}:${start.toISOString()}`,
    });
    return updated;
  }

  /** Undo a reschedule: restore the original start (caller-supplied, as in
   * the frontend, or the stored previousStart when omitted). */
  async undoReschedule(
    actor: AuthenticatedUser,
    id: string,
    originalStart?: string,
  ): Promise<Appointment> {
    const appt = await this.mustFind(id);
    this.assertCanDecide(actor, appt);
    if (appt.status !== 'REQUEST_PENDING') {
      throw new BadRequestException(
        `Cannot restore the time for appointment ${id} with status ${appt.status}.`,
      );
    }
    const start = originalStart ? new Date(originalStart) : appt.previousStart;
    if (!start) {
      throw new BadRequestException(
        'No original start time recorded for this appointment.',
      );
    }
    await this.assertNoConflict(
      appt.staffId,
      start,
      appt.durationMinutes,
      appt.id,
    );
    const updated = await this.prisma.appointment.update({
      where: { id },
      data: { start, previousStart: null },
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Undid booking reschedule',
      target: `${appt.serviceName} · ${appt.id}`,
      detail: `Booking ${appt.id} restored to ${start.toISOString()} by ${actor.name}.`,
    });
    await this.notifications.retractSafe({
      dedupeKey: `booking:rescheduled:${appt.id}:${appt.start.toISOString()}`,
    });
    return updated;
  }

  // ---------------------------------------------------------- check-in/queue

  /** Waiting-room board, in queue-number order. */
  queue(): Promise<WaitingEntry[]> {
    return this.prisma.waitingEntry.findMany({
      orderBy: { queueNumber: 'asc' },
      include: {
        appointment: {
          include: {
            pet: { select: { id: true, name: true, petCode: true } },
            staff: { select: { id: true, name: true, role: true } },
          },
        },
      },
    });
  }

  /**
   * Check in: only CONFIRMED/BOOKED appointments, once each, next queue
   * number (frontend checkInAppointment). All roles (checkin capability).
   */
  async checkIn(
    actor: AuthenticatedUser,
    id: string,
  ): Promise<{ entry: WaitingEntry; appointment: Appointment }> {
    const appt = await this.mustFind(id);
    if (appt.status !== 'CONFIRMED' && appt.status !== 'BOOKED') {
      throw new BadRequestException(
        `Only confirmed or booked appointments can be checked in (${id} is ${appt.status}).`,
      );
    }
    const existing = await this.prisma.waitingEntry.findUnique({
      where: { appointmentId: id },
    });
    if (existing) {
      throw new ConflictException('That appointment is already checked in.');
    }
    const max = await this.prisma.waitingEntry.aggregate({
      _max: { queueNumber: true },
    });
    const entry = await this.prisma.waitingEntry.create({
      data: {
        appointmentId: id,
        queueNumber: (max._max.queueNumber ?? 0) + 1,
        stage: 'WAITING',
      },
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Checked in appointment',
      target: `${appt.serviceName} · ${appt.id}`,
      detail: `Appointment ${appt.id} checked in as queue #${entry.queueNumber} by ${actor.name}.`,
    });
    return { entry, appointment: appt };
  }

  /** Undo a check-in: the appointment leaves the waiting-room board. */
  async undoCheckIn(
    actor: AuthenticatedUser,
    id: string,
  ): Promise<Appointment> {
    const appt = await this.mustFind(id);
    const entry = await this.prisma.waitingEntry.findUnique({
      where: { appointmentId: id },
    });
    if (!entry) {
      throw new BadRequestException('That appointment is not checked in.');
    }
    await this.prisma.waitingEntry.delete({ where: { id: entry.id } });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Undid check-in',
      target: `${appt.serviceName} · ${appt.id}`,
      detail: `Check-in for appointment ${appt.id} undone by ${actor.name}.`,
    });
    return appt;
  }

  /**
   * Advance one stage: Waiting → In room → Done (no skipping/backwards).
   * Done auto-creates the visit invoice at the appointment's own price,
   * due 7 days after the visit date (frontend Phase C pricing rule),
   * links it to the pet's client, and increments that client's
   * visitCount — all in one transaction, with visitCountedAt marking
   * the increment so undo reverses it exactly once (Slice B counters;
   * stored counters are the seed-history baseline, maintained from
   * here, never recomputed from rows that predate maintenance).
   */
  async advanceQueue(
    actor: AuthenticatedUser,
    entryId: string,
    stage: QueueStage,
  ): Promise<{ entry: WaitingEntry; invoice?: Invoice }> {
    const entry = await this.mustFindEntry(entryId);
    const next = QUEUE_ORDER[QUEUE_ORDER.indexOf(entry.stage) + 1];
    if (stage !== next) {
      throw new BadRequestException(
        `Cannot move from ${QUEUE_LABEL[entry.stage]} to ${QUEUE_LABEL[stage]}.`,
      );
    }
    let invoice: Invoice | undefined;
    let updated: WaitingEntry;
    if (stage === 'DONE') {
      const appt = await this.prisma.appointment.findUnique({
        where: { id: entry.appointmentId },
        include: { pet: true },
      });
      if (!appt) throw new NotFoundException('Appointment not found.');
      const visitDate = MANILA_DAY.format(appt.start);
      const dueAt = new Date(`${visitDate}T00:00:00+08:00`);
      dueAt.setDate(dueAt.getDate() + 7);
      const ownerId = appt.pet.ownerId;
      const result = await this.prisma.$transaction(async (tx) => {
        const created = await tx.invoice.create({
          data: {
            ownerId,
            petName: appt.pet.name,
            ownerName: appt.pet.ownerName,
            ownerEmail: appt.pet.ownerEmail,
            visitDate,
            description: appt.serviceName,
            amount: appt.price,
            status: 'UNPAID',
            dueAt,
          },
        });
        const row = await tx.waitingEntry.update({
          where: { id: entryId },
          data: {
            stage,
            invoiceId: created.id,
            visitCountedAt: ownerId ? new Date() : null,
          },
        });
        if (ownerId) {
          await tx.client.update({
            where: { id: ownerId },
            data: { visitCount: { increment: 1 } },
          });
        }
        return { created, row };
      });
      invoice = result.created;
      updated = result.row;
    } else {
      updated = await this.prisma.waitingEntry.update({
        where: { id: entryId },
        data: { stage, invoiceId: entry.invoiceId },
      });
    }
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: stage === 'DONE' ? 'Completed visit' : 'Called visit in',
      target: `Queue #${entry.queueNumber} · ${entry.appointmentId}`,
      detail: `Queue entry ${entryId} moved to ${QUEUE_LABEL[stage]} by ${actor.name}.${invoice ? ` Invoice ${invoice.id} created.` : ''}`,
    });
    return invoice ? { entry: updated, invoice } : { entry: updated };
  }

  /**
   * Undo a queue advance, one step back. Done → In room removes exactly
   * the auto-created invoice, refused while it is paid, and reverses
   * the visitCount increment when this entry recorded one.
   */
  async undoQueueAdvance(
    actor: AuthenticatedUser,
    entryId: string,
  ): Promise<{ entry: WaitingEntry }> {
    const entry = await this.mustFindEntry(entryId);
    if (entry.stage === 'WAITING') {
      throw new BadRequestException('That visit is already waiting.');
    }
    let invoice: Invoice | null = null;
    if (entry.stage === 'DONE' && entry.invoiceId) {
      invoice = await this.prisma.invoice.findUnique({
        where: { id: entry.invoiceId },
      });
      if (invoice && invoice.status === 'PAID') {
        throw new ConflictException(
          'That visit invoice is already paid — undo the payment first, then undo the visit.',
        );
      }
    }
    const stage: QueueStage = entry.stage === 'DONE' ? 'IN_ROOM' : 'WAITING';
    const countedOwnerId =
      entry.stage === 'DONE' && entry.visitCountedAt
        ? (invoice?.ownerId ??
          (
            await this.prisma.appointment.findUnique({
              where: { id: entry.appointmentId },
              include: { pet: { select: { ownerId: true } } },
            })
          )?.pet.ownerId ??
          null)
        : null;
    const updated = await this.prisma.$transaction(async (tx) => {
      if (invoice) {
        await tx.invoice.delete({ where: { id: invoice.id } });
      }
      const row = await tx.waitingEntry.update({
        where: { id: entryId },
        data: {
          stage,
          invoiceId: entry.stage === 'DONE' ? null : entry.invoiceId,
          ...(entry.stage === 'DONE' ? { visitCountedAt: null } : {}),
        },
      });
      if (countedOwnerId) {
        await tx.client.updateMany({
          where: { id: countedOwnerId, visitCount: { gt: 0 } },
          data: { visitCount: { decrement: 1 } },
        });
      }
      return row;
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Undid queue advance',
      target: `Queue #${entry.queueNumber} · ${entry.appointmentId}`,
      detail: `Queue entry ${entryId} moved back to ${QUEUE_LABEL[stage]} by ${actor.name}.`,
    });
    return { entry: updated };
  }

  // ---------------------------------------------------------------- waitlist

  /** Waitlist, oldest first. */
  waitlist(): Promise<WaitlistEntry[]> {
    return this.prisma.waitlistEntry.findMany({
      orderBy: { addedAt: 'asc' },
    });
  }

  async joinWaitlist(
    actor: AuthenticatedUser,
    dto: JoinWaitlistDto,
  ): Promise<WaitlistEntry> {
    const petName = dto.petName.trim();
    const contact = dto.contact.trim();
    if (!petName) throw new BadRequestException("Enter the pet's name.");
    if (contact.replace(/\D/g, '').length < 7) {
      throw new BadRequestException(
        'Enter a contact number we can reach you at.',
      );
    }
    const entry = await this.prisma.waitlistEntry.create({
      data: { petName, contact, note: dto.note?.trim() || null },
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Added to waitlist',
      target: petName,
      detail: `${petName} added to the waitlist by ${actor.name}.`,
    });
    return entry;
  }

  /** Mark notified — in-app state only, no SMS/push sent yet. */
  async notifyWaitlist(
    actor: AuthenticatedUser,
    id: string,
  ): Promise<WaitlistEntry> {
    const entry = await this.mustFindWaitlist(id);
    if (entry.notified) {
      throw new BadRequestException('That entry was already notified.');
    }
    const updated = await this.prisma.waitlistEntry.update({
      where: { id },
      data: { notified: true },
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Notified waitlist entry',
      target: entry.petName,
      detail: `Waitlist entry for ${entry.petName} marked notified by ${actor.name} (in-app only).`,
    });
    return updated;
  }

  /** Undo of notifyWaitlist. */
  async unnotifyWaitlist(
    actor: AuthenticatedUser,
    id: string,
  ): Promise<WaitlistEntry> {
    const entry = await this.mustFindWaitlist(id);
    const updated = await this.prisma.waitlistEntry.update({
      where: { id },
      data: { notified: false },
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Undid waitlist notify',
      target: entry.petName,
      detail: `Waitlist entry for ${entry.petName} marked not notified by ${actor.name}.`,
    });
    return updated;
  }

  /** Remove (Undo of join; also the direct Remove — restore is exact). */
  async removeWaitlist(
    actor: AuthenticatedUser,
    id: string,
  ): Promise<{ ok: true }> {
    const entry = await this.mustFindWaitlist(id);
    await this.prisma.waitlistEntry.delete({ where: { id } });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Removed from waitlist',
      target: entry.petName,
      detail: `${entry.petName} removed from the waitlist by ${actor.name}.`,
    });
    return { ok: true };
  }

  /** Re-insert a removed entry exactly (same id/flag/addedAt). */
  async restoreWaitlist(
    actor: AuthenticatedUser,
    dto: RestoreWaitlistDto,
  ): Promise<WaitlistEntry> {
    const existing = await this.prisma.waitlistEntry.findUnique({
      where: { id: dto.id },
    });
    if (existing) {
      throw new ConflictException('That waitlist entry is already there.');
    }
    const entry = await this.prisma.waitlistEntry.create({
      data: {
        id: dto.id,
        petName: dto.petName,
        contact: dto.contact,
        note: dto.note ?? null,
        notified: dto.notified,
        addedAt: new Date(dto.addedAt),
      },
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Restored waitlist entry',
      target: entry.petName,
      detail: `Waitlist entry for ${entry.petName} restored by ${actor.name}.`,
    });
    return entry;
  }

  // --------------------------------------------------------------- recurring

  recurringRules(): Promise<RecurringRule[]> {
    return this.prisma.recurringRule.findMany({
      orderBy: { label: 'asc' },
      include: {
        pet: { select: { id: true, name: true, petCode: true } },
        staff: { select: { id: true, name: true, role: true } },
      },
    });
  }

  /**
   * Create a recurring rule (Slice B). Service name/kind derive from the
   * catalog; the assignee must match the service line (same rule as
   * booking create). Staff & Groomer create grooming schedules only —
   * the same service-line rule as pause/resume. An identical active rule
   * (pet + service + weekday + time + staff) is refused as a duplicate.
   */
  async createRecurring(
    actor: AuthenticatedUser,
    dto: CreateRecurringRuleDto,
  ): Promise<RecurringRule> {
    const pet = await this.prisma.pet.findUnique({ where: { id: dto.petId } });
    if (!pet) throw new NotFoundException('Pet not found.');
    const service = await this.prisma.service.findUnique({
      where: { id: dto.serviceId },
    });
    if (!service || !service.active) {
      throw new BadRequestException(
        `Unknown or inactive service: ${dto.serviceId}.`,
      );
    }
    const serviceKind = serviceKindForRole(service.role);
    if (actor.role === 'STAFF_GROOMER' && serviceKind !== 'GROOMING') {
      throw new ForbiddenException(
        'Staff & Groomer can only manage grooming schedules; clinical schedules are for the doctor or admin.',
      );
    }
    const staff = await this.assertAssignableStaff(dto.staffId, serviceKind);
    const duplicate = await this.prisma.recurringRule.findFirst({
      where: {
        petId: dto.petId,
        serviceId: service.id,
        staffId: dto.staffId,
        weekday: dto.weekday,
        time: dto.time,
        status: 'ACTIVE',
      },
    });
    if (duplicate) {
      throw new ConflictException(
        `An active rule already covers that slot ("${duplicate.label}").`,
      );
    }
    const label = dto.label?.trim() || `${service.name} · ${pet.name}`;
    const created = await this.prisma.recurringRule.create({
      data: {
        label,
        petId: dto.petId,
        serviceId: service.id,
        serviceName: service.name,
        serviceKind,
        staffId: dto.staffId,
        weekday: dto.weekday,
        time: dto.time,
        frequency: dto.frequency,
        status: 'ACTIVE',
      },
      include: {
        pet: { select: { id: true, name: true, petCode: true } },
        staff: { select: { id: true, name: true, role: true } },
      },
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Created recurring rule',
      target: label,
      detail: `Recurring rule "${label}" for ${pet.name} with ${staff.name} created by ${actor.name}.`,
    });
    return created;
  }

  /**
   * Delete a recurring rule — the Undo path of create, and the general
   * remove for a standing schedule that is no longer wanted. Same
   * service-line rule as pause/resume. Refused while appointments
   * reference the rule, so booking history keeps its origin.
   */
  async deleteRecurring(
    actor: AuthenticatedUser,
    id: string,
  ): Promise<{ ok: true }> {
    const rule = await this.prisma.recurringRule.findUnique({
      where: { id },
    });
    if (!rule) throw new NotFoundException('Recurring rule not found.');
    if (actor.role === 'STAFF_GROOMER' && rule.serviceKind !== 'GROOMING') {
      throw new ForbiddenException(
        'Staff & Groomer can only manage grooming schedules; clinical schedules are for the doctor or admin.',
      );
    }
    const linked = await this.prisma.appointment.count({
      where: { recurringRuleId: id },
    });
    if (linked > 0) {
      throw new ConflictException(
        'Appointments already reference that rule — pause it instead of deleting.',
      );
    }
    await this.prisma.recurringRule.delete({ where: { id } });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Deleted recurring rule',
      target: rule.label,
      detail: `Recurring rule "${rule.label}" deleted by ${actor.name}.`,
    });
    return { ok: true };
  }

  pauseRecurring(
    actor: AuthenticatedUser,
    id: string,
  ): Promise<RecurringRule> {
    return this.setRecurring(actor, id, 'PAUSED');
  }

  resumeRecurring(
    actor: AuthenticatedUser,
    id: string,
  ): Promise<RecurringRule> {
    return this.setRecurring(actor, id, 'ACTIVE');
  }

  private async setRecurring(
    actor: AuthenticatedUser,
    id: string,
    status: 'ACTIVE' | 'PAUSED',
  ): Promise<RecurringRule> {
    const rule = await this.prisma.recurringRule.findUnique({
      where: { id },
    });
    if (!rule) throw new NotFoundException('Recurring rule not found.');
    // Frontend requireRecurringDecision: service-line rule only.
    if (actor.role === 'STAFF_GROOMER' && rule.serviceKind !== 'GROOMING') {
      throw new ForbiddenException(
        'Staff & Groomer can only manage grooming schedules; clinical schedules are for the doctor or admin.',
      );
    }
    if (rule.status === status) {
      throw new BadRequestException(
        status === 'PAUSED'
          ? 'That rule is already paused.'
          : 'That rule is already active.',
      );
    }
    const updated = await this.prisma.recurringRule.update({
      where: { id },
      data: { status },
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action:
        status === 'PAUSED' ? 'Paused recurring rule' : 'Resumed recurring rule',
      target: rule.label,
      detail: `Recurring rule "${rule.label}" ${status === 'PAUSED' ? 'paused' : 'resumed'} by ${actor.name}.`,
    });
    return updated;
  }

  // ----------------------------------------------------------------- helpers

  /** Needs-decision row for a pending request, addressed to the
   *  service line's role (grooming -> Staff & Groomer, closing the
   *  legacy doctor-only booking blind spot) and gated by the clinic
   *  booking-requests toggle. Triage escalation emits the same
   *  dedupeKey for its booking, so the two paths never double-notify. */
  private async notifyNeedsDecision(
    actorId: string,
    appt: Appointment,
    petName?: string,
  ): Promise<void> {
    await this.notifications.emitSafe({
      kind: 'BOOKING',
      title: 'Booking request needs a decision',
      body:
        `${petName ? `${petName} — ` : ''}${appt.serviceName}, ` +
        `${formatWhen(appt.start)}.` +
        (appt.triageSummary ? ` ${appt.triageSummary}` : ''),
      href: '/bookings',
      actorId,
      recipientRole: lineRole(appt.serviceKind),
      sourceRef: `appointment:${appt.id}`,
      event: 'booking-request',
      dedupeKey: `booking:needs-decision:${appt.id}`,
      gate: 'bookingRequests',
    });
  }

  /** Assignee must be active clinical staff matching the service line
   *  (grooming -> groomer; clinical -> vet or vet assistant). Shared by
   *  booking create and recurring-rule create. */
  private async assertAssignableStaff(
    staffId: string,
    serviceKind: string,
  ) {
    const staff = await this.prisma.user.findUnique({
      where: { id: staffId },
    });
    if (!staff) throw new NotFoundException('Staff member not found.');
    if (staff.status !== 'ACTIVE') {
      throw new BadRequestException(
        `${staff.name} is not an active staff member.`,
      );
    }
    if (serviceKind === 'GROOMING' && staff.clinicalRole !== 'GROOMER') {
      throw new BadRequestException(
        'Grooming bookings must be assigned to a groomer.',
      );
    }
    if (
      serviceKind === 'CLINICAL' &&
      staff.clinicalRole !== 'VET' &&
      staff.clinicalRole !== 'VET_ASSISTANT'
    ) {
      throw new BadRequestException(
        'Clinical bookings must be assigned to a vet or vet assistant.',
      );
    }
    return staff;
  }

  /**
   * Booking-decision rights (frontend requireBookingDecision, tightened):
   * - Admin / Doctor decide any booking.
   * - Staff & Groomer cannot decide clinical bookings at all, and may decide
   *   only grooming bookings assigned to themselves.
   */
  private assertCanDecide(actor: AuthenticatedUser, appt: Appointment): void {
    if (actor.role !== 'STAFF_GROOMER') return;
    if (appt.serviceKind !== 'GROOMING') {
      throw new ForbiddenException(
        'Staff & Groomer can only decide grooming bookings; clinical bookings are for the doctor or admin.',
      );
    }
    if (appt.staffId !== actor.id) {
      throw new ForbiddenException(
        'Groomers can only decide grooming bookings assigned to themselves.',
      );
    }
  }

  /** Reject when the staff member already holds an overlapping
   * non-cancelled appointment. Half-open intervals: back-to-back is fine. */
  private async assertNoConflict(
    staffId: string,
    start: Date,
    durationMinutes: number,
    excludeId?: string,
  ): Promise<void> {
    const end = new Date(start.getTime() + durationMinutes * 60_000);
    const candidates = await this.prisma.appointment.findMany({
      where: {
        staffId,
        status: { not: 'CANCELLED' },
        start: { lt: end },
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
      select: {
        id: true,
        start: true,
        durationMinutes: true,
        serviceName: true,
      },
    });
    const clash = candidates.find(
      (c) => c.start.getTime() + c.durationMinutes * 60_000 > start.getTime(),
    );
    if (clash) {
      throw new ConflictException(
        `That time overlaps an existing ${clash.serviceName} appointment (${clash.id}) for the assigned staff member.`,
      );
    }
  }

  private async decide(
    actor: AuthenticatedUser,
    id: string,
    decision: 'confirm' | 'decline',
    reason?: string,
  ): Promise<Appointment> {
    const appt = await this.mustFind(id);
    this.assertCanDecide(actor, appt);
    if (appt.status !== 'REQUEST_PENDING') {
      throw new BadRequestException(
        `Cannot ${decision} appointment ${id} with status ${appt.status}.`,
      );
    }
    const updated = await this.prisma.appointment.update({
      where: { id },
      data:
        decision === 'confirm'
          ? { status: 'CONFIRMED' }
          : { status: 'CANCELLED', cancelNote: reason ?? null },
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: decision === 'confirm' ? 'Confirmed booking' : 'Declined booking',
      target: `${appt.serviceName} · ${appt.id}`,
      detail:
        decision === 'confirm'
          ? `Booking request ${appt.id} confirmed by ${actor.name}.`
          : `Booking request ${appt.id} declined by ${actor.name}.${reason ? ` Reason: ${reason}` : ''}`,
    });
    await this.notifications.retractSafe({
      dedupeKey: `booking:needs-decision:${appt.id}`,
    });
    await this.notifications.emitSafe({
      kind: 'BOOKING',
      title: decision === 'confirm' ? 'Booking confirmed' : 'Booking declined',
      body:
        `${appt.serviceName}, ${formatWhen(appt.start)} — ` +
        `${decision === 'confirm' ? 'confirmed' : 'declined'} by ${actor.name}.` +
        (decision === 'decline' && reason ? ` Reason: ${reason}` : ''),
      href: '/bookings',
      actorId: actor.id,
      recipientRole: lineRole(appt.serviceKind),
      sourceRef: `appointment:${appt.id}`,
      event: decision === 'confirm' ? 'booking-confirmed' : 'booking-declined',
      dedupeKey: `booking:${decision === 'confirm' ? 'confirmed' : 'declined'}:${appt.id}`,
    });
    return updated;
  }

  private async mustFind(id: string): Promise<Appointment> {
    const appt = await this.prisma.appointment.findUnique({ where: { id } });
    if (!appt) throw new NotFoundException('Appointment not found.');
    return appt;
  }

  private async mustFindEntry(id: string): Promise<WaitingEntry> {
    const entry = await this.prisma.waitingEntry.findUnique({
      where: { id },
    });
    if (!entry) throw new NotFoundException('Waiting entry not found.');
    return entry;
  }

  private async mustFindWaitlist(id: string): Promise<WaitlistEntry> {
    const entry = await this.prisma.waitlistEntry.findUnique({
      where: { id },
    });
    if (!entry) throw new NotFoundException('Waitlist entry not found.');
    return entry;
  }
}
