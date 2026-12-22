import { Module } from '@nestjs/common';
import { AnnouncementsService } from './announcements.service';
import {
  AnnouncementsController, NotificationsController, TemplatesController,
} from './comms.controller';
import { NotificationsService } from './notifications.service';
import { TemplatesService } from './templates.service';

@Module({
  controllers: [
    AnnouncementsController, NotificationsController, TemplatesController,
  ],
  providers: [AnnouncementsService, NotificationsService, TemplatesService],
})
export class CommsModule {}
