import { Module } from '@nestjs/common';
import { InboxController } from './inbox.controller';
import { InboxService } from './inbox.service';

@Module({
  controllers: [InboxController],
  exports: [InboxService],
  providers: [InboxService],
})
export class InboxModule {}
