import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { TriageService, tomorrowAtTenManila } from './triage.service';

const doctor: AuthenticatedUser = {
  id: 'doc1', email: 'rafael.alvarez@carepaws.test',
  name: 'Dr. Rafael Alvarez', role: 'DOCTOR', clinicalRole: 'VET',
  status: 'ACTIVE',
};
const admin: AuthenticatedUser = {
  id: 'admin1', email: 'joanne@carepaws.test', name: 'Joanne',
  role: 'ADMIN', clinicalRole: null, status: 'ACTIVE',
};
const staffGroomer: AuthenticatedUser = {
  id: 'staff1', email: 'miguel.cruz@carepaws.test', name: 'Miguel Cruz',
  role: 'STAFF_GROOMER', clinicalRole: 'VET_ASSISTANT', status: 'ACTIVE',
};

function triageCase(overrides: Record<string, unknown> = {}) {
  return {
    id: 'tc1', petId: 'p1',
    summary: 'Limping on the front-left paw since yesterday morning; no swelling seen.',
    urgency: 'HIGH', previousUrgency: null,
    recommendation: 'Book a visit at the clinic — a vet should take a look.',
    route: 'BOOK', reviewStatus: 'NEW', verdict: null, verdictById: null,
    verdictNote: null, verdictAt: null, escalationAppointmentId: null,
    createdAt: new Date('2026-12-20T00:00:00Z'),
    updatedAt: new Date('2026-12-20T00:00:00Z'),
    ...overrides,
  };
}

function makeService() {
  const prisma = {
    triageCase: {
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockImplementation(({ data }) =>
        Promise.resolve({ ...triageCase(), id: 'tc-new', ...data })),
      delete: jest.fn().mockResolvedValue({}),
      update: jest.fn().mockImplementation(({ where, data }) =>
        Promise.resolve({ ...triageCase(), id: where.id, ...data })),
    },
    appointment: {
      create: jest.fn().mockImplementation(({ data }) =>
        Promise.resolve({ id: 'ap-esc-1', ...data })),
      findUnique: jest.fn(),
      delete: jest.fn().mockResolvedValue({}),
    },
    user: {
      findFirst: jest.fn().mockResolvedValue({ id: 'doc1' }),
    },
    pet: {
      findUnique: jest.fn().mockImplementation(({ where }) =>
        Promise.resolve(
          where.id === 'p1' ? { id: 'p1', name: 'Bantay' } : null,
        )),
    },
    // Catalog sv1 with values deliberately different from the old
    // hard-coded constants (30 min / ₱850) so tests prove the catalog
    // row flows into the escalation booking.
    service: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'sv1', name: 'Vet Consultation', durationMinutes: 45,
        priceCentavos: 90000, role: 'VET', active: true, sortOrder: 1,
      }),
    },
  };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const notifications = () => ({
    emit: jest.fn().mockResolvedValue(null),
    emitSafe: jest.fn().mockResolvedValue(undefined),
    retract: jest.fn().mockResolvedValue(0),
    retractSafe: jest.fn().mockResolvedValue(undefined),
    checkStockCrossing: jest.fn().mockResolvedValue(undefined),
    checkStockCrossingSafe: jest.fn().mockResolvedValue(undefined),
  });
  const notif = notifications();
  return {
    service: new TriageService(prisma as never, audit as never, notif as never),
    prisma, audit, notifications: notif,
  };
}

