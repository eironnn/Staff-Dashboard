import { Body, Controller, Get, Param, Post, Put } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { UpdateWeeklyHoursDto, type DayHoursDto } from './dto';
import { StaffService, type StaffMemberView } from './staff.service';

@Controller('staff')
export class StaffController {
  constructor(private readonly staff: StaffService) {}

  @Roles('ADMIN', 'DOCTOR')
  @Get()
  list(): Promise<StaffMemberView[]> {
    return this.staff.list();
  }

  @Roles('ADMIN')
  @Post(':id/deactivate')
  deactivate(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<StaffMemberView> {
    return this.staff.deactivate(actor, id);
  }

  @Get(':id/availability')
  getAvailability(
    @Param('id') id: string,
  ): Promise<{ staffId: string; days: DayHoursDto[] }> {
    return this.staff.getWeeklyHours(id);
  }

  /** Self-only for Doctor/Staff; Admin edits anyone's (service-enforced). */
  @Put(':id/availability')
  updateAvailability(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateWeeklyHoursDto,
  ): Promise<{ staffId: string; days: DayHoursDto[] }> {
    return this.staff.updateWeeklyHours(actor, id, dto.days);
  }

  /** Undo of an availability update: same write, caller snapshot. */
  @Post(':id/availability/restore')
  restoreAvailability(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateWeeklyHoursDto,
  ): Promise<{ staffId: string; days: DayHoursDto[] }> {
    return this.staff.updateWeeklyHours(actor, id, dto.days);
  }

  @Roles('ADMIN')
  @Post(':id/reactivate')
  reactivate(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<StaffMemberView> {
    return this.staff.reactivate(actor, id);
  }
}
