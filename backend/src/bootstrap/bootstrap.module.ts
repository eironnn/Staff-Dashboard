import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module';
import { AppointmentsModule } from '../appointments/appointments.module';
import { ClientsModule } from '../clients/clients.module';
import { CommerceModule } from '../commerce/commerce.module';
import { CommsModule } from '../comms/comms.module';
import { InboxModule } from '../inbox/inbox.module';
import { PetsModule } from '../pets/pets.module';
import { RemindersModule } from '../reminders/reminders.module';
import { ServicesModule } from '../services/services.module';
import { StaffModule } from '../staff/staff.module';
import { TriageModule } from '../triage/triage.module';
import { BootstrapController } from './bootstrap.controller';
import { BootstrapService } from './bootstrap.service';

@Module({
  imports: [
    StaffModule,
    PetsModule,
    AppointmentsModule,
    ClientsModule,
    RemindersModule,
    TriageModule,
    InboxModule,
    CommerceModule,
    CommsModule,
    AdminModule,
    ServicesModule,
  ],
  controllers: [BootstrapController],
  providers: [BootstrapService],
})
export class BootstrapModule {}
