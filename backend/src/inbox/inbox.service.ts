import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { ChatAuthor, Thread, ThreadMessage } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { NotificationsService } from '../comms/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import type {
  AssignThreadDto,
  CreateThreadDto,
  RestoreAssignmentDto,
  RestoreReplyDto,
  SendReplyDto,
} from './dto';

const THREAD_INCLUDE = {
  pet: { select: { id: true, name: true, petCode: true } },
  assignee: {
    select: { id: true, name: true, role: true, clinicalRole: true },
  },
  messages: { orderBy: { at: 'desc' as const }, take: 1 },
} as const;

type ThreadWithLast = Thread & {
  messages: ThreadMessage[];
  [key: string]: unknown;
};

/**
 * Inbox threads — parity with the frontend sendStaffReply /
 * deleteStaffReply / restoreStaffReply / assignThread / unassignThread /
 * restoreThreadAssignment / getAssignedThreads actions and the
 * getThreads / getThread / getThreadMessages reads.
 *
 * Inbox capability is all-role (lib/access.ts) and the frontend applies
 * no per-assignee scoping — every staff role sees and can reply to every
 * thread; assignment is a work-routing label. The API mirrors that.
 * getAssignedThreads is the exception: admin-only in the frontend
 * (reassignment prompt), enforced here too.
 *
 * Staff can also start a thread to a client (Slice B): subject ->
 * title, subtitle snapshots the client (and pet) name, clientId links
 * the client, and the creator is assignee when clinical. Deleting a
 * thread is only the Undo of that create — refused once the thread
 * has more than the opening staff message or any customer message.
 *
 * Reply authorship comes from the caller's clinical role (the frontend
 * passes a selectable author; the API derives it so nobody posts as
 * another role). The admin has no clinical role and replies as
 * VET_ASSISTANT, the clinic-team voice, with authorUserId recording
 * the actual account.
 */
