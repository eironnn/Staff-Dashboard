import {
  Body, Controller, Delete, Get, Param, Patch, Post, Put, Query,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { RequireCapability } from '../auth/decorators/capability.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AdminService } from './admin.service';
import {
  CreateLeaveRequestDto, DecideLeaveDto, InviteStaffDto, SavePermissionsDto,
  UpdateBookingPrefsDto, UpdateBranchDto, UpdateClinicalRoleDto,
  UpdateClinicProfileDto, UpdateLegacyNotificationDto,
  UpdateOwnProfileDto,
} from './dto';
import { SettingsService } from './settings.service';

/** Team management: locked admin-only capability (teamManage). */
@Controller('admin')
export class AdminController {
  constructor(
    private readonly admin: AdminService,
    private readonly settings: SettingsService,
  ) {}

  @RequireCapability('teamManage')
  @Post('staff/invite')
  invite(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: InviteStaffDto,
  ) { return this.admin.invite(actor, dto); }

  @RequireCapability('teamManage')
  @Post('staff/:id/resend-invite')
  resendInvite(
    @CurrentUser() actor: AuthenticatedUser, @Param('id') id: string,
  ) { return this.admin.resendInvite(actor, id); }

  @RequireCapability('teamManage')
  @Post('staff/:id/revoke-invite')
  revokeInvite(
    @CurrentUser() actor: AuthenticatedUser, @Param('id') id: string,
  ) { return this.admin.revokeInvite(actor, id); }

  @RequireCapability('teamManage')
  @Patch('staff/:id/clinical-role')
  updateClinicalRole(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateClinicalRoleDto,
  ) { return this.admin.updateClinicalRole(actor, id, dto.role); }

  @RequireCapability('rolesEditor')
  @Get('permissions')
  getPermissions() { return this.admin.getPermissions(); }

  @RequireCapability('rolesEditor')
  @Put('permissions')
  savePermissions(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: SavePermissionsDto,
  ) { return this.admin.savePermissions(actor, dto); }

  @RequireCapability('teamManage')
  @Get('leave-requests')
  listLeave() { return this.admin.listLeave(); }

  /** File your own leave request (member = caller, never client-sent). */
  @RequireCapability('myWork')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('leave-requests')
  createLeave(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateLeaveRequestDto,
  ) { return this.admin.createLeave(actor, dto); }

  /** Withdraw your own pending request (undo of create). */
  @RequireCapability('myWork')
  @Delete('leave-requests/:id')
  deleteLeave(
    @CurrentUser() actor: AuthenticatedUser, @Param('id') id: string,
  ) { return this.admin.deleteLeave(actor, id); }

  @RequireCapability('teamManage')
  @Post('leave-requests/:id/decide')
  decideLeave(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: DecideLeaveDto,
  ) { return this.admin.decideLeave(actor, id, dto.decision); }

  @RequireCapability('teamManage')
  @Post('leave-requests/:id/restore')
  restoreLeave(
    @CurrentUser() actor: AuthenticatedUser, @Param('id') id: string,
  ) { return this.admin.restoreLeave(actor, id); }

  @RequireCapability('auditLog')
  @Get('audit-log')
  listAudit(
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
    @Query('actorId') actorId?: string,
    @Query('action') action?: string,
    @Query('target') target?: string,
  ) {
    return this.admin.listAudit({
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
      actorId, action, target,
    });
  }

  @RequireCapability('analytics')
  @Get('feedback')
  listFeedback() { return this.admin.listFeedback(); }

  @Get('branches')
  listBranches() { return this.admin.listBranches(); }

  @RequireCapability('settingsClinic')
  @Patch('branches/:id')
  updateBranch(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateBranchDto,
  ) { return this.admin.updateBranch(actor, id, dto); }

  @RequireCapability('settingsClinic')
  @Post('branches/:id/restore')
  restoreBranch(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateBranchDto,
  ) { return this.admin.updateBranch(actor, id, dto, true); }

  // ------------------------------------------------------------ settings

  @Get('settings')
  getSettings() { return this.settings.get(); }

  @RequireCapability('settingsClinic')
  @Patch('settings/clinic')
  updateClinicProfile(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: UpdateClinicProfileDto,
  ) { return this.settings.updateClinicProfile(actor, dto); }

  @RequireCapability('settingsClinic')
  @Patch('settings/booking')
  updateBookingPrefs(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: UpdateBookingPrefsDto,
  ) { return this.settings.updateBookingPrefs(actor, dto); }

  @RequireCapability('settingsClinic')
  @Patch('settings/notifications')
  updateLegacyNotification(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: UpdateLegacyNotificationDto,
  ) { return this.settings.updateLegacyNotification(actor, dto); }

  @RequireCapability('settingsSelf')
  @Get('settings/profile')
  getOwnProfile(@CurrentUser() actor: AuthenticatedUser) {
    return this.settings.getOwnProfile(actor);
  }

  @RequireCapability('settingsSelf')
  @Patch('settings/profile')
  updateOwnProfile(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: UpdateOwnProfileDto,
  ) { return this.settings.updateOwnProfile(actor, dto); }
}
