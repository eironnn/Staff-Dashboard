import { Module } from '@nestjs/common';
import { TriageController } from './triage.controller';
import { TriageService } from './triage.service';

@Module({
  controllers: [TriageController],
  exports: [TriageService],
  providers: [TriageService],
})
export class TriageModule {}
