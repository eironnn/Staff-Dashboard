import {
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Create-reminder payload — mirrors the frontend createReminder input.
 * sendNow is the settled instant-send: the reminder lands as sent with
 * no pending second step (in-app state until real SMS/push).
 */
export class CreateReminderDto {
  @IsString()
  @MinLength(1)
  petId!: string;

  @IsEnum(['VACCINE', 'CHECKUP', 'GROOMING'])
  type!: 'VACCINE' | 'CHECKUP' | 'GROOMING';

  @IsString()
  @MinLength(1)
  @MaxLength(200)
  label!: string;

  @Matches(DATE, { message: 'Enter a valid due date.' })
  dueAt!: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  source?: string;

  @IsOptional()
  @IsBoolean()
  sendNow?: boolean;
}

/** Exact snapshot re-insert (Undo of reminder delete, frontend pattern). */
export class RestoreReminderDto {
  @IsString()
  @MinLength(1)
  id!: string;

  @IsString()
  @MinLength(1)
  petId!: string;

  @IsEnum(['VACCINE', 'CHECKUP', 'GROOMING'])
  type!: 'VACCINE' | 'CHECKUP' | 'GROOMING';

  @IsString()
  @MinLength(1)
  @MaxLength(200)
  label!: string;

  @Matches(DATE, { message: 'Enter a valid due date.' })
  dueAt!: string;

  @IsEnum(['PENDING', 'SENT'])
  status!: 'PENDING' | 'SENT';

  @IsOptional()
  @IsString()
  @MaxLength(200)
  source?: string;

  /** Generation dedupe key, restored with the snapshot so a restored
   *  generated reminder still blocks regeneration duplicates. */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  dedupeKey?: string;
}
