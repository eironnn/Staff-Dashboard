import { Module } from '@nestjs/common';
import { ClientsController } from './clients.controller';
import { ClientsService } from './clients.service';

@Module({
  controllers: [ClientsController],
  exports: [ClientsService],
  providers: [ClientsService],
})
export class ClientsModule {}