describe('triage', () => {
  it('denies Staff & Groomer on every triage operation', async () => {
    const { service, prisma } = makeService();
    prisma.triageCase.findUnique.mockResolvedValue(triageCase());
    await expect(service.list(staffGroomer)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.get(staffGroomer, 'tc1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.agreement(staffGroomer)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.recordVerdict(staffGroomer, 'tc1', { verdict: 'CONFIRMED', note: 'x' }),
    ).rejects.toThrow(/Staff & Groomer/);
    await expect(
      service.overrideUrgency(staffGroomer, 'tc1', { urgency: 'URGENT', note: 'why' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.escalate(staffGroomer, 'tc1', { kind: 'callback', note: 'x' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.undoVerdict(staffGroomer, 'tc1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.triageCase.update).not.toHaveBeenCalled();
  });

  it('list sorts unreviewed by urgency, then reviewed newest-verdict first', async () => {
    const { service, prisma } = makeService();
    prisma.triageCase.findMany.mockResolvedValue([
      triageCase({ id: 'low', urgency: 'LOW' }),
      triageCase({ id: 'done-old', reviewStatus: 'REVIEWED', verdict: 'CONFIRMED', verdictAt: new Date('2026-12-18T00:00:00Z') }),
      triageCase({ id: 'urgent', urgency: 'URGENT' }),
      triageCase({ id: 'moderate', urgency: 'MODERATE' }),
      triageCase({ id: 'done-new', reviewStatus: 'REVIEWED', verdict: 'ADJUSTED', verdictAt: new Date('2026-12-21T00:00:00Z') }),
      triageCase({ id: 'high', urgency: 'HIGH' }),
    ]);
    const result = await service.list(doctor);
    expect(result.map((t) => t.id)).toEqual([
      'urgent', 'high', 'moderate', 'low', 'done-new', 'done-old',
    ]);
    await expect(service.list(doctor, 'bogus')).rejects.toThrow(
      'reviewStatus must be NEW or REVIEWED.',
    );
  });

  it('recordVerdict stamps reviewer, snapshots urgency; second review refused', async () => {
    const { service, prisma, audit } = makeService();
    prisma.triageCase.findUnique.mockResolvedValue(triageCase());
    const result = await service.recordVerdict(doctor, 'tc1', {
      verdict: 'CONFIRMED', note: 'Matches AI read',
    });
    expect(result.reviewStatus).toBe('REVIEWED');
    expect(result.verdictById).toBe('doc1');
    expect(result.previousUrgency).toBe('HIGH');
    expect(result.verdictAt).toBeInstanceOf(Date);
    expect(audit.record).toHaveBeenCalled();
    prisma.triageCase.findUnique.mockResolvedValue(
      triageCase({ reviewStatus: 'REVIEWED', verdict: 'CONFIRMED' }),
    );
    await expect(
      service.recordVerdict(doctor, 'tc1', { verdict: 'DISMISSED', note: 'x' }),
    ).rejects.toThrow('Triage case tc1 was already reviewed');
    await expect(
      service.overrideUrgency(doctor, 'tc1', { urgency: 'LOW', note: 'why' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('unknown case throws the frontend message', async () => {
    const { service, prisma } = makeService();
    prisma.triageCase.findUnique.mockResolvedValue(null);
    await expect(service.get(doctor, 'nope')).rejects.toThrow(
      'Unknown triage case nope',
    );
  });

  it('overrideUrgency requires a note and records an adjusted verdict', async () => {
    const { service, prisma } = makeService();
    prisma.triageCase.findUnique.mockResolvedValue(triageCase());
    await expect(
      service.overrideUrgency(doctor, 'tc1', { urgency: 'URGENT', note: '  ' }),
    ).rejects.toThrow('Add a note so the clinic team knows why.');
    const result = await service.overrideUrgency(doctor, 'tc1', {
      urgency: 'URGENT', note: 'Getting worse',
    });
    expect(result.urgency).toBe('URGENT');
    expect(result.previousUrgency).toBe('HIGH');
    expect(result.verdict).toBe('ADJUSTED');
    expect(result.verdictNote).toBe('Getting worse');
  });

  it('escalate booking creates tomorrow-10am vet consult; callback does not', async () => {
    const { service, prisma } = makeService();
    prisma.triageCase.findUnique.mockResolvedValue(triageCase());
    const booked = await service.escalate(doctor, 'tc1', {
      kind: 'booking', note: 'Needs a vet soon',
    });
    expect(prisma.service.findUnique).toHaveBeenCalledWith({
      where: { id: 'sv1' },
    });
    expect(prisma.appointment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        petId: 'p1', serviceId: 'sv1', serviceName: 'Vet Consultation',
        serviceKind: 'CLINICAL', staffId: 'doc1', durationMinutes: 45,
        status: 'REQUEST_PENDING', price: 900, sickPet: true,
        triageSummary: triageCase().summary,
      }),
    });
    const start = prisma.appointment.create.mock.calls[0][0].data.start as Date;
    expect(start.getUTCHours()).toBe(2); // 10:00 Asia/Manila
    expect(booked.verdictNote).toBe('Escalated to booking. Needs a vet soon');
    expect(booked.escalationAppointmentId).toBe('ap-esc-1');

    prisma.appointment.create.mockClear();
    const callback = await service.escalate(admin, 'tc1', {
      kind: 'callback', note: 'Will call this afternoon.',
    });
    expect(prisma.appointment.create).not.toHaveBeenCalled();
    expect(callback.verdictNote).toBe(
      'Callback requested. Will call this afternoon.',
    );
    expect(callback.escalationAppointmentId).toBeNull();
  });

  it('escalate booking fails when sv1 is missing or inactive', async () => {
    const { service, prisma } = makeService();
    prisma.triageCase.findUnique.mockResolvedValue(triageCase());
    prisma.service.findUnique.mockResolvedValue(null);
    await expect(
      service.escalate(doctor, 'tc1', { kind: 'booking', note: '' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    prisma.service.findUnique.mockResolvedValue({
      id: 'sv1', name: 'Vet Consultation', durationMinutes: 30,
      priceCentavos: 85000, role: 'VET', active: false, sortOrder: 1,
    });
    await expect(
      service.escalate(doctor, 'tc1', { kind: 'booking', note: '' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.appointment.create).not.toHaveBeenCalled();
    expect(prisma.triageCase.update).not.toHaveBeenCalled();
  });

  it('admin escalate-to-booking assigns the active vet', async () => {
    const { service, prisma } = makeService();
    prisma.triageCase.findUnique.mockResolvedValue(triageCase());
    await service.escalate(admin, 'tc1', { kind: 'booking', note: '' });
    expect(prisma.user.findFirst).toHaveBeenCalled();
    expect(prisma.appointment.create.mock.calls[0][0].data.staffId).toBe('doc1');
  });

  it('undoVerdict restores urgency, clears verdict, deletes escalation booking', async () => {
    const { service, prisma } = makeService();
    prisma.triageCase.findUnique.mockResolvedValue(
      triageCase({
        reviewStatus: 'REVIEWED', verdict: 'ADJUSTED', verdictById: 'doc1',
        urgency: 'URGENT', previousUrgency: 'HIGH',
        escalationAppointmentId: 'ap-esc-1',
      }),
    );
    prisma.appointment.findUnique.mockResolvedValue({ id: 'ap-esc-1' });
    const result = await service.undoVerdict(doctor, 'tc1');
    expect(prisma.appointment.delete).toHaveBeenCalledWith({
      where: { id: 'ap-esc-1' },
    });
    expect(result.reviewStatus).toBe('NEW');
    expect(result.urgency).toBe('HIGH');
    expect(result.verdict).toBeNull();
    expect(result.verdictById).toBeNull();
    expect(result.escalationAppointmentId).toBeNull();
  });

  it('undoVerdict on an unreviewed case is refused', async () => {
    const { service, prisma } = makeService();
    prisma.triageCase.findUnique.mockResolvedValue(triageCase());
    await expect(service.undoVerdict(doctor, 'tc1')).rejects.toThrow(
      'Nothing to undo for triage case tc1',
    );
  });

  it('agreement counts confirmed over reviewed', async () => {
    const { service, prisma } = makeService();
    prisma.triageCase.findMany.mockResolvedValue([
      { verdict: 'CONFIRMED' }, { verdict: 'CONFIRMED' },
      { verdict: 'CONFIRMED' }, { verdict: 'ADJUSTED' },
    ]);
    await expect(service.agreement(doctor)).resolves.toEqual({
      reviewed: 4, confirmed: 3, rate: 75,
    });
    prisma.triageCase.findMany.mockResolvedValue([]);
    await expect(service.agreement(doctor)).resolves.toEqual({
      reviewed: 0, confirmed: 0, rate: 0,
    });
  });

  it('create defaults the suggestion, audits and notifies; staff denied', async () => {
    const { service, prisma, audit, notifications } = makeService();
    const created = await service.create(doctor, {
      petId: 'p1', summary: '  Vomiting since this morning  ',
      urgency: 'HIGH',
    });
    expect(prisma.triageCase.create).toHaveBeenCalledWith({
      data: {
        petId: 'p1', summary: 'Vomiting since this morning',
        urgency: 'HIGH',
        recommendation: 'Book a visit at the clinic — a vet should take a look.',
        route: 'BOOK', reviewStatus: 'NEW',
      },
      include: expect.anything(),
    });
    expect(created.reviewStatus).toBe('NEW');
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'Created triage case' }),
    );
    expect(notifications.emitSafe).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'TRIAGE', urgent: true,
        dedupeKey: 'triage:awaiting-review:tc-new',
        gate: 'triageAlerts',
      }),
    );
    // Staff-entered suggestion fields win over the default.
    await service.create(admin, {
      petId: 'p1', summary: 'Itchy ears', urgency: 'LOW',
      recommendation: 'AI said: monitor', route: 'CHAT',
    });
    expect(prisma.triageCase.create.mock.calls[1][0].data).toMatchObject({
      recommendation: 'AI said: monitor', route: 'CHAT',
    });
    await expect(
      service.create(staffGroomer, {
        petId: 'p1', summary: 'x', urgency: 'LOW',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.create(doctor, { petId: 'nope', summary: 'x', urgency: 'LOW' }),
    ).rejects.toThrow('Unknown pet nope.');
    await expect(
      service.create(doctor, { petId: 'p1', summary: '   ', urgency: 'LOW' }),
    ).rejects.toThrow('Describe the symptoms first.');
  });

  it('deleteCase removes only unreviewed cases (undo of create)', async () => {
    const { service, prisma, notifications } = makeService();
    prisma.triageCase.findUnique.mockResolvedValue(triageCase());
    await expect(service.deleteCase(doctor, 'tc1')).resolves.toEqual({
      ok: true, id: 'tc1',
    });
    expect(prisma.triageCase.delete).toHaveBeenCalledWith({
      where: { id: 'tc1' },
    });
    expect(notifications.retractSafe).toHaveBeenCalledWith({
      dedupeKey: 'triage:awaiting-review:tc1',
    });
    prisma.triageCase.findUnique.mockResolvedValue(
      triageCase({ reviewStatus: 'REVIEWED', verdict: 'CONFIRMED' }),
    );
    await expect(service.deleteCase(doctor, 'tc1')).rejects.toBeInstanceOf(
      ConflictException,
    );
    await expect(service.deleteCase(staffGroomer, 'tc1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('tomorrowAtTenManila lands 10:00 Manila next day', () => {
    // 2026-12-22 23:47 +08 == 15:47 UTC.
    const result = tomorrowAtTenManila(new Date('2026-12-22T15:47:00Z'));
    expect(result.toISOString()).toBe('2026-12-23T02:00:00.000Z');
  });
});
