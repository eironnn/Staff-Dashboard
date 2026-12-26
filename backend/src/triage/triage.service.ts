import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { assertCapability } from '../access/capabilities';
import type { TriageCase, TriageRoute, TriageUrgency } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { NotificationsService } from '../comms/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { serviceKindForRole, wholePesosPrice } from '../services/catalog';
import type {
  CreateTriageCaseDto,
  EscalateTriageDto,
  OverrideUrgencyDto,
  RecordVerdictDto,
} from './dto';

const URGENCY_RANK: Record<TriageUrgency, number> = {
  URGENT: 0,
  HIGH: 1,
  MODERATE: 2,
  LOW: 3,
};

function isUrgent(urgency: TriageUrgency): boolean {
  return urgency === 'HIGH' || urgency === 'URGENT';
}

/**
 * Default AI-suggestion fields when staff create a case without entering
 * the app/AI suggestion. Suggestion only — no live model runs here and
 * the recorded verdict remains the authority.
 */
const DEFAULT_SUGGESTION: Record<
  TriageUrgency,
  { recommendation: string; route: TriageRoute }
> = {
  LOW: {
    recommendation:
      'Monitor at home and watch for changes — book a visit if it worsens.',
    route: 'HOME_CARE',
  },
  MODERATE: {
    recommendation: 'Chat with the clinic so the team can advise on next steps.',
    route: 'CHAT',
  },
  HIGH: {
    recommendation: 'Book a visit at the clinic — a vet should take a look.',
    route: 'BOOK',
  },
  URGENT: {
    recommendation: 'Call the clinic now — this needs urgent attention.',
    route: 'EMERGENCY',
  },
};

const PET_INCLUDE = {
  pet: {
    select: {
      id: true,
      name: true,
      petCode: true,
      species: true,
      breed: true,
      ownerId: true,
      ownerName: true,
      owner: { select: { id: true, name: true, phone: true, email: true } },
    },
  },
  verdictBy: { select: { id: true, name: true, role: true } },
} as const;

/** Tomorrow 10:00 Asia/Manila as a UTC instant (frontend tomorrowAtTen). */
export function tomorrowAtTenManila(now: Date = new Date()): Date {
  const manila = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  const [y, m, d] = manila.split('-').map(Number);
  // 10:00 +08:00 tomorrow == 02:00 UTC tomorrow (Manila has no DST).
  return new Date(Date.UTC(y, m - 1, d + 1, 2, 0, 0));
}

/**
 * Triage review queue — parity with the frontend recordVerdict /
 * overrideUrgency / escalateTriage / undoTriageVerdict actions and
 * getTriageQueue / sortTriageQueue / getTriageAgreement reads.
 *
 * AI output is a suggestion only; the recorded verdict is the authority.
 * Triage is Admin/Doctor only: the triageConfirm/triageOverride
 * capabilities are false for Staff & Groomer (lib/access.ts, Joanne
 * 2026-10-17), enforced here as well as by the route role guard.
 * A case is reviewed exactly once; undo returns it to the queue,
 * restores the pre-verdict urgency, and removes any escalation booking.
 */
