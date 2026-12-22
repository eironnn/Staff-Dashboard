import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import type { TriageCase } from '@prisma/client';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequireCapability } from '../auth/decorators/capability.decorator';
import {
  EscalateTriageDto,
  OverrideUrgencyDto,
  RecordVerdictDto,
} from './dto';
import { TriageService } from './triage.service';

/**
 * Triage is Admin/Doctor only — hidden for Staff & Groomer entirely
 * (triageConfirm/triageOverride, lib/access.ts). The service re-checks.
 * Literal `agreement` is declared before `:id`.
 */
@RequireCapability('triageConfirm')
@Controller('triage')
export class TriageController {
  constructor(private readonly triage: TriageService) {}

  @Get()
  list(
    @CurrentUser() actor: AuthenticatedUser,
    @Query('reviewStatus') reviewStatus?: string,
  ): Promise<TriageCase[]> {
    return this.triage.list(actor, reviewStatus);
  }

  @Get('agreement')
  agreement(@CurrentUser() actor: AuthenticatedUser) {
    return this.triage.agreement(actor);
  }

  @Get(':id')
  get(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<TriageCase> {
    return this.triage.get(actor, id);
  }

  @Post(':id/verdict')
  recordVerdict(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: RecordVerdictDto,
  ): Promise<TriageCase> {
    return this.triage.recordVerdict(actor, id, dto);
  }

  @RequireCapability('triageOverride')
  @Post(':id/override-urgency')
  overrideUrgency(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: OverrideUrgencyDto,
  ): Promise<TriageCase> {
    return this.triage.overrideUrgency(actor, id, dto);
  }

  @RequireCapability('triageOverride')
  @Post(':id/escalate')
  escalate(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: EscalateTriageDto,
  ): Promise<TriageCase> {
    return this.triage.escalate(actor, id, dto);
  }

  @Post(':id/undo-verdict')
  undoVerdict(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<TriageCase> {
    return this.triage.undoVerdict(actor, id);
  }
}
