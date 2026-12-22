import { Body, Controller, Delete, Get, Param, Post } from '@nestjs/common';
import type {
  Appointment,
  Invoice,
  RecurringRule,
  WaitlistEntry,
  WaitingEntry,
} from '@prisma/client';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AppointmentsService } from './appointments.service';
import {
  AdvanceQueueDto,
  CreateAppointmentDto,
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

  @Get()
  list(): Promise<Appointment[]> {
    return this.appointments.list();
  }

  @Post()
  create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateAppointmentDto,
  ): Promise<Appointment> {
    return this.appointments.create(actor, dto);
  }

  // ---------------------------------------------------------- check-in/queue

  @Get('queue')
  queue(): Promise<WaitingEntry[]> {
    return this.appointments.queue();
  }

  @Post('queue/:entryId/advance')
  advanceQueue(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('entryId') entryId: string,
    @Body() dto: AdvanceQueueDto,
  ): Promise<{ entry: WaitingEntry; invoice?: Invoice }> {
    return this.appointments.advanceQueue(actor, entryId, dto.stage);
  }

  @Post('queue/:entryId/undo-advance')
  undoQueueAdvance(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('entryId') entryId: string,
  ): Promise<{ entry: WaitingEntry }> {
    return this.appointments.undoQueueAdvance(actor, entryId);
  }

  // ---------------------------------------------------------------- waitlist

  @Get('waitlist')
  waitlist(): Promise<WaitlistEntry[]> {
    return this.appointments.waitlist();
  }

  @Post('waitlist')
  joinWaitlist(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: JoinWaitlistDto,
  ): Promise<WaitlistEntry> {
    return this.appointments.joinWaitlist(actor, dto);
  }

  @Post('waitlist/restore')
  restoreWaitlist(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: RestoreWaitlistDto,
  ): Promise<WaitlistEntry> {
    return this.appointments.restoreWaitlist(actor, dto);
  }

  @Post('waitlist/:id/notify')
  notifyWaitlist(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<WaitlistEntry> {
    return this.appointments.notifyWaitlist(actor, id);
  }

  @Post('waitlist/:id/unnotify')
  unnotifyWaitlist(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<WaitlistEntry> {
    return this.appointments.unnotifyWaitlist(actor, id);
  }

  @Delete('waitlist/:id')
  removeWaitlist(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<{ ok: true }> {
    return this.appointments.removeWaitlist(actor, id);
  }

  // --------------------------------------------------------------- recurring

  @Get('recurring-rules')
  recurringRules(): Promise<RecurringRule[]> {
    return this.appointments.recurringRules();
  }

  @Post('recurring-rules/:id/pause')
  pauseRecurring(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<RecurringRule> {
    return this.appointments.pauseRecurring(actor, id);
  }

  @Post('recurring-rules/:id/resume')
  resumeRecurring(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<RecurringRule> {
    return this.appointments.resumeRecurring(actor, id);
  }

  // ------------------------------------------------------------ single booking

  @Get(':id')
  get(@Param('id') id: string): Promise<Appointment> {
    return this.appointments.get(id);
  }

  @Post(':id/confirm')
  confirm(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<Appointment> {
    return this.appointments.confirm(actor, id);
  }

  @Post(':id/decline')
  decline(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: DeclineDto,
  ): Promise<Appointment> {
    return this.appointments.decline(actor, id, dto?.reason);
  }

  @Post(':id/undo-decision')
  undoDecision(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<Appointment> {
    return this.appointments.undoDecision(actor, id);
  }

  @Post(':id/reschedule')
  reschedule(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: RescheduleDto,
  ): Promise<Appointment> {
    return this.appointments.reschedule(actor, id, dto.newStart);
  }

  @Post(':id/undo-reschedule')
  undoReschedule(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UndoRescheduleDto,
  ): Promise<Appointment> {
    return this.appointments.undoReschedule(actor, id, dto?.originalStart);
  }

  @Post(':id/check-in')
  checkIn(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<{ entry: WaitingEntry; appointment: Appointment }> {
    return this.appointments.checkIn(actor, id);
  }

  @Post(':id/undo-check-in')
  undoCheckIn(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<Appointment> {
    return this.appointments.undoCheckIn(actor, id);
  }
}
