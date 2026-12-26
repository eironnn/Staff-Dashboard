import { Body, Controller, Delete, Get, Param, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Reminder } from '@prisma/client';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { RequireCapability } from '../auth/decorators/capability.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { CreateReminderDto, RestoreReminderDto } from './dto';
import {
  RemindersService,
  type GenerateRemindersResult,
} from './reminders.service';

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

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post()
  create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateReminderDto,
  ): Promise<Reminder> {
    return this.reminders.create(actor, dto);
  }

  /** Generate pending reminders from vaccination/appointment due
   *  dates, deduped. Literal route before :id. In-app only. */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('generate')
  generate(
    @CurrentUser() actor: AuthenticatedUser,
  ): Promise<GenerateRemindersResult> {
    return this.reminders.generate(actor);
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
