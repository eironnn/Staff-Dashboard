import { IsString, MaxLength, MinLength } from 'class-validator';

export class AcceptInviteDto {
  /** One-time invite token from the accept link (64 hex chars). */
  @IsString()
  @MinLength(32)
  @MaxLength(512)
  token!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(200)
  password!: string;
}
