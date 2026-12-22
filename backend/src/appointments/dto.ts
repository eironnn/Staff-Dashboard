import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsISO8601,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class DeclineDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

/**
 * New booking request. Mirrors the frontend Appointment shape; service
 * fields are snapshots until the services catalog module lands. A created
 * booking always starts REQUEST_PENDING (customer/staff request awaiting a
 * confirm/decline decision), exactly like the frontend seed requests.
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
  @MaxLength(120)
  serviceName!: string;

  @IsEnum(['CLINICAL', 'GROOMING'])
  serviceKind!: 'CLINICAL' | 'GROOMING';

  @IsString()
  @MinLength(1)
  staffId!: string;

  @IsISO8601()
  start!: string;

  @Type(() => Number)
  @IsInt()
  @Min(5)
  @Max(480)
  durationMinutes!: number;

  /** Whole Philippine pesos, as in the frontend seed. */
  @Type(() => Number)
  @IsInt()
  @Min(0)
  price!: number;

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
