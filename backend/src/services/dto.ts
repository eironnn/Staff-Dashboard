import {
  IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min,
  MinLength,
} from 'class-validator';

/** Hard bounds for catalog writes (hacker-checklist #5). Price is
 *  integer centavos, whole pesos only (invoice integrity — see
 *  catalog.ts wholePesosPrice), capped at ₱100,000 per service. */
export const MAX_SERVICE_PRICE_CENTAVOS = 10_000_000;
export const MIN_SERVICE_DURATION = 5;
export const MAX_SERVICE_DURATION = 480;

const ROLE_VALUES = [
  'VET', 'VET_ASSISTANT', 'GROOMER', 'vet', 'vetAssistant', 'groomer',
] as const;

/** Admin create-service payload. The id is minted server-side
 *  (sv-<random>, never colliding with seed sv1–sv7); a client-sent id
 *  is rejected by the whitelist pipe. */
export class CreateServiceDto {
  @IsString() @MinLength(2) @MaxLength(120) name!: string;

  @IsInt() @Min(MIN_SERVICE_DURATION) @Max(MAX_SERVICE_DURATION)
  durationMinutes!: number;

  @IsInt() @Min(0) @Max(MAX_SERVICE_PRICE_CENTAVOS)
  priceCentavos!: number;

  @IsIn(ROLE_VALUES) role!: string;

  @IsOptional() @IsInt() @Min(0) @Max(9999) sortOrder?: number;

  @IsOptional() @IsBoolean() active?: boolean;
}

/** Admin edit-service payload; every field optional, same bounds.
 *  active=false is the deactivate path (also DELETE /services/:id). */
export class UpdateServiceDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(120) name?: string;

  @IsOptional() @IsInt() @Min(MIN_SERVICE_DURATION) @Max(MAX_SERVICE_DURATION)
  durationMinutes?: number;

  @IsOptional() @IsInt() @Min(0) @Max(MAX_SERVICE_PRICE_CENTAVOS)
  priceCentavos?: number;

  @IsOptional() @IsIn(ROLE_VALUES) role?: string;

  @IsOptional() @IsInt() @Min(0) @Max(9999) sortOrder?: number;

  @IsOptional() @IsBoolean() active?: boolean;
}
