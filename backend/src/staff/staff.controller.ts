import { Controller, Get, Param, Post } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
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

  @Roles('ADMIN')
  @Post(':id/reactivate')
  reactivate(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<StaffMemberView> {
    return this.staff.reactivate(actor, id);
  }
}
