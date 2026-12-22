import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { mapServiceRow } from './catalog';

/**
 * Services catalog — read-only. The frontend has no service write
 * actions (display only), so there is deliberately no CRUD; catalog
 * changes happen via seed/migration (or directly in the database).
 */
@Injectable()
export class ServicesService {
  constructor(private readonly prisma: PrismaService) {}

  /** Active services in catalog order, for every authenticated role. */
  async list() {
    const services = await this.prisma.service.findMany({
      where: { active: true },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    });
    return services.map(mapServiceRow);
  }
}
