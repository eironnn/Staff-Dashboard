import { randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Client, Pet } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { PrismaService } from '../prisma/prisma.service';
import type { RegisterClientDto } from './dto';

export interface ClientWithPets extends Client {
  pets: Pet[];
}

const digits = (s: string): string => s.replace(/\D/g, '');

/**
 * Clients (pet owners) — parity with the frontend registerClient /
 * undoRegisterClient actions. The clients capability is all-role
 * (lib/access.ts). Duplicate phone numbers (digits compared, formatting
 * ignored) are rejected exactly like the frontend.
 */
@Injectable()
export class ClientsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** All clients, alphabetical by name (frontend getOwners), with pets. */
  list(): Promise<ClientWithPets[]> {
    return this.prisma.client.findMany({
      orderBy: { name: 'asc' },
      include: { pets: { orderBy: { name: 'asc' } } },
    }) as Promise<ClientWithPets[]>;
  }

  async get(id: string): Promise<ClientWithPets> {
    const client = await this.prisma.client.findUnique({
      where: { id },
      include: { pets: { orderBy: { name: 'asc' } } },
    });
    if (!client) throw new NotFoundException('Client not found.');
    return client as ClientWithPets;
  }

  /**
   * Register a client and, when a first pet is named, a minimal patient
   * record (frontend defaults: breed Mixed, sex —, birthDate 2025-01-01,
   * weight 0). Validation messages mirror the frontend action.
   */
  async register(
    actor: AuthenticatedUser,
    dto: RegisterClientDto,
  ): Promise<ClientWithPets> {
    const name = dto.name.trim();
    const phone = dto.phone.trim();
    const email = (dto.email ?? '').trim();
    const address = (dto.address ?? '').trim();
    const firstPetName = (dto.firstPetName ?? '').trim();
    if (name.length < 2) {
      throw new BadRequestException("Enter the client's full name.");
    }
    if (digits(phone).length < 7) {
      throw new BadRequestException('Enter a valid phone number.');
    }
    if (email && !/^\S+@\S+\.\S+$/.test(email)) {
      throw new BadRequestException('Enter a valid email address.');
    }
    if (firstPetName && dto.firstPetSpecies !== 'dog' && dto.firstPetSpecies !== 'cat') {
      throw new BadRequestException('Pick dog or cat.');
    }
    const duplicate = await this.prisma.client.findUnique({
      where: { phoneDigits: digits(phone) },
    });
    if (duplicate) {
      throw new ConflictException(
        'A client with this phone number is already registered.',
      );
    }

    const created = await this.prisma.$transaction(async (tx) => {
      const client = await tx.client.create({
        data: {
          name,
          phone,
          phoneDigits: digits(phone),
          email: email || null,
          address: address || null,
        },
      });
      const pets: Pet[] = [];
      if (firstPetName) {
        pets.push(
          await tx.pet.create({
            data: {
              name: firstPetName,
              species: dto.firstPetSpecies === 'cat' ? 'CAT' : 'DOG',
              breed: 'Mixed',
              sex: '—',
              birthDate: new Date('2025-01-01'),
              weightKg: 0,
              petCode: `CP-${randomBytes(3).toString('hex').toUpperCase()}`,
              ownerId: client.id,
              ownerName: name,
              ownerPhone: phone,
              ownerEmail: email || null,
              ownerAddress: address || null,
            },
          }),
        );
      }
      return { ...client, pets };
    });

    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Registered client',
      target: `${name} · ${created.id}`,
      detail:
        `Client ${name} registered by ${actor.name}` +
        (created.pets.length ? ` with first pet ${created.pets[0].name}.` : '.'),
    });
    return created;
  }

  /**
   * Undo a registration: removes the client and its pets (frontend
   * undoRegisterClient). Refused once any pet has appointments — at that
   * point it is no longer a just-registered record and deleting would
   * destroy booking history.
   */
  async undoRegister(
    actor: AuthenticatedUser,
    id: string,
  ): Promise<{ ok: true }> {
    const client = await this.prisma.client.findUnique({
      where: { id },
      include: { pets: { select: { id: true, name: true } } },
    });
    if (!client) throw new NotFoundException(`Unknown client ${id}`);
    const petIds = client.pets.map((p) => p.id);
    if (petIds.length) {
      const appointments = await this.prisma.appointment.count({
        where: { petId: { in: petIds } },
      });
      if (appointments > 0) {
        throw new ConflictException(
          'This client already has appointments; registration can no longer be undone.',
        );
      }
    }
    await this.prisma.$transaction(async (tx) => {
      if (petIds.length) {
        await tx.pet.deleteMany({ where: { id: { in: petIds } } });
      }
      await tx.client.delete({ where: { id } });
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Undid client registration',
      target: `${client.name} · ${id}`,
      detail: `Registration of ${client.name} undone by ${actor.name}; ${petIds.length} pet record(s) removed.`,
    });
    return { ok: true };
  }
}
