import {
  IsEmail,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

/**
 * Register-client payload — mirrors the frontend registerClient input
 * (lib/actions.ts). Species uses the frontend's lowercase values.
 */
export class RegisterClientDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @IsString()
  @MinLength(7)
  @MaxLength(32)
  phone!: string;

  @IsOptional()
  @IsEmail()
  @MaxLength(160)
  email?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  address?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  firstPetName?: string;

  @IsOptional()
  @IsEnum(['dog', 'cat'])
  firstPetSpecies?: 'dog' | 'cat';
}

/** Edit-client payload (Slice C): every field optional; empty email/
 *  address clears the field. Phone uniqueness (digits) is enforced in
 *  the service exactly like register. */
export class UpdateClientDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MinLength(7)
  @MaxLength(32)
  phone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  email?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  address?: string;
}
