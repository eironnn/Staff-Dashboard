import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';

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
