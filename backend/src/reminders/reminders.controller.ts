import { Body, Controller, Delete, Get, Param, Post } from '@nestjs/common';
import type { Reminder } from '@prisma/client';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { RequireCapability } from '../auth/decorators/capability.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { CreateReminderDto, RestoreReminderDto } from './dto';
import { RemindersService } from './reminders.service';

/**
 * Reminders capability is all-role (lib/access.ts). Literal `restore`
 * is declared before `:id` routes.
 */
@RequireCapability('reminders')
@Controller('reminders')
export class RemindersController {
  constructor(private readonly reminders: RemindersService) {}

  @Get()
  list(): Promise<Reminder[]> {
    return this.reminders.list();
  }

  @Post()
  create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateReminderDto,
  ): Promise<Reminder> {
    return this.reminders.create(actor, dto);
  }

  @Post('restore')
  restore(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: RestoreReminderDto,
  ): Promise<Reminder> {
    return this.reminders.restore(actor, dto);
  }

  @Post(':id/send')
  send(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<Reminder> {
    return this.reminders.send(actor, id);
  }

  @Post(':id/reopen')
  reopen(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<Reminder> {
    return this.reminders.reopen(actor, id);
  }

  @Delete(':id')
  remove(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<{ ok: true; reminder: Reminder }> {
    return this.reminders.remove(actor, id);
  }
}
