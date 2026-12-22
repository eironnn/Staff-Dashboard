import { Injectable, NotFoundException } from '@nestjs/common';
import type { Pet } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class PetsService {
  constructor(private readonly prisma: PrismaService) {}

  list(): Promise<Pet[]> {
    return this.prisma.pet.findMany({ orderBy: { name: 'asc' } });
  }

  async get(id: string): Promise<Pet> {
    const pet = await this.prisma.pet.findUnique({ where: { id } });
    if (!pet) throw new NotFoundException('Pet not found.');
    return pet;
  }
}
