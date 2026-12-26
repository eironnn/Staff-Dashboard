import { Module } from '@nestjs/common';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { SettingsService } from './settings.service';

@Module({
  controllers: [AdminController],
  exports: [AdminService, SettingsService],
  providers: [AdminService, SettingsService],
})
export class AdminModule {}
