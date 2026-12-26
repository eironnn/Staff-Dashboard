import { Module } from '@nestjs/common';
import { PetsController } from './pets.controller';
import { PetsService } from './pets.service';

@Module({
  controllers: [PetsController],
  exports: [PetsService],
  providers: [PetsService],
})
export class PetsModule {}
