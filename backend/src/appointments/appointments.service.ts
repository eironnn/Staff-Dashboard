import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Appointment } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class AppointmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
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

  private async decide(
    actor: AuthenticatedUser,
    id: string,
    decision: 'confirm' | 'decline',
    reason?: string,
  ): Promise<Appointment> {
    const appt = await this.prisma.appointment.findUnique({ where: { id } });
    if (!appt) throw new NotFoundException('Appointment not found.');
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
    return updated;
  }
}
