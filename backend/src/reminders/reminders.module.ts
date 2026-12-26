import { Module } from '@nestjs/common';
import { RemindersController } from './reminders.controller';
import { RemindersService } from './reminders.service';

@Module({
  controllers: [RemindersController],
  exports: [RemindersService],
  providers: [RemindersService],
})
export class RemindersModule {}
