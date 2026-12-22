import { Injectable, NotFoundException } from '@nestjs/common';
import type { MessageTemplate, TemplateChannel } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { PrismaService } from '../prisma/prisma.service';
import type {
  CreateTemplateDto, RestoreTemplateDto, UpdateTemplateDto,
} from './dto';

type Result =
  | { ok: true; template: ReturnType<typeof mapTemplate> }
  | { ok: false; error: string };

function channelOf(input: string): TemplateChannel | null {
  const v = input.toUpperCase();
  return v === 'SMS' || v === 'PUSH' || v === 'BOTH' ? v : null;
}

export function mapTemplate(t: MessageTemplate) {
  return {
    id: t.id,
    name: t.name,
    channel: t.channel === 'SMS' ? 'SMS' : t.channel === 'PUSH' ? 'Push' : 'Both',
    category: t.category,
    body: t.body,
  };
}

/** Frontend validateTemplateInput, same messages and {ok:false} contract. */
function validate(input: {
  name?: string; channel?: string; body?: string;
}): { name?: string; channel?: TemplateChannel; body?: string } | string {
  if (input.name !== undefined && !input.name.trim())
    return 'Enter a template name.';
  if (input.body !== undefined && !input.body.trim())
    return 'Enter a message body.';
  if (input.body !== undefined && !input.body.includes('{{petName}}'))
    return 'Include the {{petName}} placeholder in the body.';
  let channel: TemplateChannel | undefined;
  if (input.channel !== undefined) {
    const parsed = channelOf(input.channel);
    if (!parsed) return 'Pick a channel.';
    channel = parsed;
  }
  return {
    name: input.name?.trim(),
    channel,
    body: input.body,
  };
}

/** Message templates: all roles manage reminders (reminders capability). */
@Injectable()
export class TemplatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list() {
    const rows = await this.prisma.messageTemplate.findMany({
      orderBy: { createdAt: 'asc' },
    });
    return rows.map(mapTemplate);
  }

  async create(
    actor: AuthenticatedUser, dto: CreateTemplateDto,
  ): Promise<Result> {
    const v = validate(dto);
    if (typeof v === 'string') return { ok: false, error: v };
    const created = await this.prisma.messageTemplate.create({
      data: {
        name: v.name ?? dto.name.trim(),
        channel: v.channel ?? 'BOTH',
        category: dto.category?.trim() || 'General',
        body: dto.body,
      },
    });
    await this.audit.record({
      actorId: actor.id, actorName: actor.name,
      action: 'Created message template', target: created.name,
      detail: `Template “${created.name}” created.`,
    });
    return { ok: true, template: mapTemplate(created) };
  }

  async update(
    actor: AuthenticatedUser, id: string, dto: UpdateTemplateDto,
  ): Promise<Result> {
    const existing = await this.prisma.messageTemplate.findUnique({
      where: { id },
    });
    if (!existing) return { ok: false, error: `Unknown template ${id}.` };
    const v = validate(dto);
    if (typeof v === 'string') return { ok: false, error: v };
    const updated = await this.prisma.messageTemplate.update({
      where: { id },
      data: {
        ...(v.name !== undefined ? { name: v.name } : {}),
        ...(v.channel !== undefined ? { channel: v.channel } : {}),
        ...(dto.category !== undefined
          ? { category: dto.category.trim() || 'General' }
          : {}),
        ...(v.body !== undefined ? { body: v.body } : {}),
      },
    });
    await this.audit.record({
      actorId: actor.id, actorName: actor.name,
      action: 'Updated message template', target: updated.name,
      detail: 'Template updated.',
    });
    return { ok: true, template: mapTemplate(updated) };
  }

  async delete(actor: AuthenticatedUser, id: string): Promise<Result> {
    const existing = await this.prisma.messageTemplate.findUnique({
      where: { id },
    });
    if (!existing) return { ok: false, error: `Unknown template ${id}.` };
    await this.prisma.messageTemplate.delete({ where: { id } });
    await this.audit.record({
      actorId: actor.id, actorName: actor.name,
      action: 'Deleted message template', target: existing.name,
      detail: `Template “${existing.name}” deleted.`,
    });
    return { ok: true, template: mapTemplate(existing) };
  }

  async restore(
    actor: AuthenticatedUser, dto: RestoreTemplateDto,
  ): Promise<Result> {
    const existing = await this.prisma.messageTemplate.findUnique({
      where: { id: dto.id },
    });
    if (existing) return { ok: false, error: 'That template is already there.' };
    const v = validate(dto);
    if (typeof v === 'string') return { ok: false, error: v };
    const created = await this.prisma.messageTemplate.create({
      data: {
        id: dto.id,
        name: v.name ?? dto.name.trim(),
        channel: v.channel ?? 'BOTH',
        category: dto.category?.trim() || 'General',
        body: dto.body,
      },
    });
    await this.audit.record({
      actorId: actor.id, actorName: actor.name,
      action: 'Restored message template', target: created.name,
      detail: `Template “${created.name}” restored.`,
    });
    return { ok: true, template: mapTemplate(created) };
  }
}
