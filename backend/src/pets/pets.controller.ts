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
import { Throttle } from '@nestjs/throttler';
import {
  AllergyFlagDto,
  LabResultDto,
  PrescriptionDto,
  TimelineEntryDto,
  VaccinationDto,
  VisitNoteDto,
  WeightEntryDto,
} from './dto';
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

  // Medical-record writes: same patientsMedicalEdit gate as visit
  // notes; creation throttled tighter than the global limit. Delete
  // is the Undo path of each create.

  @RequireCapability('patientsMedicalEdit')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post(':id/vaccinations')
  addVaccination(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: VaccinationDto,
  ) {
    return this.pets.addMedicalRecord(actor, id, 'vaccinations', dto);
  }

  @RequireCapability('patientsMedicalEdit')
  @Delete(':id/vaccinations/:recordId')
  deleteVaccination(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Param('recordId') recordId: string,
  ) {
    return this.pets.deleteMedicalRecord(actor, id, 'vaccinations', recordId);
  }

  @RequireCapability('patientsMedicalEdit')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post(':id/lab-results')
  addLabResult(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: LabResultDto,
  ) {
    return this.pets.addMedicalRecord(actor, id, 'lab-results', dto);
  }

  @RequireCapability('patientsMedicalEdit')
  @Delete(':id/lab-results/:recordId')
  deleteLabResult(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Param('recordId') recordId: string,
  ) {
    return this.pets.deleteMedicalRecord(actor, id, 'lab-results', recordId);
  }

  @RequireCapability('patientsMedicalEdit')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post(':id/prescriptions')
  addPrescription(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: PrescriptionDto,
  ) {
    return this.pets.addMedicalRecord(actor, id, 'prescriptions', dto);
  }

  @RequireCapability('patientsMedicalEdit')
  @Delete(':id/prescriptions/:recordId')
  deletePrescription(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Param('recordId') recordId: string,
  ) {
    return this.pets.deleteMedicalRecord(actor, id, 'prescriptions', recordId);
  }

  @RequireCapability('patientsMedicalEdit')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post(':id/weight-entries')
  addWeightEntry(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: WeightEntryDto,
  ) {
    return this.pets.addMedicalRecord(actor, id, 'weight-entries', dto);
  }

  @RequireCapability('patientsMedicalEdit')
  @Delete(':id/weight-entries/:recordId')
  deleteWeightEntry(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Param('recordId') recordId: string,
  ) {
    return this.pets.deleteMedicalRecord(actor, id, 'weight-entries', recordId);
  }

  @RequireCapability('patientsMedicalEdit')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post(':id/allergy-flags')
  addAllergyFlag(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: AllergyFlagDto,
  ) {
    return this.pets.addMedicalRecord(actor, id, 'allergy-flags', dto);
  }

  @RequireCapability('patientsMedicalEdit')
  @Delete(':id/allergy-flags/:recordId')
  deleteAllergyFlag(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Param('recordId') recordId: string,
  ) {
    return this.pets.deleteMedicalRecord(actor, id, 'allergy-flags', recordId);
  }

  @RequireCapability('patientsMedicalEdit')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post(':id/timeline-entries')
  addTimelineEntry(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: TimelineEntryDto,
  ) {
    return this.pets.addMedicalRecord(actor, id, 'timeline-entries', dto);
  }

  @RequireCapability('patientsMedicalEdit')
  @Delete(':id/timeline-entries/:recordId')
  deleteTimelineEntry(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Param('recordId') recordId: string,
  ) {
    return this.pets.deleteMedicalRecord(actor, id, 'timeline-entries', recordId);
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
