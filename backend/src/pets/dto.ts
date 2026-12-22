import {
  IsBoolean,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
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
