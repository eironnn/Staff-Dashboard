import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

export interface AuditInput {
  actorId?: string | null;
  actorName: string;
  action: string;
  target: string;
  detail: string;
}

/** Minimal client shape so audit rows can join a caller's $transaction. */
export interface AuditClient {
  auditEntry: {
    create: (args: {
      data: {
        actorId: string | null;
        actorName: string;
        action: string;
        target: string;
        detail: string;
      };
    }) => Promise<unknown>;
  };
}

/** Append-only audit log; every mutation in the API records an entry. */
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async record(input: AuditInput, client?: AuditClient): Promise<void> {
    const db = client ?? this.prisma;
    await db.auditEntry.create({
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