@Injectable()
export class InboxService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Thread list in frontend seed order, each with its last message. */
  async list(): Promise<unknown[]> {
    const threads = await this.prisma.thread.findMany({
      orderBy: { createdAt: 'asc' },
      include: THREAD_INCLUDE,
    });
    return threads.map((t) => this.withLastMessage(t as ThreadWithLast));
  }

  /** Thread detail with messages oldest-first (getThreadMessages order). */
  async get(id: string): Promise<unknown> {
    const thread = await this.prisma.thread.findUnique({
      where: { id },
      include: {
        pet: { select: { id: true, name: true, petCode: true } },
        assignee: {
          select: { id: true, name: true, role: true, clinicalRole: true },
        },
        messages: { orderBy: { at: 'asc' } },
      },
    });
    if (!thread) throw new NotFoundException(`Unknown thread ${id}`);
    const { messages, ...rest } = thread;
    return {
      ...rest,
      messages,
      lastMessage: messages.length > 0 ? messages[messages.length - 1] : null,
    };
  }

  /** Threads assigned to a staff member. Admin/super admin only. */
  async assignedTo(
    actor: AuthenticatedUser,
    staffId: string,
  ): Promise<unknown[]> {
    if (actor.role !== 'SUPER_ADMIN' && actor.role !== 'ADMIN') {
      throw new ForbiddenException('Admin only');
    }
    const threads = await this.prisma.thread.findMany({
      where: { assigneeId: staffId },
      orderBy: { createdAt: 'asc' },
      include: THREAD_INCLUDE,
    });
    return threads.map((t) => this.withLastMessage(t as ThreadWithLast));
  }

  /**
   * Start a thread to a client with an opening staff message. The pet,
   * when named, must belong to that client. No notification: outbound
   * staff messages generate none (same rule as replies); the customer
   * sees it in their app.
   */
  async createThread(
    actor: AuthenticatedUser,
    dto: CreateThreadDto,
  ): Promise<unknown> {
    const client = await this.prisma.client.findUnique({
      where: { id: dto.clientId },
    });
    if (!client) throw new NotFoundException('Client not found.');
    const subject = dto.subject.trim();
    if (!subject) throw new BadRequestException('Enter a subject.');
    const text = dto.message.trim();
    if (!text) throw new BadRequestException('Enter a message.');
    let pet: { id: string; name: string } | null = null;
    if (dto.petId) {
      const found = await this.prisma.pet.findUnique({
        where: { id: dto.petId },
        select: { id: true, name: true, ownerId: true },
      });
      if (!found) throw new NotFoundException('Pet not found.');
      if (found.ownerId !== client.id) {
        throw new BadRequestException(
          `${found.name} does not belong to ${client.name}.`,
        );
      }
      pet = found;
    }
    const assigneeId = actor.clinicalRole ? actor.id : null;
    const thread = await this.prisma.$transaction(async (tx) => {
      const created = await tx.thread.create({
        data: {
          title: subject,
          subtitle: pet ? `${client.name} · ${pet.name}` : client.name,
          unread: false,
          petId: pet?.id ?? null,
          clientId: client.id,
          assigneeId,
        },
      });
      await tx.threadMessage.create({
        data: {
          threadId: created.id,
          author: this.authorFor(actor),
          authorUserId: actor.id,
          text,
          kind: 'TEXT',
          sentByMe: false,
        },
      });
      return created;
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Started inbox thread',
      target: subject,
      detail: `Thread "${subject}" to ${client.name} started by ${actor.name}.`,
    });
    return this.get(thread.id);
  }

  /**
   * Delete a thread — only the Undo of staff create. Refused once the
   * conversation has grown beyond the opening staff message, so real
   * customer conversation history can never be deleted here.
   */
  async deleteThread(
    actor: AuthenticatedUser,
    id: string,
  ): Promise<{ ok: true }> {
    const thread = await this.mustFindThread(id);
    const messages = await this.prisma.threadMessage.findMany({
      where: { threadId: id },
      select: { id: true, sentByMe: true },
    });
    if (messages.length > 1 || messages.some((m) => m.sentByMe)) {
      throw new ConflictException(
        'That conversation has replies and cannot be deleted.',
      );
    }
    await this.prisma.thread.delete({ where: { id } });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Deleted inbox thread',
      target: thread.title,
      detail: `Thread "${thread.title}" deleted by ${actor.name}.`,
    });
    await this.notifications.retractSafe({
      sourceRef: `thread:${id}`,
      event: 'thread-assigned',
    });
    return { ok: true };
  }

  /** Append a staff reply and mark the thread read (frontend sendStaffReply). */
  async sendReply(
    actor: AuthenticatedUser,
    threadId: string,
    dto: SendReplyDto,
  ): Promise<ThreadMessage> {
    const thread = await this.mustFindThread(threadId);
    const text = dto.text.trim();
    if (!text) throw new BadRequestException('Enter a reply.');
    const message = await this.prisma.threadMessage.create({
      data: {
        threadId,
        author: this.authorFor(actor),
        authorUserId: actor.id,
        text,
        kind: 'TEXT',
        sentByMe: false,
      },
    });
    await this.prisma.thread.update({
      where: { id: threadId },
      data: { unread: false },
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Replied to thread',
      target: thread.title,
      detail: `Reply sent by ${actor.name}.`,
    });
    return message;
  }

  /**
   * Delete a reply (the honest reversal of send). Refuses to delete a
   * thread's only message. Returns the snapshot so Undo can restore it.
   */
  async deleteReply(
    actor: AuthenticatedUser,
    threadId: string,
    messageId: string,
  ): Promise<{ ok: true; message: ThreadMessage }> {
    const thread = await this.mustFindThread(threadId);
    const message = await this.prisma.threadMessage.findUnique({
      where: { id: messageId },
    });
    if (!message || message.threadId !== threadId) {
      throw new NotFoundException('That reply is already gone.');
    }
    const remaining = await this.prisma.threadMessage.count({
      where: { threadId, id: { not: messageId } },
    });
    if (remaining === 0) {
      throw new ConflictException(
        'Cannot delete the only message in a thread.',
      );
    }
    await this.prisma.threadMessage.delete({ where: { id: messageId } });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Deleted reply',
      target: thread.title,
      detail: `Reply deleted by ${actor.name}.`,
    });
    return { ok: true, message };
  }

  /** Re-insert a deleted reply exactly (Undo of delete). */
  async restoreReply(
    actor: AuthenticatedUser,
    threadId: string,
    dto: RestoreReplyDto,
  ): Promise<{ ok: true; message: ThreadMessage }> {
    const thread = await this.mustFindThread(threadId);
    const existing = await this.prisma.threadMessage.findUnique({
      where: { id: dto.id },
    });
    if (existing) {
      throw new ConflictException('That reply is already there.');
    }
    if (dto.petId) {
      const pet = await this.prisma.pet.findUnique({
        where: { id: dto.petId },
      });
      if (!pet) throw new NotFoundException(`Unknown pet ${dto.petId}.`);
    }
    const message = await this.prisma.threadMessage.create({
      data: {
        id: dto.id,
        threadId,
        author: dto.author,
        authorUserId: dto.sentByMe || dto.author === 'AI' ? null : actor.id,
        text: dto.text,
        at: new Date(dto.at),
        kind: dto.kind,
        petId: dto.petId ?? null,
        sentByMe: dto.sentByMe,
      },
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Restored reply',
      target: thread.title,
      detail: `Reply restored by ${actor.name}.`,
    });
    return { ok: true, message };
  }

  /**
   * Assign a thread to an active clinical staff member (the frontend
   * assignee pool is active team members; the admin has no team row).
   * Returns the previous assignee so Undo can restore it.
   */
  async assign(
    actor: AuthenticatedUser,
    threadId: string,
    dto: AssignThreadDto,
  ): Promise<{ thread: Thread; previousAssigneeId: string | null }> {
    const thread = await this.mustFindThread(threadId);
    const assignee = await this.mustFindAssignee(dto.staffId);
    const previousAssigneeId = thread.assigneeId ?? null;
    const updated = await this.prisma.thread.update({
      where: { id: threadId },
      data: { assigneeId: assignee.id },
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Assigned thread',
      target: thread.title,
      detail: `Assigned to ${assignee.name} by ${actor.name}.`,
    });
    await this.notifyAssigned(actor, thread, assignee.id, assignee.name);
    return { thread: updated, previousAssigneeId };
  }

  /** Clear a thread's assignment (Undo of assign when there was none). */
  async unassign(
    actor: AuthenticatedUser,
    threadId: string,
  ): Promise<Thread> {
    const thread = await this.mustFindThread(threadId);
    const updated = await this.prisma.thread.update({
      where: { id: threadId },
      data: { assigneeId: null },
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Unassigned thread',
      target: thread.title,
      detail: `Assignment cleared by ${actor.name}.`,
    });
    await this.notifications.retractSafe({
      sourceRef: `thread:${threadId}`, event: 'thread-assigned',
    });
    return updated;
  }

  /** Restore a caller-snapshotted assignee, or none (Undo of assign). */
  async restoreAssignment(
    actor: AuthenticatedUser,
    threadId: string,
    dto: RestoreAssignmentDto,
  ): Promise<Thread> {
    const thread = await this.mustFindThread(threadId);
    const assigneeId = dto.assigneeId ?? null;
    if (assigneeId) await this.mustFindAssignee(assigneeId);
    const updated = await this.prisma.thread.update({
      where: { id: threadId },
      data: { assigneeId },
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Restored thread assignment',
      target: thread.title,
      detail: `Assignment restored by ${actor.name}.`,
    });
    if (assigneeId) {
      await this.notifyAssigned(actor, thread, assigneeId);
    } else {
      await this.notifications.retractSafe({
        sourceRef: `thread:${threadId}`, event: 'thread-assigned',
      });
    }
    return updated;
  }

  /** Assignment row addressed to the assignee (visible even when
   *  they assigned it to themselves — recipient wins over actor
   *  suppression). Reassignment replaces the previous row. Staff
   *  replies deliberately generate nothing (outbound). */
  private async notifyAssigned(
    actor: AuthenticatedUser,
    thread: Thread,
    assigneeId: string,
    assigneeName?: string,
  ): Promise<void> {
    await this.notifications.retractSafe({
      sourceRef: `thread:${thread.id}`, event: 'thread-assigned',
    });
    await this.notifications.emitSafe({
      kind: 'INBOX',
      title: 'Inbox thread assigned to you',
      body:
        `${thread.title} — assigned` +
        `${assigneeName ? ` to ${assigneeName}` : ''} by ${actor.name}.`,
      href: '/inbox',
      actorId: actor.id,
      recipientUserId: assigneeId,
      sourceRef: `thread:${thread.id}`,
      event: 'thread-assigned',
      dedupeKey: `inbox:assign:${thread.id}`,
    });
  }

  private withLastMessage(thread: ThreadWithLast): unknown {
    const { messages, ...rest } = thread;
    return {
      ...rest,
      lastMessage: messages.length > 0 ? messages[0] : null,
    };
  }

  private authorFor(actor: AuthenticatedUser): ChatAuthor {
    switch (actor.clinicalRole) {
      case 'VET':
        return 'VET';
      case 'GROOMER':
        return 'GROOMER';
      case 'VET_ASSISTANT':
      default:
        return 'VET_ASSISTANT';
    }
  }

  private async mustFindThread(id: string): Promise<Thread> {
    const thread = await this.prisma.thread.findUnique({ where: { id } });
    if (!thread) throw new NotFoundException(`Unknown thread ${id}`);
    return thread;
  }

  private async mustFindAssignee(staffId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: staffId } });
    if (!user) throw new NotFoundException('Staff member not found.');
    if (user.status !== 'ACTIVE' || !user.clinicalRole) {
      throw new BadRequestException(
        `${user.name} is not an active clinical staff member.`,
      );
    }
    return user;
  }
}
