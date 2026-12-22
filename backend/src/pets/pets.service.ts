import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { assertCapability } from '../access/capabilities';
import type { Pet, VisitNote } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { PrismaService } from '../prisma/prisma.service';
import type { VisitNoteDto } from './dto';

/**
 * Patients — reads for all roles (patients capability); medical-note
 * writes are Admin/Doctor only (patientsMedicalEdit capability,
 * lib/access.ts), enforced here as well as by the route role guard.
 * Vaccinations, labs, prescriptions, weight history, allergy flags and
 * timeline are model + aggregate-read only: the frontend has no write
 * actions for them in Phase 1.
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
