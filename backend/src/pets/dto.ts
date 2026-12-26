import {
  IsBoolean,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

/**
 * Visit-note payload — mirrors the frontend VisitNoteInput. `vet` is the
 * display name recorded on the note; omitted, it defaults to the
 * signed-in user (the author).
 */
export class VisitNoteDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Enter a valid visit date.' })
  date!: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  vet?: string;

  @IsString()
  @MinLength(1)
  @MaxLength(5000)
  subjective!: string;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  objective?: string;

  @IsString()
  @MinLength(1)
  @MaxLength(5000)
  assessment!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(5000)
  plan!: string;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  dischargeInstructions?: string;

  @IsOptional()
  @IsBoolean()
  consentSigned?: boolean;
}

// ---------------------------------------------------------------------------
// Medical-record writes (vaccinations, labs, prescriptions, weight,
// allergy flags, timeline). Same gating as visit notes
// (patientsMedicalEdit). Dates stay YYYY-MM-DD strings, matching the
// dashboard contract; the service re-validates and trims.
// ---------------------------------------------------------------------------

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class VaccinationDto {
  @IsString() @MinLength(1) @MaxLength(200)
  name!: string;

  @Matches(DATE, { message: 'Enter a valid date given.' })
  dateGiven!: string;

  @Matches(DATE, { message: 'Enter a valid due date.' })
  dueDate!: string;
}

export class LabResultDto {
  @IsString() @MinLength(1) @MaxLength(200)
  name!: string;

  @Matches(DATE, { message: 'Enter a valid lab date.' })
  date!: string;

  @IsString() @MinLength(1) @MaxLength(1000)
  result!: string;

  @IsEnum(['normal', 'abnormal', 'NORMAL', 'ABNORMAL'])
  flag!: string;
}

export class PrescriptionDto {
  @IsString() @MinLength(1) @MaxLength(200)
  medication!: string;

  @IsString() @MinLength(1) @MaxLength(200)
  dosage!: string;

  @IsString() @MinLength(1) @MaxLength(1000)
  instructions!: string;

  @Matches(DATE, { message: 'Enter a valid prescription date.' })
  date!: string;
}

export class WeightEntryDto {
  @Matches(DATE, { message: 'Enter a valid weigh-in date.' })
  date!: string;

  /** Kilograms; bounds reject -1 / absurd values at the DTO boundary. */
  @IsNumber() @Min(0.01) @Max(500)
  kg!: number;
}

export class AllergyFlagDto {
  @IsString() @MinLength(1) @MaxLength(200)
  allergen!: string;

  @IsEnum(['mild', 'moderate', 'severe', 'MILD', 'MODERATE', 'SEVERE'])
  severity!: string;

  @IsOptional() @IsString() @MaxLength(1000)
  note?: string;
}

/** Timeline entry: role/staffName derive from the caller, never sent. */
export class TimelineEntryDto {
  @Matches(DATE, { message: 'Enter a valid timeline date.' })
  date!: string;

  @IsString() @MinLength(1) @MaxLength(200)
  title!: string;

  @IsString() @MinLength(1) @MaxLength(2000)
  detail!: string;
}
