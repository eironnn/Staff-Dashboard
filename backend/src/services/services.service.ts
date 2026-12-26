import { randomBytes } from 'node:crypto';
import {
  BadRequestException, ConflictException, Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { ClinicalRole, Service } from '@prisma/client';
import { assertCapability, can, loadOverrides } from '../access/capabilities';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { PrismaService } from '../prisma/prisma.service';
import { mapServiceRow } from './catalog';
import type { CreateServiceDto, UpdateServiceDto } from './dto';

const ROLE_MAP: Record<string, ClinicalRole> = {
  VET: 'VET', vet: 'VET',
  VET_ASSISTANT: 'VET_ASSISTANT', vetAssistant: 'VET_ASSISTANT',
  GROOMER: 'GROOMER', groomer: 'GROOMER',
};

/**
 * Services catalog. Reads: active services for every authenticated
 * role; the admin (settingsClinic, locked admin-only capability) also
 * sees inactive rows so the catalog manager can reactivate them.
 * Writes are admin-only (Slice C): create/edit/deactivate with audit.
 * Booking derivation reads the live catalog row, so edits apply to new
 * bookings immediately; existing bookings keep their snapshots.
 */
@Injectable()
export class ServicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Catalog in sort order. Admin sees inactive rows too. */
  async list(actor?: AuthenticatedUser) {
    let includeInactive = false;
    if (actor) {
      const overrides = await loadOverrides(this.prisma);
      includeInactive = can(actor.role, 'settingsClinic', overrides);
    }
    const services = await this.prisma.service.findMany({
      where: includeInactive ? {} : { active: true },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    });
    return services.map(mapServiceRow);
  }

  async create(actor: AuthenticatedUser, dto: CreateServiceDto) {
    await this.assertAdmin(actor);
    const name = this.validName(dto.name);
    this.validPrice(dto.priceCentavos);
    this.validDuration(dto.durationMinutes);
    await this.assertNameFree(name);
    const role = ROLE_MAP[dto.role];
    if (!role) throw new BadRequestException('Pick who performs this service.');
    const sortOrder =
      dto.sortOrder ??
      ((await this.prisma.service.aggregate({ _max: { sortOrder: true } }))
        ._max.sortOrder ?? 0) + 1;
    const created = await this.prisma.service.create({
      data: {
        id: await this.mintId(),
        name,
        durationMinutes: dto.durationMinutes,
        priceCentavos: dto.priceCentavos,
        role,
        sortOrder,
        active: dto.active ?? true,
      },
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Created service',
      target: `${name} · ${created.id}`,
      detail: `Service ${name} (${created.id}) created by ${actor.name}: ${dto.durationMinutes} min, ${dto.priceCentavos} centavos, ${role}.`,
    });
    return mapServiceRow(created);
  }

  async update(actor: AuthenticatedUser, id: string, dto: UpdateServiceDto) {
    await this.assertAdmin(actor);
    const existing = await this.mustFind(id);
    const data: Partial<Service> = {};
    if (dto.name !== undefined) {
      const name = this.validName(dto.name);
      if (name.toLowerCase() !== existing.name.toLowerCase()) {
        await this.assertNameFree(name, id);
      }
      data.name = name;
    }
    if (dto.durationMinutes !== undefined) {
      this.validDuration(dto.durationMinutes);
      data.durationMinutes = dto.durationMinutes;
    }
    if (dto.priceCentavos !== undefined) {
      this.validPrice(dto.priceCentavos);
      data.priceCentavos = dto.priceCentavos;
    }
    if (dto.role !== undefined) {
      const role = ROLE_MAP[dto.role];
      if (!role) throw new BadRequestException('Pick who performs this service.');
      data.role = role;
    }
    if (dto.sortOrder !== undefined) data.sortOrder = dto.sortOrder;
    if (dto.active !== undefined) data.active = dto.active;
    if (Object.keys(data).length === 0) {
      throw new BadRequestException('Nothing to update.');
    }
    const updated = await this.prisma.service.update({
      where: { id },
      data,
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: updated.active === false && existing.active
        ? 'Deactivated service'
        : 'Updated service',
      target: `${updated.name} · ${id}`,
      detail: `Service ${updated.name} (${id}) updated by ${actor.name}: ${Object.keys(data).join(', ')}.`,
    });
    return mapServiceRow(updated);
  }

  /** Deactivate (soft delete): history snapshots keep the id; new
   *  bookings reject inactive services. Undo = PATCH { active: true }. */
  async deactivate(actor: AuthenticatedUser, id: string) {
    await this.assertAdmin(actor);
    const existing = await this.mustFind(id);
    if (!existing.active) return mapServiceRow(existing);
    const updated = await this.prisma.service.update({
      where: { id },
      data: { active: false },
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Deactivated service',
      target: `${existing.name} · ${id}`,
      detail: `Service ${existing.name} (${id}) deactivated by ${actor.name}; existing bookings keep their snapshots.`,
    });
    return mapServiceRow(updated);
  }

  private async assertAdmin(actor: AuthenticatedUser): Promise<void> {
    await assertCapability(
      this.prisma, actor, 'settingsClinic',
      'Only the admin can manage the services catalog.',
    );
  }

  private async mustFind(id: string): Promise<Service> {
    const service = await this.prisma.service.findUnique({ where: { id } });
    if (!service) throw new NotFoundException(`Unknown service ${id}.`);
    return service;
  }

  private validName(raw: string): string {
    const name = (raw ?? '').trim();
    if (name.length < 2) {
      throw new BadRequestException('Enter the service name.');
    }
    return name;
  }

  private validPrice(priceCentavos: number): void {
    if (
      !Number.isInteger(priceCentavos) ||
      priceCentavos < 0 ||
      priceCentavos > 10_000_000
    ) {
      throw new BadRequestException(
        'Price must be between ₱0 and ₱100,000.',
      );
    }
    if (priceCentavos % 100 !== 0) {
      throw new BadRequestException(
        'Service prices must be whole pesos — booking and invoice totals are whole-peso amounts.',
      );
    }
  }

  private validDuration(durationMinutes: number): void {
    if (
      !Number.isInteger(durationMinutes) ||
      durationMinutes < 5 ||
      durationMinutes > 480
    ) {
      throw new BadRequestException(
        'Duration must be between 5 and 480 minutes.',
      );
    }
  }

  private async assertNameFree(name: string, exceptId?: string): Promise<void> {
    const clash = await this.prisma.service.findFirst({
      where: { name: { equals: name, mode: 'insensitive' } },
    });
    if (clash && clash.id !== exceptId) {
      throw new ConflictException(
        `A service named “${clash.name}” already exists (${clash.id}).`,
      );
    }
  }

  /** sv-<8 hex>: stable, never collides with seed sv1–sv7. */
  private async mintId(): Promise<string> {
    for (let attempt = 0; attempt < 10; attempt++) {
      const id = `sv-${randomBytes(4).toString('hex')}`;
      const clash = await this.prisma.service.findUnique({ where: { id } });
      if (!clash) return id;
    }
    throw new ConflictException('Could not mint a service id — try again.');
  }
}
