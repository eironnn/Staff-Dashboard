import {
  IsBoolean,
  IsEnum,
  IsISO8601,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export class DeclineDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

/**
 * New booking request. The client names only the catalog serviceId:
 * serviceName/serviceKind/durationMinutes/price are derived server-side
 * from the active Service catalog row (the global ValidationPipe rejects
 * them as non-whitelisted if sent). A created booking always starts
 * REQUEST_PENDING (customer/staff request awaiting a confirm/decline
 * decision), exactly like the frontend seed requests.
 */
export class CreateAppointmentDto {
  @IsString()
  @MinLength(1)
  petId!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(64)
  serviceId!: string;

  @IsString()
  @MinLength(1)
  staffId!: string;

  @IsISO8601()
  start!: string;

  @IsOptional()
  @IsBoolean()
  sickPet?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  triageSummary?: string;

  @IsOptional()
  @IsObject()
  groomingIntake?: Record<string, unknown>;
}

export class RescheduleDto {
  @IsISO8601()
  newStart!: string;
}

export class UndoRescheduleDto {
  /** Original start recorded by the caller (frontend signature). Optional:
   * the server falls back to the previousStart stored at reschedule time. */
  @IsOptional()
  @IsISO8601()
  originalStart?: string;
}

export class AdvanceQueueDto {
  @IsEnum(['WAITING', 'IN_ROOM', 'DONE'])
  stage!: 'WAITING' | 'IN_ROOM' | 'DONE';
}

export class JoinWaitlistDto {
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  petName!: string;

  @IsString()
  @MinLength(7)
  @MaxLength(32)
  contact!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

/** Exact snapshot re-insert (Undo of waitlist remove, frontend pattern). */
export class RestoreWaitlistDto {
  @IsString()
  @MinLength(1)
  id!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(80)
  petName!: string;

  @IsString()
  @MinLength(7)
  @MaxLength(32)
  contact!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;

  @IsBoolean()
  notified!: boolean;

  @IsISO8601()
  addedAt!: string;
}
