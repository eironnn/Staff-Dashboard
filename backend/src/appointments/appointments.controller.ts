import { Body, Controller, Delete, Get, Param, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type {
  Appointment,
  Invoice,
  RecurringRule,
  WaitlistEntry,
  WaitingEntry,
} from '@prisma/client';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { RequireCapability } from '../auth/decorators/capability.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AppointmentsService } from './appointments.service';
import {
  AdvanceQueueDto,
  CreateAppointmentDto,
  CreateRecurringRuleDto,
  DeclineDto,
  JoinWaitlistDto,
  RescheduleDto,
  RestoreWaitlistDto,
  UndoRescheduleDto,
} from './dto';

/**
 * All routes authenticated (global JWT guard). Capability rules mirror the
 * frontend matrix: bookings/checkin are all-role capabilities with the
 * clinical-vs-grooming restriction enforced in the service layer.
 * Literal routes (queue/waitlist/recurring-rules) are declared before :id.
 */
@Controller('appointments')
export class AppointmentsController {
  constructor(private readonly appointments: AppointmentsService) {}

  @RequireCapability('schedule')
  @Get()
  list(): Promise<Appointment[]> {
    return this.appointments.list();
  }

  /** Staff create (Slice B form) — creation throttled like Slice A. */
  @RequireCapability('bookings')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post()
  create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateAppointmentDto,
  ): Promise<Appointment> {
    return this.appointments.create(actor, dto);
  }

  // ---------------------------------------------------------- check-in/queue

  @RequireCapability('checkin')
  @Get('queue')
  queue(): Promise<WaitingEntry[]> {
    return this.appointments.queue();
  }

  @RequireCapability('checkin')
  @Post('queue/:entryId/advance')
  advanceQueue(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('entryId') entryId: string,
    @Body() dto: AdvanceQueueDto,
  ): Promise<{ entry: WaitingEntry; invoice?: Invoice }> {
    return this.appointments.advanceQueue(actor, entryId, dto.stage);
  }

  @RequireCapability('checkin')
  @Post('queue/:entryId/undo-advance')
  undoQueueAdvance(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('entryId') entryId: string,
  ): Promise<{ entry: WaitingEntry }> {
    return this.appointments.undoQueueAdvance(actor, entryId);
  }

  // ---------------------------------------------------------------- waitlist

  @RequireCapability('bookings')
  @Get('waitlist')
  waitlist(): Promise<WaitlistEntry[]> {
    return this.appointments.waitlist();
  }

  @RequireCapability('bookings')
  @Post('waitlist')
  joinWaitlist(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: JoinWaitlistDto,
  ): Promise<WaitlistEntry> {
    return this.appointments.joinWaitlist(actor, dto);
  }

  @RequireCapability('bookings')
  @Post('waitlist/restore')
  restoreWaitlist(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: RestoreWaitlistDto,
  ): Promise<WaitlistEntry> {
    return this.appointments.restoreWaitlist(actor, dto);
  }

  @RequireCapability('bookings')
  @Post('waitlist/:id/notify')
  notifyWaitlist(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<WaitlistEntry> {
    return this.appointments.notifyWaitlist(actor, id);
  }

  @RequireCapability('bookings')
  @Post('waitlist/:id/unnotify')
  unnotifyWaitlist(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<WaitlistEntry> {
    return this.appointments.unnotifyWaitlist(actor, id);
  }

  @RequireCapability('bookings')
  @Delete('waitlist/:id')
  removeWaitlist(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<{ ok: true }> {
    return this.appointments.removeWaitlist(actor, id);
  }

  // --------------------------------------------------------------- recurring

  @RequireCapability('schedule')
  @Get('recurring-rules')
  recurringRules(): Promise<RecurringRule[]> {
    return this.appointments.recurringRules();
  }

  @RequireCapability('schedule')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('recurring-rules')
  createRecurring(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateRecurringRuleDto,
  ): Promise<RecurringRule> {
    return this.appointments.createRecurring(actor, dto);
  }

  @RequireCapability('schedule')
  @Delete('recurring-rules/:id')
  deleteRecurring(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<{ ok: true }> {
    return this.appointments.deleteRecurring(actor, id);
  }

  @RequireCapability('schedule')
  @Post('recurring-rules/:id/pause')
  pauseRecurring(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<RecurringRule> {
    return this.appointments.pauseRecurring(actor, id);
  }

  @RequireCapability('schedule')
  @Post('recurring-rules/:id/resume')
  resumeRecurring(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<RecurringRule> {
    return this.appointments.resumeRecurring(actor, id);
  }

  // ------------------------------------------------------------ single booking

  @RequireCapability('schedule')
  @Get(':id')
  get(@Param('id') id: string): Promise<Appointment> {
    return this.appointments.get(id);
  }

  /** Undo of staff create: delete a still-pending request. */
  @RequireCapability('bookings')
  @Delete(':id')
  deletePending(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<{ ok: true }> {
    return this.appointments.deletePending(actor, id);
  }

  @RequireCapability('checkin')
  @Post(':id/no-show')
  markNoShow(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<Appointment> {
    return this.appointments.markNoShow(actor, id);
  }

  @RequireCapability('checkin')
  @Post(':id/undo-no-show')
  undoNoShow(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<Appointment> {
    return this.appointments.undoNoShow(actor, id);
  }

  @RequireCapability('bookings')
  @Post(':id/confirm')
  confirm(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<Appointment> {
    return this.appointments.confirm(actor, id);
  }

  @RequireCapability('bookings')
  @Post(':id/decline')
  decline(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: DeclineDto,
  ): Promise<Appointment> {
    return this.appointments.decline(actor, id, dto?.reason);
  }

  @RequireCapability('bookings')
  @Post(':id/undo-decision')
  undoDecision(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<Appointment> {
    return this.appointments.undoDecision(actor, id);
  }

  @RequireCapability('bookings')
  @Post(':id/reschedule')
  reschedule(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: RescheduleDto,
  ): Promise<Appointment> {
    return this.appointments.reschedule(actor, id, dto.newStart);
  }

  @RequireCapability('bookings')
  @Post(':id/undo-reschedule')
  undoReschedule(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UndoRescheduleDto,
  ): Promise<Appointment> {
    return this.appointments.undoReschedule(actor, id, dto?.originalStart);
  }

  @RequireCapability('checkin')
  @Post(':id/check-in')
  checkIn(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<{ entry: WaitingEntry; appointment: Appointment }> {
    return this.appointments.checkIn(actor, id);
  }

  @RequireCapability('checkin')
  @Post(':id/undo-check-in')
  undoCheckIn(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<Appointment> {
    return this.appointments.undoCheckIn(actor, id);
  }
}
