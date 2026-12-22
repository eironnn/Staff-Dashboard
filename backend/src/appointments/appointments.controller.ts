import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import type { Appointment } from '@prisma/client';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AppointmentsService } from './appointments.service';

class DeclineDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

@Controller('appointments')
export class AppointmentsController {
  constructor(private readonly appointments: AppointmentsService) {}

  @Get()
  list(): Promise<Appointment[]> {
    return this.appointments.list();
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
}
