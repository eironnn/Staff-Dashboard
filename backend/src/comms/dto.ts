import {
  IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min,
} from 'class-validator';

export class CreateAnnouncementDto {
  @IsString() @MaxLength(200) title!: string;
  @IsString() @MaxLength(5000) body!: string;
  @IsIn(['all', 'app-users', 'awaiting-pickup', 'ALL', 'APP_USERS', 'AWAITING_PICKUP'])
  audience!: string;
  /** Recorded channel (Slice C); only in-app is actually delivered. */
  @IsOptional()
  @IsIn(['in-app', 'sms', 'email', 'push', 'IN_APP', 'SMS', 'EMAIL', 'PUSH', 'banner'])
  channel?: string;
}

export class ScheduleAnnouncementDto {
  @IsString() at!: string;
}

export class RestoreAnnouncementDto {
  @IsString() @MaxLength(64) id!: string;
  @IsString() @MaxLength(200) title!: string;
  @IsString() @MaxLength(5000) body!: string;
  @IsIn(['all', 'app-users', 'awaiting-pickup', 'ALL', 'APP_USERS', 'AWAITING_PICKUP'])
  audience!: string;
  @IsOptional()
  @IsIn(['in-app', 'sms', 'email', 'push', 'IN_APP', 'SMS', 'EMAIL', 'PUSH', 'banner'])
  channel?: string;
  @IsIn(['draft', 'scheduled', 'DRAFT', 'SCHEDULED']) status!: string;
  @IsOptional() @IsString() scheduledFor?: string;
  @IsOptional() @IsInt() @Min(0) @Max(1_000_000) audienceCount?: number;
}

export class CreateTemplateDto {
  @IsString() @MaxLength(200) name!: string;
  @IsIn(['SMS', 'Push', 'Both', 'PUSH', 'BOTH']) channel!: string;
  @IsOptional() @IsString() @MaxLength(100) category?: string;
  @IsString() @MaxLength(2000) body!: string;
}

export class UpdateTemplateDto {
  @IsOptional() @IsString() @MaxLength(200) name?: string;
  @IsOptional() @IsIn(['SMS', 'Push', 'Both', 'PUSH', 'BOTH']) channel?: string;
  @IsOptional() @IsString() @MaxLength(100) category?: string;
  @IsOptional() @IsString() @MaxLength(2000) body?: string;
}

export class RestoreTemplateDto extends CreateTemplateDto {
  @IsString() id!: string;
}

export class RestoreUnreadDto {
  @IsArray() @IsString({ each: true }) ids!: string[];
}

export class UpdateNotificationPrefDto {
  @IsString() kind!: string;
  @IsBoolean() value!: boolean;
}

export class RestoreNotificationPrefsDto {
  @IsBoolean() booking!: boolean;
  @IsBoolean() triage!: boolean;
  @IsBoolean() inbox!: boolean;
  @IsBoolean() order!: boolean;
  @IsBoolean() inventory!: boolean;
  @IsBoolean() reminder!: boolean;
  @IsBoolean() announcement!: boolean;
  @IsBoolean() team!: boolean;
}