@Injectable()
export class TriageService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Queue order: unreviewed by urgency, then reviewed newest-verdict first. */
  async list(
    actor: AuthenticatedUser,
    reviewStatus?: string,
  ): Promise<TriageCase[]> {
    await this.assertTriage(actor);
    if (
      reviewStatus !== undefined &&
      reviewStatus !== 'NEW' &&
      reviewStatus !== 'REVIEWED'
    ) {
      throw new BadRequestException(
        'reviewStatus must be NEW or REVIEWED.',
      );
    }
    const cases = await this.prisma.triageCase.findMany({
      where: reviewStatus
        ? { reviewStatus: reviewStatus as 'NEW' | 'REVIEWED' }
        : undefined,
      orderBy: { createdAt: 'asc' },
      include: PET_INCLUDE,
    });
    return this.sortQueue(cases) as TriageCase[];
  }

  async get(actor: AuthenticatedUser, id: string): Promise<TriageCase> {
    await this.assertTriage(actor);
    const triageCase = await this.prisma.triageCase.findUnique({
      where: { id },
      include: PET_INCLUDE,
    });
    if (!triageCase) throw new NotFoundException(`Unknown triage case ${id}`);
    return triageCase as TriageCase;
  }

  /** AI-vs-vet agreement (frontend getTriageAgreement). */
  async agreement(actor: AuthenticatedUser): Promise<{
    reviewed: number;
    confirmed: number;
    rate: number;
  }> {
    await this.assertTriage(actor);
    const reviewed = await this.prisma.triageCase.findMany({
      where: { reviewStatus: 'REVIEWED' },
      select: { verdict: true },
    });
    const confirmed = reviewed.filter((t) => t.verdict === 'CONFIRMED').length;
    return {
      reviewed: reviewed.length,
      confirmed,
      rate:
        reviewed.length > 0
          ? Math.round((confirmed / reviewed.length) * 100)
          : 0,
    };
  }

  /**
   * Create a case from a staff-entered report (walk-in / phone / app
   * submission transcribed by staff). Admin/Doctor only
   * (triageConfirm). The pet must exist — the client is reached
   * through pet.owner, never a client-supplied owner id. New cases
   * start unreviewed; suggestion fields default server-side.
   */
  async create(
    actor: AuthenticatedUser,
    dto: CreateTriageCaseDto,
  ): Promise<TriageCase> {
    await this.assertTriage(actor);
    const summary = dto.summary.trim();
    if (!summary) {
      throw new BadRequestException('Describe the symptoms first.');
    }
    const pet = await this.prisma.pet.findUnique({
      where: { id: dto.petId },
      select: { id: true, name: true },
    });
    if (!pet) throw new NotFoundException(`Unknown pet ${dto.petId}.`);
    const fallback = DEFAULT_SUGGESTION[dto.urgency];
    const created = await this.prisma.triageCase.create({
      data: {
        petId: pet.id,
        summary,
        urgency: dto.urgency,
        recommendation: dto.recommendation?.trim() || fallback.recommendation,
        route: dto.route ?? fallback.route,
        reviewStatus: 'NEW',
      },
      include: PET_INCLUDE,
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Created triage case',
      target: `${created.id} · ${summary}`,
      detail:
        `Triage case for ${pet.name} (${dto.urgency.toLowerCase()} urgency) ` +
        `created by ${actor.name}; suggestion only, awaiting verdict.`,
    });
    await this.notifications.emitSafe({
      kind: 'TRIAGE',
      title: isUrgent(dto.urgency)
        ? 'Urgent triage case awaiting review'
        : 'Triage case awaiting review',
      body:
        `${pet.name} — ${summary} (${dto.urgency.toLowerCase()} urgency), ` +
        `added by ${actor.name}.`,
      href: '/triage',
      urgent: isUrgent(dto.urgency),
      actorId: actor.id,
      sourceRef: `triage:${created.id}`,
      event: 'triage-awaiting-review',
      dedupeKey: `triage:awaiting-review:${created.id}`,
      gate: 'triageAlerts',
    });
    return created as TriageCase;
  }

  /**
   * Delete an unreviewed case — the Undo path of create. A reviewed
   * case is part of the clinical record and is refused (reopen it via
   * undoVerdict instead, which still keeps the case).
   */
  async deleteCase(
    actor: AuthenticatedUser,
    id: string,
  ): Promise<{ ok: true; id: string }> {
    await this.assertTriage(actor);
    const triageCase = await this.mustFind(id);
    if (triageCase.reviewStatus === 'REVIEWED') {
      throw new ConflictException(
        `Triage case ${id} was already reviewed and cannot be deleted.`,
      );
    }
    await this.prisma.triageCase.delete({ where: { id } });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Deleted triage case',
      target: `${id} · ${triageCase.summary}`,
      detail: `Unreviewed triage case deleted by ${actor.name} (undo of create).`,
    });
    await this.notifications.retractSafe({
      dedupeKey: `triage:awaiting-review:${id}`,
    });
    return { ok: true, id };
  }

  /** Record a verdict. Reviewing an already-reviewed case is refused. */
  async recordVerdict(
    actor: AuthenticatedUser,
    id: string,
    dto: RecordVerdictDto,
  ): Promise<TriageCase> {
    await this.assertTriage(actor);
    const triageCase = await this.mustFind(id);
    this.assertUnreviewed(triageCase);
    const updated = await this.prisma.triageCase.update({
      where: { id },
      data: {
        reviewStatus: 'REVIEWED',
        verdict: dto.verdict,
        verdictById: actor.id,
        verdictNote: (dto.note ?? '').trim(),
        verdictAt: new Date(),
        previousUrgency: triageCase.urgency,
      },
      include: PET_INCLUDE,
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Reviewed triage',
      target: `${id} · ${triageCase.summary}`,
      detail: `Verdict ${dto.verdict.toLowerCase()} recorded by ${actor.name}.`,
    });
    await this.notifyReviewed(actor, triageCase, {
      event: 'triage-verdict',
      title: 'Triage verdict recorded',
      body:
        `${triageCase.summary} — verdict ${dto.verdict.toLowerCase()} ` +
        `by ${actor.name}, ${triageCase.urgency.toLowerCase()} urgency.`,
      urgent: isUrgent(triageCase.urgency),
    });
    return updated as TriageCase;
  }

  /** Override urgency; records an ADJUSTED verdict. Note is required. */
  async overrideUrgency(
    actor: AuthenticatedUser,
    id: string,
    dto: OverrideUrgencyDto,
  ): Promise<TriageCase> {
    await this.assertTriage(actor, 'triageOverride');
    const triageCase = await this.mustFind(id);
    this.assertUnreviewed(triageCase);
    const note = (dto.note ?? '').trim();
    if (!note) {
      throw new BadRequestException(
        'Add a note so the clinic team knows why.',
      );
    }
    const updated = await this.prisma.triageCase.update({
      where: { id },
      data: {
        urgency: dto.urgency,
        previousUrgency: triageCase.urgency,
        reviewStatus: 'REVIEWED',
        verdict: 'ADJUSTED',
        verdictById: actor.id,
        verdictNote: note,
        verdictAt: new Date(),
      },
      include: PET_INCLUDE,
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Reviewed triage',
      target: `${id} · ${triageCase.summary}`,
      detail: `Urgency overridden ${triageCase.urgency.toLowerCase()} → ${dto.urgency.toLowerCase()} by ${actor.name}: ${note}`,
    });
    await this.notifyReviewed(actor, triageCase, {
      event: 'triage-override',
      title: isUrgent(dto.urgency)
        ? 'Urgent triage case: urgency overridden'
        : 'Triage urgency overridden',
      body:
        `${triageCase.summary} — urgency ${triageCase.urgency.toLowerCase()} ` +
        `→ ${dto.urgency.toLowerCase()} by ${actor.name}. ${note}`,
      urgent: isUrgent(dto.urgency),
    });
    return updated as TriageCase;
  }

  /**
   * Escalate: 'booking' creates a request-pending Vet Consultation for
   * tomorrow 10:00 assigned to the vet, with name/kind/duration/price
   * derived from the active sv1 catalog row (frontend escalateTriage
   * used the sv1 seed constants; the catalog is now the authority, so a
   * catalog price/duration change flows through). 'callback' records
   * the verdict only. Both record an ADJUSTED verdict.
   */
  async escalate(
    actor: AuthenticatedUser,
    id: string,
    dto: EscalateTriageDto,
  ): Promise<TriageCase> {
    await this.assertTriage(actor, 'triageOverride');
    const triageCase = await this.mustFind(id);
    this.assertUnreviewed(triageCase);
    const note = (dto.note ?? '').trim();

    let escalationAppointmentId: string | null = null;
    let escalationStart: Date | null = null;
    let escalationServiceName = '';
    if (dto.kind === 'booking') {
      const vet =
        actor.role === 'DOCTOR'
          ? { id: actor.id }
          : await this.prisma.user.findFirst({
              where: {
                role: 'DOCTOR',
                clinicalRole: 'VET',
                status: 'ACTIVE',
              },
              orderBy: { createdAt: 'asc' },
              select: { id: true },
            });
      if (!vet) {
        throw new BadRequestException(
          'No active vet is available for the escalation booking.',
        );
      }
      const service = await this.prisma.service.findUnique({
        where: { id: 'sv1' },
      });
      if (!service || !service.active) {
        throw new BadRequestException(
          'The Vet Consultation service (sv1) is not available in the catalog.',
        );
      }
      const appointment = await this.prisma.appointment.create({
        data: {
          petId: triageCase.petId,
          serviceId: service.id,
          serviceName: service.name,
          serviceKind: serviceKindForRole(service.role),
          staffId: vet.id,
          start: tomorrowAtTenManila(),
          durationMinutes: service.durationMinutes,
          status: 'REQUEST_PENDING',
          price: wholePesosPrice(service),
          sickPet: true,
          triageSummary: triageCase.summary,
        },
      });
      escalationAppointmentId = appointment.id;
      escalationStart = appointment.start;
      escalationServiceName = appointment.serviceName;
    }

    const updated = await this.prisma.triageCase.update({
      where: { id },
      data: {
        reviewStatus: 'REVIEWED',
        verdict: 'ADJUSTED',
        verdictById: actor.id,
        verdictNote:
          dto.kind === 'booking'
            ? `Escalated to booking. ${note}`
            : `Callback requested. ${note}`,
        verdictAt: new Date(),
        previousUrgency: triageCase.urgency,
        escalationAppointmentId,
      },
      include: PET_INCLUDE,
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Reviewed triage',
      target: `${id} · ${triageCase.summary}`,
      detail:
        dto.kind === 'booking'
          ? `Escalated to booking ${escalationAppointmentId} by ${actor.name}.`
          : `Callback requested by ${actor.name}.`,
    });
    await this.notifyReviewed(actor, triageCase, {
      event:
        dto.kind === 'booking' ? 'triage-escalate-booking' : 'triage-escalate-callback',
      title:
        dto.kind === 'booking'
          ? 'Triage case escalated to booking'
          : 'Triage callback requested',
      body:
        `${triageCase.summary} — ` +
        (dto.kind === 'booking'
          ? `escalated to a booking by ${actor.name}.`
          : `callback requested by ${actor.name}.`) +
        (note ? ` ${note}` : ''),
      urgent: isUrgent(triageCase.urgency),
    });
    if (dto.kind === 'booking' && escalationAppointmentId) {
      // Same dedupeKey the appointments create path uses, so an
      // escalation booking never double-notifies as a booking request.
      await this.notifications.emitSafe({
        kind: 'BOOKING',
        title: 'Booking request needs a decision',
        body:
          `${escalationServiceName} from triage escalation` +
          (escalationStart
            ? `, ${escalationStart.toISOString().slice(0, 10)}`
            : '') +
          `. ${triageCase.summary}`,
        href: '/bookings',
        actorId: actor.id,
        recipientRole: 'DOCTOR',
        sourceRef: `appointment:${escalationAppointmentId}`,
        event: 'booking-request',
        dedupeKey: `booking:needs-decision:${escalationAppointmentId}`,
        gate: 'bookingRequests',
      });
    }
    return updated as TriageCase;
  }

  /**
   * Undo a verdict: back to the unreviewed queue, pre-verdict urgency
   * restored, and the escalation booking (only that one) removed.
   * Returns the restored case, like the frontend action.
   */
  async undoVerdict(
    actor: AuthenticatedUser,
    id: string,
  ): Promise<TriageCase> {
    await this.assertTriage(actor);
    const triageCase = await this.mustFind(id);
    if (triageCase.reviewStatus !== 'REVIEWED') {
      throw new ConflictException(`Nothing to undo for triage case ${id}`);
    }
    if (triageCase.escalationAppointmentId) {
      const appointment = await this.prisma.appointment.findUnique({
        where: { id: triageCase.escalationAppointmentId },
      });
      if (appointment) {
        await this.prisma.appointment.delete({
          where: { id: appointment.id },
        });
      }
    }
    const updated = await this.prisma.triageCase.update({
      where: { id },
      data: {
        reviewStatus: 'NEW',
        verdict: null,
        verdictById: null,
        verdictNote: null,
        verdictAt: null,
        urgency: triageCase.previousUrgency ?? triageCase.urgency,
        previousUrgency: null,
        escalationAppointmentId: null,
      },
      include: PET_INCLUDE,
    });
    await this.audit.record({
      actorId: actor.id,
      actorName: actor.name,
      action: 'Undid triage verdict',
      target: `${id} · ${triageCase.summary}`,
      detail: `Triage case returned to the unreviewed queue by ${actor.name}.`,
    });
    await this.notifications.retractSafe({
      sourceRef: `triage:${id}`,
      events: [
        'triage-verdict', 'triage-override',
        'triage-escalate-booking', 'triage-escalate-callback',
      ],
    });
    if (triageCase.escalationAppointmentId) {
      await this.notifications.retractSafe({
        dedupeKey: `booking:needs-decision:${triageCase.escalationAppointmentId}`,
      });
    }
    const restoredUrgency = triageCase.previousUrgency ?? triageCase.urgency;
    if (isUrgent(restoredUrgency)) {
      await this.notifications.emitSafe({
        kind: 'TRIAGE',
        title: 'Urgent triage case awaiting review',
        body:
          `${triageCase.summary} — ${restoredUrgency.toLowerCase()} ` +
          'urgency, back in the review queue.',
        href: '/triage',
        urgent: true,
        actorId: actor.id,
        sourceRef: `triage:${id}`,
        event: 'triage-awaiting-review',
        dedupeKey: `triage:awaiting-review:${id}`,
        gate: 'triageAlerts',
      });
    }
    return updated as TriageCase;
  }

  /** Triage-kind row for a review action: clears any awaiting-review
   *  row, gated by the clinic triage-alerts toggle. The urgent flag
   *  (HIGH/URGENT) is what lets it reach the doctor under the kind
   *  table; the acting doctor/admin does not see their own echo
   *  (admin oversight excepted, see notificationVisible). */
  private async notifyReviewed(
    actor: AuthenticatedUser,
    triageCase: TriageCase,
    input: { event: string; title: string; body: string; urgent: boolean },
  ): Promise<void> {
    await this.notifications.retractSafe({
      dedupeKey: `triage:awaiting-review:${triageCase.id}`,
    });
    await this.notifications.emitSafe({
      kind: 'TRIAGE',
      title: input.title,
      body: input.body,
      href: '/triage',
      urgent: input.urgent,
      actorId: actor.id,
      sourceRef: `triage:${triageCase.id}`,
      event: input.event,
      dedupeKey: `triage:${input.event.replace('triage-', '')}:${triageCase.id}`,
      gate: 'triageAlerts',
    });
  }

  /** Frontend sortTriageQueue: open by urgency, reviewed newest first. */
  private sortQueue<T extends TriageCase>(cases: T[]): T[] {
    const open = cases
      .filter((t) => t.reviewStatus === 'NEW')
      .sort((a, b) => URGENCY_RANK[a.urgency] - URGENCY_RANK[b.urgency]);
    const done = cases
      .filter((t) => t.reviewStatus === 'REVIEWED')
      .sort(
        (a, b) =>
          (b.verdictAt?.getTime() ?? 0) - (a.verdictAt?.getTime() ?? 0),
      );
    return [...open, ...done];
  }

  private async assertTriage(
    actor: AuthenticatedUser,
    capability: 'triageConfirm' | 'triageOverride' = 'triageConfirm',
  ): Promise<void> {
    await assertCapability(this.prisma, actor, capability, 'Not permitted: Triage: confirm assessment / Triage: override urgency is not available for the Staff & Groomer role.');
  }

  private assertUnreviewed(triageCase: TriageCase): void {
    if (triageCase.reviewStatus === 'REVIEWED') {
      throw new ConflictException(
        `Triage case ${triageCase.id} was already reviewed`,
      );
    }
  }

  private async mustFind(id: string): Promise<TriageCase> {
    const triageCase = await this.prisma.triageCase.findUnique({
      where: { id },
    });
    if (!triageCase) throw new NotFoundException(`Unknown triage case ${id}`);
    return triageCase;
  }
}
