import {
  Body, Controller, Delete, Get, Param, Patch, Post,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { RequireCapability } from '../auth/decorators/capability.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { CreateServiceDto, UpdateServiceDto } from './dto';
import { ServicesService } from './services.service';

/**
 * Services catalog. Reads are authenticated all-role (admin also sees
 * inactive rows for the catalog manager). Writes are admin-only:
 * settingsClinic is a locked admin-only capability, so roles-editor
 * overrides can never grant them to clinical roles. The service
 * re-checks the capability as defense in depth.
 */
@Controller('services')
export class ServicesController {
  constructor(private readonly services: ServicesService) {}

  @Get()
  list(@CurrentUser() actor: AuthenticatedUser) {
    return this.services.list(actor);
  }

  @RequireCapability('settingsClinic')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post()
  create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateServiceDto,
  ) {
    return this.services.create(actor, dto);
  }

  @RequireCapability('settingsClinic')
  @Patch(':id')
  update(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateServiceDto,
  ) {
    return this.services.update(actor, id, dto);
  }

  /** Deactivate (soft delete; undo via PATCH { active: true }). */
  @RequireCapability('settingsClinic')
  @Delete(':id')
  deactivate(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.services.deactivate(actor, id);
  }
}
