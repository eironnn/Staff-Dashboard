import {
  IsEmail,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export class LoginDto {
  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(1)
  password!: string;

  /** Cloudflare Turnstile token from the login widget. Optional in the
   *  DTO so local dev works without keys; TurnstileService rejects a
   *  missing token whenever TURNSTILE_SECRET_KEY is configured. */
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  turnstileToken?: string;

  /** End user's IP, forwarded by the frontend server action (the API
   *  call itself comes from the frontend host). Optional; only used as
   *  Turnstile's remoteip hint. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  remoteIp?: string;
}
