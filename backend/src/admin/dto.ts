import {
  IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, Matches, Max,
  MaxLength, Min, MinLength,
} from 'class-validator';

export class InviteStaffDto {
  @IsString() @MaxLength(120) name!: string;
  @IsString() @MaxLength(200) email!: string;
  /** Frontend access role: 'vet' | 'staffGroomer' (never admin/superAdmin).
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

/**
 * Create own leave / shift-swap request. The member is always the
 * authenticated caller — no memberId is accepted (whitelist), so a
 * request can never be filed for someone else.
 */
export class CreateLeaveRequestDto {
  @IsIn(['leave', 'shiftSwap', 'LEAVE', 'SHIFT_SWAP'])
  kind!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Enter a valid start date.' })
  startDate!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Enter a valid end date.' })
  endDate!: string;

  @IsString() @MinLength(1) @MaxLength(500)
  reason!: string;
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
  /** Appearance preference (Slice C theme sync), own account only. */
  @IsOptional()
  @IsIn(['system', 'light', 'dark', 'SYSTEM', 'LIGHT', 'DARK'])
  appearance?: string;
}

export class ChangePasswordDto {
  @IsString() currentPassword!: string;
  @IsString() @MaxLength(200) newPassword!: string;
}
