import {
  IsBoolean,
  IsEnum,
  IsISO8601,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

/** Staff-reply payload — mirrors frontend sendStaffReply(threadId, text, author).
 *  The author is derived from the caller's clinical role server-side, so a
 *  client cannot post as another role. */
export class SendReplyDto {
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  text!: string;
}

/** Exact snapshot re-insert (Undo of reply delete, frontend restoreStaffReply). */
export class RestoreReplyDto {
  @IsString()
  @MinLength(1)
  id!: string;

  @IsEnum(['AI', 'VET_ASSISTANT', 'VET', 'GROOMER'])
  author!: 'AI' | 'VET_ASSISTANT' | 'VET' | 'GROOMER';

  @IsString()
  @MaxLength(4000)
  text!: string;

  @IsISO8601()
  at!: string;

  @IsEnum(['TEXT', 'IMAGE', 'TRIAGE_HANDOFF', 'SYSTEM'])
  kind!: 'TEXT' | 'IMAGE' | 'TRIAGE_HANDOFF' | 'SYSTEM';

  @IsOptional()
  @IsString()
  petId?: string;

  @IsBoolean()
  sentByMe!: boolean;
}

/** Assign-thread payload — mirrors frontend assignThread(threadId, staffId). */
export class AssignThreadDto {
  @IsString()
  @MinLength(1)
  staffId!: string;
}

/** Restore-assignment payload (Undo) — assigneeId null clears, mirroring
 *  frontend restoreThreadAssignment(threadId, assigneeId | null). */
export class RestoreAssignmentDto {
  @IsOptional()
  @IsString()
  assigneeId?: string | null;
}

/**
 * Staff-started thread to a client (Slice B). The subject becomes the
 * thread title; the first message is a staff message authored from the
 * caller's clinical role, exactly like a reply. petId is optional and
 * must belong to the client (checked server-side).
 */
export class CreateThreadDto {
  @IsString()
  @MinLength(1)
  clientId!: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  petId?: string;

  @IsString()
  @MinLength(1)
  @MaxLength(120)
  subject!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  message!: string;
}
