import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import type { Pet, VisitNote } from '@prisma/client';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequireCapability } from '../auth/decorators/capability.decorator';
import { VisitNoteDto } from './dto';
import { PetsService } from './pets.service';

/**
 * Reads: all three roles (patients capability). Visit-note writes:
 * Admin/Doctor only (patientsMedicalEdit), also enforced in the service.
 */
@RequireCapability('patients')
@Controller('pets')
export class PetsController {
  constructor(private readonly pets: PetsService) {}

  @Get()
  list(): Promise<Pet[]> {
    return this.pets.list();
  }

  @Get(':id')
  get(@Param('id') id: string): Promise<Pet> {
    return this.pets.get(id);
  }

  /** Full patient record aggregate (visits, vaccinations, labs, …). */
  @Get(':id/record')
  record(@Param('id') id: string) {
    return this.pets.record(id);
  }

  @RequireCapability('patientsMedicalEdit')
  @Post(':id/visit-notes')
  addVisitNote(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: VisitNoteDto,
  ): Promise<VisitNote> {
    return this.pets.addVisitNote(actor, id, dto);
  }

  @RequireCapability('patientsMedicalEdit')
  @Patch(':id/visit-notes/:noteId')
  updateVisitNote(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Param('noteId') noteId: string,
    @Body() dto: VisitNoteDto,
  ): Promise<VisitNote> {
    return this.pets.updateVisitNote(actor, id, noteId, dto);
  }

  @RequireCapability('patientsMedicalEdit')
  @Delete(':id/visit-notes/:noteId')
  deleteVisitNote(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Param('noteId') noteId: string,
  ): Promise<{ ok: true; note: VisitNote }> {
    return this.pets.deleteVisitNote(actor, id, noteId);
  }
}
