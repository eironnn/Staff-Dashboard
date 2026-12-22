import {
  IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, Max, MaxLength,
  Min,
} from 'class-validator';

export class InviteStaffDto {
  @IsString() @MaxLength(120) name!: string;
  @IsString() @MaxLength(200) email!: string;
  /** Frontend access role: 'vet' | 'staffGroomer' (never admin).
   *  'groomer' is accepted as an alias for staffGroomer + groomer. */
  @IsString() accessRole!: string;
  /** Optional clinical role: 'vet' | 'vetAssistant' | 'groomer'.
   *  Combo rules are enforced in AdminService.invite. */
  @IsOptional() @IsIn(['vet', 'vetAssistant', 'groomer'])
  clinicalRole?: string;
}

export class UpdateClinicalRoleDto {
  @IsIn(['vet', 'vetAssistant', 'groomer', 'VET', 'VET_ASSISTANT', 'GROOMER'])
  role!: string;
}

export class SavePermissionsDto {
  @IsObject() overrides!: Record<string, { vet?: boolean; staffGroomer?: boolean; DOCTOR?: boolean; STAFF_GROOMER?: boolean }>;
  @IsOptional() @IsBoolean() undo?: boolean;
}

export class DecideLeaveDto {
  @IsString() decision!: string;
}

export class UpdateBranchDto {
  @IsString() @MaxLength(60) phone!: string;
  @IsString() @MaxLength(200) hours!: string;
}

export class UpdateClinicProfileDto {
  @IsOptional() @IsString() @MaxLength(200) name?: string;
  @IsOptional() @IsString() @MaxLength(60) phone?: string;
  @IsOptional() @IsString() @MaxLength(300) address?: string;
  @IsOptional() @IsString() @MaxLength(200) hours?: string;
}

export class UpdateBookingPrefsDto {
  @IsOptional() @IsInt() @Min(5) @Max(240) slotMinutes?: number;
  @IsOptional() @IsInt() @Min(0) @Max(720) reminderLeadHours?: number;
}

export class UpdateLegacyNotificationDto {
  @IsIn(['bookingRequests', 'triageAlerts', 'pickupReady']) key!: string;
  @IsBoolean() value!: boolean;
}

export class UpdateOwnProfileDto {
  @IsOptional() @IsString() @MaxLength(120) name?: string;
  @IsOptional() @IsString() @MaxLength(200) email?: string;
  @IsOptional() @IsString() @MaxLength(60) phone?: string;
}

export class ChangePasswordDto {
  @IsString() currentPassword!: string;
  @IsString() @MaxLength(200) newPassword!: string;
}
