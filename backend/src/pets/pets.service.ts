import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { assertCapability } from '../access/capabilities';
import type { Pet, VisitNote } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { PrismaService } from '../prisma/prisma.service';
import type {
  AllergyFlagDto,
  LabResultDto,
  PrescriptionDto,
  TimelineEntryDto,
  VaccinationDto,
  VisitNoteDto,
  WeightEntryDto,
} from './dto';

export type MedicalRecordKind =
  | 'vaccinations'
  | 'lab-results'
  | 'prescriptions'
  | 'weight-entries'
  | 'allergy-flags'
  | 'timeline-entries';

export type MedicalRecordInput =
  | VaccinationDto
  | LabResultDto
  | PrescriptionDto
  | WeightEntryDto
  | AllergyFlagDto
  | TimelineEntryDto;

const MEDICAL_LABEL: Record<MedicalRecordKind, string> = {
  vaccinations: 'vaccination',
  'lab-results': 'lab result',
  prescriptions: 'prescription',
  'weight-entries': 'weight entry',
  'allergy-flags': 'allergy flag',
  'timeline-entries': 'timeline entry',
};

/**
 * Patients — reads for all roles (patients capability); medical-note
 * writes are Admin/Doctor only (patientsMedicalEdit capability,
 * lib/access.ts), enforced here as well as by the route role guard.
 * The same gate covers the medical-record writes (vaccinations, labs,
 * prescriptions, weight entries, allergy flags, timeline entries);
 * delete is the Undo path of each create. Rows surface through the
 * record aggregate / bootstrap hydration after revalidation.
 */
