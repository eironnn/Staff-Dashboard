import {
  Body, Controller, Delete, Get, Param, Patch, Post, Query,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { RequireCapability } from '../auth/decorators/capability.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AnnouncementsService } from './announcements.service';
import {
  CreateAnnouncementDto, CreateTemplateDto, RestoreAnnouncementDto,
  RestoreNotificationPrefsDto, RestoreTemplateDto, RestoreUnreadDto,
  ScheduleAnnouncementDto, UpdateNotificationPrefDto, UpdateTemplateDto,
} from './dto';
import { NotificationsService } from './notifications.service';
import { TemplatesService } from './templates.service';

/** All roles keep the full composer (announcements capability). */
@RequireCapability('announcements')
@Controller('announcements')
export class AnnouncementsController {
  constructor(private readonly announcements: AnnouncementsService) {}

  @Get()
  list() { return this.announcements.list(); }

  /** Live audience size for the composer (awaiting-pickup resolves
   *  from ready-for-pickup orders). Literal route before :id. */
  @Get('audience-count')
  audienceCount(@Query('audience') audience?: string) {
    return this.announcements.audienceCount(audience ?? 'all');
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post()
  saveDraft(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateAnnouncementDto,
  ) { return this.announcements.saveDraft(actor, dto); }

  @Post('restore')
  restore(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: RestoreAnnouncementDto,
  ) { return this.announcements.restore(actor, dto); }

  @Get(':id')
  get(@Param('id') id: string) { return this.announcements.get(id); }

  @Post(':id/schedule')
  schedule(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: ScheduleAnnouncementDto,
  ) { return this.announcements.schedule(actor, id, dto.at); }

  @Post(':id/unschedule')
  unschedule(
    @CurrentUser() actor: AuthenticatedUser, @Param('id') id: string,
  ) { return this.announcements.unschedule(actor, id); }

  @Post(':id/send')
  send(
    @CurrentUser() actor: AuthenticatedUser, @Param('id') id: string,
  ) { return this.announcements.send(actor, id); }

  @Post(':id/undo-send')
  undoSend(
    @CurrentUser() actor: AuthenticatedUser, @Param('id') id: string,
  ) { return this.announcements.undoSend(actor, id); }

  @Delete(':id')
  delete(
    @CurrentUser() actor: AuthenticatedUser, @Param('id') id: string,
  ) { return this.announcements.delete(actor, id); }
}

@RequireCapability('notifications')
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  list(@CurrentUser() actor: AuthenticatedUser) {
    return this.notifications.list(actor);
  }

  @Get('unread-count')
  unreadCount(@CurrentUser() actor: AuthenticatedUser) {
    return this.notifications.unreadCount(actor);
  }

  @Get('prefs')
  getPrefs(@CurrentUser() actor: AuthenticatedUser) {
    return this.notifications.getPrefs(actor);
  }

  @RequireCapability('settingsSelf')
  @Patch('prefs')
  updatePref(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: UpdateNotificationPrefDto,
  ) { return this.notifications.updatePref(actor, dto.kind, dto.value); }

  @RequireCapability('settingsSelf')
  @Post('prefs/reset')
  resetPrefs(@CurrentUser() actor: AuthenticatedUser) {
    return this.notifications.resetPrefs(actor);
  }

  @RequireCapability('settingsSelf')
  @Post('prefs/restore')
  restorePrefs(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: RestoreNotificationPrefsDto,
  ) {
    return this.notifications.restorePrefs(
      actor, dto as unknown as Record<string, unknown>,
    );
  }

  @Post('mark-all-read')
  markAllRead(@CurrentUser() actor: AuthenticatedUser) {
    return this.notifications.markAllRead(actor);
  }

  @Post('restore-unread')
  restoreUnread(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: RestoreUnreadDto,
  ) { return this.notifications.restoreUnread(actor, dto.ids); }

  @Post(':id/read')
  markRead(
    @CurrentUser() actor: AuthenticatedUser, @Param('id') id: string,
  ) { return this.notifications.markRead(actor, id); }

  @Post(':id/unread')
  unmarkRead(
    @CurrentUser() actor: AuthenticatedUser, @Param('id') id: string,
  ) { return this.notifications.unmarkRead(actor, id); }
}

/** Templates sit under the reminders capability (all roles). */
@RequireCapability('reminders')
@Controller('message-templates')
export class TemplatesController {
  constructor(private readonly templates: TemplatesService) {}

  @Get()
  list() { return this.templates.list(); }

  @Post()
  create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateTemplateDto,
  ) { return this.templates.create(actor, dto); }

  @Post('restore')
  restore(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: RestoreTemplateDto,
  ) { return this.templates.restore(actor, dto); }

  @Patch(':id')
  update(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateTemplateDto,
  ) { return this.templates.update(actor, id, dto); }

  @Delete(':id')
  delete(
    @CurrentUser() actor: AuthenticatedUser, @Param('id') id: string,
  ) { return this.templates.delete(actor, id); }
}
