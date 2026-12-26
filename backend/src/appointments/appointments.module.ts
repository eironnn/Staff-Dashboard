import { Module } from '@nestjs/common';
import { AppointmentsController } from './appointments.controller';
import { AppointmentsService } from './appointments.service';

@Module({
  controllers: [AppointmentsController],
  exports: [AppointmentsService],
  providers: [AppointmentsService],
})
export class AppointmentsModule {}
