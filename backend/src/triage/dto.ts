import {
  IsEnum, IsOptional, IsString, MaxLength, MinLength,
} from 'class-validator';

/**
 * Create-case payload. The pet (and through it the client) must already
 * exist; urgency/recommendation/route are the AI suggestion fields —
 * staff-entered from the app/AI check, or omitted for the server
 * default suggestion. Suggestion only: the verdict is the authority.
 * No verdict/review fields are accepted (whitelist rejects them).
 */
export class CreateTriageCaseDto {
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  petId!: string;

  /** Symptoms summary as reported. */
  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  summary!: string;

  @IsEnum(['LOW', 'MODERATE', 'HIGH', 'URGENT'])
  urgency!: 'LOW' | 'MODERATE' | 'HIGH' | 'URGENT';

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  recommendation?: string;

  @IsOptional()
  @IsEnum(['BOOK', 'CHAT', 'HOME_CARE', 'EMERGENCY'])
  route?: 'BOOK' | 'CHAT' | 'HOME_CARE' | 'EMERGENCY';
}

/** Record-verdict payload — mirrors frontend recordVerdict(id, verdict, note, staffId).
 *  The reviewer is the authenticated caller, never a client-supplied staffId. */
export class RecordVerdictDto {
  @IsEnum(['CONFIRMED', 'ADJUSTED', 'DISMISSED'])
  verdict!: 'CONFIRMED' | 'ADJUSTED' | 'DISMISSED';

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

/** Override-urgency payload — mirrors frontend overrideUrgency(id, urgency, note, staffId).
 *  The note is required by the action; the service enforces its exact message. */
export class OverrideUrgencyDto {
  @IsEnum(['LOW', 'MODERATE', 'HIGH', 'URGENT'])
  urgency!: 'LOW' | 'MODERATE' | 'HIGH' | 'URGENT';

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

/** Escalate payload — mirrors frontend escalateTriage(id, kind, note, staffId). */
export class EscalateTriageDto {
  @IsEnum(['booking', 'callback'])
  kind!: 'booking' | 'callback';

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}
