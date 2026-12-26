import { Global, Module } from '@nestjs/common';
import { AnnouncementsService } from './announcements.service';
import {
  AnnouncementsController, NotificationsController, TemplatesController,
} from './comms.controller';
import { NotificationsService } from './notifications.service';
import { TemplatesService } from './templates.service';

/**
 * Global (like AuditModule) so every mutating module can inject
 * NotificationsService to generate notifications without import cycles:
 * comms itself imports no feature module, and feature modules must not
 * import comms. NotificationsService is exported for mutating modules; announcements/templates for the bootstrap aggregate.
 */
@Global()
@Module({
  controllers: [
    AnnouncementsController, NotificationsController, TemplatesController,
  ],
  providers: [AnnouncementsService, NotificationsService, TemplatesService],
  exports: [NotificationsService, AnnouncementsService, TemplatesService],
})
export class CommsModule {}
