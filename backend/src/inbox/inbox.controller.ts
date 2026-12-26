import { Body, Controller, Delete, Get, Param, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Thread, ThreadMessage } from '@prisma/client';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequireCapability } from '../auth/decorators/capability.decorator';
import {
  AssignThreadDto,
  CreateThreadDto,
  RestoreAssignmentDto,
  RestoreReplyDto,
  SendReplyDto,
} from './dto';
import { InboxService } from './inbox.service';

/**
 * Inbox capability is all-role with no per-assignee scoping (lib/access.ts
 * + frontend actions); only the assigned-threads read is Admin-only.
 * Literal `assigned` is declared before `:id`.
 */
@RequireCapability('inbox')
@Controller('inbox')
export class InboxController {
  constructor(private readonly inbox: InboxService) {}

  @Get()
  list(): Promise<unknown[]> {
    return this.inbox.list();
  }

  /** Staff start a thread to a client (Slice B); throttled creation. */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post()
  createThread(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateThreadDto,
  ): Promise<unknown> {
    return this.inbox.createThread(actor, dto);
  }

  /** Undo of create: only an unanswered opening message deletes. */
  @Delete(':id')
  deleteThread(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<{ ok: true }> {
    return this.inbox.deleteThread(actor, id);
  }

  @RequireCapability('teamManage')
  @Get('assigned/:staffId')
  assignedTo(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('staffId') staffId: string,
  ): Promise<unknown[]> {
    return this.inbox.assignedTo(actor, staffId);
  }

  @Get(':id')
  get(@Param('id') id: string): Promise<unknown> {
    return this.inbox.get(id);
  }

  @Post(':id/replies')
  sendReply(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: SendReplyDto,
  ): Promise<ThreadMessage> {
    return this.inbox.sendReply(actor, id, dto);
  }

  @Post(':id/replies/restore')
  restoreReply(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: RestoreReplyDto,
  ): Promise<{ ok: true; message: ThreadMessage }> {
    return this.inbox.restoreReply(actor, id, dto);
  }

  @Delete(':id/replies/:messageId')
  deleteReply(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Param('messageId') messageId: string,
  ): Promise<{ ok: true; message: ThreadMessage }> {
    return this.inbox.deleteReply(actor, id, messageId);
  }

  @Post(':id/assign')
  assign(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: AssignThreadDto,
  ): Promise<{ thread: Thread; previousAssigneeId: string | null }> {
    return this.inbox.assign(actor, id, dto);
  }

  @Post(':id/unassign')
  unassign(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<Thread> {
    return this.inbox.unassign(actor, id);
  }

  @Post(':id/restore-assignment')
  restoreAssignment(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: RestoreAssignmentDto,
  ): Promise<Thread> {
    return this.inbox.restoreAssignment(actor, id, dto);
  }
}