@Injectable()
export class PetsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  list(): Promise<Pet[]> {
    return this.prisma.pet.findMany({
      orderBy: { name: 'asc' },
      include: { owner: { select: { id: true, name: true } } },
    }) as Promise<Pet[]>;
  }

  async get(id: string): Promise<Pet> {
    const pet = await this.prisma.pet.findUnique({ where: { id } });
    if (!pet) throw new NotFoundException('Pet not found.');
    return pet;
  }

  /**
   * Full patient record aggregate, shaped like the frontend Pet plus its
   * owner: visits newest first, weight history oldest first (chart
   * order), everything else as the profile page displays it.
   */
  async record(id: string) {
    const pet = await this.prisma.pet.findUnique({
      where: { id },
      include: {
        owner: true,
        visits: { orderBy: [{ date: 'desc' }, { createdAt: 'desc' }] },
        vaccinations: { orderBy: { dueDate: 'asc' } },
        labResults: { orderBy: { date: 'desc' } },
        prescriptions: { orderBy: { date: 'desc' } },
        weightHistory: { orderBy: { date: 'asc' } },
        allergyFlags: { orderBy: { allergen: 'asc' } },
        timeline: { orderBy: { date: 'desc' } },
        reminders: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!pet) throw new NotFoundException('Pet not found.');
    return pet;
  }

  /** Add a SOAP visit note. Admin/Doctor only; authored by the caller. */
  async addVisitNote(
    actor: AuthenticatedUser,
    petId: string,
    dto: VisitNoteDto,
  ): Promise<VisitNote> {
    await await this.assertMedicalEdit(actor);
    const pet = await this.mustFindPet(petId);
    const data = this.visitNoteData(actor, dto);
    const note = await this.prisma.visitNote.create({
      data: { petId, authorId: actor.id, ...data },
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Added visit note',
      target: `${pet.name} · ${note.id}`,
      detail: `Visit note for ${pet.name} (${data.date}) saved by ${actor.name}.`,
    });
    return note;
  }

  /**
   * Edit a visit note. Admin/Doctor only. The caller keeps the previous
   * note for Undo (frontend pattern: undo re-applies the prior input).
   */
  async updateVisitNote(
    actor: AuthenticatedUser,
    petId: string,
    noteId: string,
    dto: VisitNoteDto,
  ): Promise<VisitNote> {
    await await this.assertMedicalEdit(actor);
    const pet = await this.mustFindPet(petId);
    await this.mustFindNote(petId, noteId);
    const data = this.visitNoteData(actor, dto);
    const note = await this.prisma.visitNote.update({
      where: { id: noteId },
      data,
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Updated visit note',
      target: `${pet.name} · ${noteId}`,
      detail: `Visit note for ${pet.name} (${data.date}) updated by ${actor.name}.`,
    });
    return note;
  }

  /**
   * Delete a visit note (the Undo path of add). Admin/Doctor only.
   * Returns the deleted snapshot.
   */
  async deleteVisitNote(
    actor: AuthenticatedUser,
    petId: string,
    noteId: string,
  ): Promise<{ ok: true; note: VisitNote }> {
    await await this.assertMedicalEdit(actor);
    const pet = await this.mustFindPet(petId);
    const existing = await this.mustFindNote(petId, noteId);
    await this.prisma.visitNote.delete({ where: { id: noteId } });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Deleted visit note',
      target: `${pet.name} · ${noteId}`,
      detail: `Visit note for ${pet.name} (${existing.date}) deleted by ${actor.name}.`,
    });
    return { ok: true, note: existing };
  }

  /**
   * Create one medical-record row for a pet. Admin/Doctor only
   * (patientsMedicalEdit, same as visit notes). Per-kind validation
   * mirrors the DTO bounds; enum inputs accept the frontend lowercase
   * spellings. Weight entries are one-per-day (unique in schema) and
   * move pet.weightKg when they are the latest weigh-in; duplicate
   * allergy allergens are refused case-insensitively.
   */
  async addMedicalRecord(
    actor: AuthenticatedUser,
    petId: string,
    kind: MedicalRecordKind,
    dto: MedicalRecordInput,
  ) {
    await this.assertMedicalEdit(actor);
    const pet = await this.mustFindPet(petId);
    const data = await this.medicalData(actor, petId, kind, dto);
    const delegate = this.medicalDelegate(kind);
    const created = await delegate.create({ data: { petId, ...data } });
    if (kind === 'weight-entries') {
      const entry = data as { date: string; kg: number };
      const later = await this.prisma.weightEntry.findFirst({
        where: { petId, date: { gt: entry.date } },
        select: { id: true },
      });
      if (!later) {
        await this.prisma.pet.update({
          where: { id: petId },
          data: { weightKg: entry.kg },
        });
      }
    }
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: `Added ${MEDICAL_LABEL[kind]}`,
      target: `${pet.name} · ${created.id}`,
      detail: `${MEDICAL_LABEL[kind]} for ${pet.name} saved by ${actor.name}.`,
    });
    return created;
  }

  /** Delete one medical-record row (Undo of create). The row must
   *  belong to this pet — another pet's row is not found (IDOR). */
  async deleteMedicalRecord(
    actor: AuthenticatedUser,
    petId: string,
    kind: MedicalRecordKind,
    recordId: string,
  ) {
    await this.assertMedicalEdit(actor);
    const pet = await this.mustFindPet(petId);
    const delegate = this.medicalDelegate(kind);
    const existing = await delegate.findUnique({ where: { id: recordId } });
    if (!existing || existing.petId !== petId) {
      throw new NotFoundException(`That ${MEDICAL_LABEL[kind]} is gone.`);
    }
    await delegate.delete({ where: { id: recordId } });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: `Deleted ${MEDICAL_LABEL[kind]}`,
      target: `${pet.name} · ${recordId}`,
      detail: `${MEDICAL_LABEL[kind]} for ${pet.name} deleted by ${actor.name}.`,
    });
    return { ok: true as const, record: existing };
  }

  /** Prisma delegate per kind, narrowed to the calls used here. */
  private medicalDelegate(kind: MedicalRecordKind) {
    const delegates = {
      vaccinations: this.prisma.vaccination,
      'lab-results': this.prisma.labResult,
      prescriptions: this.prisma.prescription,
      'weight-entries': this.prisma.weightEntry,
      'allergy-flags': this.prisma.allergyFlag,
      'timeline-entries': this.prisma.timelineEntry,
    } as const;
    return delegates[kind] as unknown as {
      create: (args: { data: Record<string, unknown> }) => Promise<{
        id: string;
      }>;
      findUnique: (args: {
        where: { id: string };
      }) => Promise<{ id: string; petId: string } | null>;
      delete: (args: { where: { id: string } }) => Promise<unknown>;
    };
  }

  private async medicalData(
    actor: AuthenticatedUser,
    petId: string,
    kind: MedicalRecordKind,
    dto: MedicalRecordInput,
  ): Promise<Record<string, unknown>> {
    const date = (value: string, label: string) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        throw new BadRequestException(`Enter a valid ${label}.`);
      }
      return value;
    };
    const text = (value: string, label: string) => {
      const trimmed = value.trim();
      if (!trimmed) throw new BadRequestException(`Enter the ${label}.`);
      return trimmed;
    };
    switch (kind) {
      case 'vaccinations': {
        const d = dto as VaccinationDto;
        const dateGiven = date(d.dateGiven, 'date given');
        const dueDate = date(d.dueDate, 'due date');
        if (dueDate < dateGiven) {
          throw new BadRequestException(
            'The due date cannot be before the date given.',
          );
        }
        return { name: text(d.name, 'vaccine name'), dateGiven, dueDate };
      }
      case 'lab-results': {
        const d = dto as LabResultDto;
        const flag = d.flag.toUpperCase();
        if (flag !== 'NORMAL' && flag !== 'ABNORMAL') {
          throw new BadRequestException('Pick normal or abnormal.');
        }
        return {
          name: text(d.name, 'test name'),
          date: date(d.date, 'lab date'),
          result: text(d.result, 'result'),
          flag,
        };
      }
      case 'prescriptions': {
        const d = dto as PrescriptionDto;
        return {
          medication: text(d.medication, 'medication'),
          dosage: text(d.dosage, 'dosage'),
          instructions: text(d.instructions, 'instructions'),
          date: date(d.date, 'prescription date'),
        };
      }
      case 'weight-entries': {
        const d = dto as WeightEntryDto;
        const entryDate = date(d.date, 'weigh-in date');
        if (!Number.isFinite(d.kg) || d.kg < 0.01 || d.kg > 500) {
          throw new BadRequestException(
            'Enter a weight between 0.01 and 500 kg.',
          );
        }
        const clash = await this.prisma.weightEntry.findFirst({
          where: { petId, date: entryDate },
          select: { id: true },
        });
        if (clash) {
          throw new ConflictException(
            'A weight entry already exists for that date.',
          );
        }
        return { date: entryDate, kg: Math.round(d.kg * 100) / 100 };
      }
      case 'allergy-flags': {
        const d = dto as AllergyFlagDto;
        const allergen = text(d.allergen, 'allergen');
        const severity = d.severity.toUpperCase();
        if (!['MILD', 'MODERATE', 'SEVERE'].includes(severity)) {
          throw new BadRequestException('Pick a severity.');
        }
        const existing = await this.prisma.allergyFlag.findMany({
          where: { petId },
          select: { allergen: true },
        });
        if (
          existing.some(
            (f) => f.allergen.toLowerCase() === allergen.toLowerCase(),
          )
        ) {
          throw new ConflictException(
            `${allergen} is already flagged for this pet.`,
          );
        }
        return { allergen, severity, note: (d.note ?? '').trim() };
      }
      case 'timeline-entries': {
        const d = dto as TimelineEntryDto;
        return {
          date: date(d.date, 'timeline date'),
          title: text(d.title, 'title'),
          detail: text(d.detail, 'detail'),
          // Author derives from the caller; admin records as VET
          // (the enum has no admin value).
          role: actor.clinicalRole ?? 'VET',
          staffName: actor.name,
        };
      }
    }
  }

  private async assertMedicalEdit(actor: AuthenticatedUser): Promise<void> {
    await assertCapability(this.prisma, actor, 'patientsMedicalEdit', 'Only the vet or admin can edit medical notes.');
  }

  private async mustFindPet(petId: string): Promise<Pet> {
    const pet = await this.prisma.pet.findUnique({ where: { id: petId } });
    if (!pet) throw new NotFoundException(`Unknown pet ${petId}.`);
    return pet;
  }

  private async mustFindNote(
    petId: string,
    noteId: string,
  ): Promise<VisitNote> {
    const note = await this.prisma.visitNote.findUnique({
      where: { id: noteId },
    });
    if (!note || note.petId !== petId) {
      throw new NotFoundException('That visit note is gone.');
    }
    return note;
  }

  /** Validation + trimming mirroring the frontend validateVisitNote. */
  private visitNoteData(actor: AuthenticatedUser, dto: VisitNoteDto) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dto.date)) {
      throw new BadRequestException('Enter a valid visit date.');
    }
    const vet = (dto.vet ?? '').trim() || actor.name;
    const subjective = dto.subjective.trim();
    const assessment = dto.assessment.trim();
    const plan = dto.plan.trim();
    if (!subjective) {
      throw new BadRequestException('Enter the subjective note.');
    }
    if (!assessment) throw new BadRequestException('Enter the assessment.');
    if (!plan) throw new BadRequestException('Enter the plan.');
    return {
      date: dto.date,
      vet,
      subjective,
      objective: (dto.objective ?? '').trim(),
      assessment,
      plan,
      dischargeInstructions: (dto.dischargeInstructions ?? '').trim(),
      consentSigned: dto.consentSigned === true,
    };
  }
}
