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
import { Roles } from '../auth/decorators/roles.decorator';
import { VisitNoteDto } from './dto';
import { PetsService } from './pets.service';

/**
 * Reads: all three roles (patients capability). Visit-note writes:
 * Admin/Doctor only (patientsMedicalEdit), also enforced in the service.
 */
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

  @Roles('ADMIN', 'DOCTOR')
  @Post(':id/visit-notes')
  addVisitNote(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: VisitNoteDto,
  ): Promise<VisitNote> {
    return this.pets.addVisitNote(actor, id, dto);
  }

  @Roles('ADMIN', 'DOCTOR')
  @Patch(':id/visit-notes/:noteId')
  updateVisitNote(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Param('noteId') noteId: string,
    @Body() dto: VisitNoteDto,
  ): Promise<VisitNote> {
    return this.pets.updateVisitNote(actor, id, noteId, dto);
  }

  @Roles('ADMIN', 'DOCTOR')
  @Delete(':id/visit-notes/:noteId')
  deleteVisitNote(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Param('noteId') noteId: string,
  ): Promise<{ ok: true; note: VisitNote }> {
    return this.pets.deleteVisitNote(actor, id, noteId);
  }
}
