import { Controller, Get, Param } from '@nestjs/common';
import type { Pet } from '@prisma/client';
import { PetsService } from './pets.service';

/** Authenticated read access for all three roles (patients capability). */
@Controller('pets')
export class PetsController {
  constructor(private readonly pets: PetsService) {}

  @Get()
  list(): Promise<Pet[]> {
    return this.pets.list();
  }

  @Get(':id')
  get(@Param('id') id: string): Promise<Pet> {
    return this.pets.get(id);
  }
}
