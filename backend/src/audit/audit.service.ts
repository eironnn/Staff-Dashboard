import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

export interface AuditInput {
  actorId?: string | null;
  actorName: string;
  action: string;
  target: string;
  detail: string;
}

/** Append-only audit log; every mutation in the API records an entry. */
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async record(input: AuditInput): Promise<void> {
    await this.prisma.auditEntry.create({
      data: {
        actorId: input.actorId ?? null,
        actorName: input.actorName,
        action: input.action,
        target: input.target,
        detail: input.detail,
      },
    });
  }
}
