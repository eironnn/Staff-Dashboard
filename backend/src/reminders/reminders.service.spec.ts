import { ConflictException, NotFoundException } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { RemindersService } from './reminders.service';

const staff: AuthenticatedUser = {
  id: 'groom1', email: 'miguel.cruz@carepaws.test', name: 'Miguel Cruz',
  role: 'STAFF_GROOMER', clinicalRole: 'GROOMER', status: 'ACTIVE',
};

function reminder(overrides: Record<string, unknown> = {}) {
  return {
    id: 'r1', petId: 'p1', type: 'VACCINE', label: 'Anti-rabies booster due',
    dueAt: '2027-01-15', status: 'PENDING', source: 'Anti-rabies',
    sentAt: null, createdAt: new Date('2026-12-22T00:00:00Z'), ...overrides,
  };
}

function makeService() {
  const prisma = {
    pet: { findUnique: jest.fn().mockResolvedValue({ id: 'p1', name: 'Biscuit' }) },
    vaccination: { findMany: jest.fn().mockResolvedValue([]) },
    appointment: { findMany: jest.fn().mockResolvedValue([]) },
    reminder: {
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockImplementation(({ data }) =>
        Promise.resolve({ id: data.id ?? 'r-new', createdAt: new Date(), ...data })),
      update: jest.fn().mockImplementation(({ where, data }) =>
        Promise.resolve({ ...reminder(), id: where.id, ...data })),
      delete: jest.fn().mockResolvedValue({}),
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
  return {
    service: new RemindersService(prisma as never, audit as never, notifications() as never),
    prisma, audit,
  };
}

describe('reminders', () => {
  it('create with sendNow lands as SENT instantly (in-app state)', async () => {
    const { service, prisma, audit } = makeService();
    const result = await service.create(staff, {
      petId: 'p1', type: 'VACCINE', label: 'Anti-rabies booster due',
      dueAt: '2027-01-15', source: 'Anti-rabies', sendNow: true,
    });
    expect(result.status).toBe('SENT');
    expect(result.sentAt).toBeInstanceOf(Date);
    expect(prisma.reminder.create).toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalled();
  });

  it('create without sendNow stays PENDING', async () => {
    const { service } = makeService();
    const result = await service.create(staff, {
      petId: 'p1', type: 'CHECKUP', label: 'Annual checkup', dueAt: '2027-02-01',
    });
    expect(result.status).toBe('PENDING');
    expect(result.sentAt).toBeNull();
  });

  it('rejects unknown pet and bad due date', async () => {
    const { service, prisma } = makeService();
    prisma.pet.findUnique.mockResolvedValue(null);
    await expect(
      service.create(staff, { petId: 'nope', type: 'VACCINE', label: 'X', dueAt: '2027-01-15' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    prisma.pet.findUnique.mockResolvedValue({ id: 'p1', name: 'Biscuit' });
    await expect(
      service.create(staff, { petId: 'p1', type: 'VACCINE', label: 'X', dueAt: '15/01/2027' }),
    ).rejects.toThrow('Enter a valid due date.');
  });

  it('send then reopen round-trips, double-send refused', async () => {
    const { service, prisma } = makeService();
    prisma.reminder.findUnique.mockResolvedValue(reminder());
    const sent = await service.send(staff, 'r1');
    expect(sent.status).toBe('SENT');
    prisma.reminder.findUnique.mockResolvedValue(reminder({ status: 'SENT' }));
    await expect(service.send(staff, 'r1')).rejects.toThrow(
      'That reminder was already sent.',
    );
    const reopened = await service.reopen(staff, 'r1');
    expect(reopened.status).toBe('PENDING');
    prisma.reminder.findUnique.mockResolvedValue(reminder());
    await expect(service.reopen(staff, 'r1')).rejects.toThrow(
      'That reminder is not sent.',
    );
  });

  it('delete returns snapshot; restore re-inserts, duplicate refused', async () => {
    const { service, prisma } = makeService();
    prisma.reminder.findUnique.mockResolvedValue(reminder());
    const removed = await service.remove(staff, 'r1');
    expect(removed.reminder.id).toBe('r1');
    prisma.reminder.findUnique.mockResolvedValue(null);
    const restored = await service.restore(staff, {
      id: 'r1', petId: 'p1', type: 'VACCINE',
      label: 'Anti-rabies booster due', dueAt: '2027-01-15',
      status: 'PENDING', source: 'Anti-rabies',
    });
    expect(restored.id).toBe('r1');
    prisma.reminder.findUnique.mockResolvedValue(reminder());
    await expect(
      service.restore(staff, {
        id: 'r1', petId: 'p1', type: 'VACCINE', label: 'X',
        dueAt: '2027-01-15', status: 'PENDING',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('list sorts pending soonest-due first, then sent newest', async () => {
    const { service, prisma } = makeService();
    prisma.reminder.findMany.mockResolvedValue([
      reminder({ id: 's1', status: 'SENT', createdAt: new Date('2026-12-20T00:00:00Z') }),
      reminder({ id: 'p2', dueAt: '2027-03-01' }),
      reminder({ id: 'p1', dueAt: '2027-01-15' }),
      reminder({ id: 's2', status: 'SENT', createdAt: new Date('2026-12-22T00:00:00Z') }),
    ]);
    const result = await service.list();
    expect(result.map((r) => r.id)).toEqual(['p1', 'p2', 's2', 's1']);
  });
});

describe('Slice B: due-date generation', () => {
  function manilaDay(offsetDays: number): string {
    const day = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(new Date());
    const d = new Date(`${day}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + offsetDays);
    return d.toISOString().slice(0, 10);
  }

  it('creates pending reminders for due vaccinations and upcoming appointments', async () => {
    const { service, prisma, audit } = makeService();
    prisma.vaccination.findMany
      .mockResolvedValueOnce([
        { id: 'vx1', petId: 'p1', name: 'Rabies', dueDate: manilaDay(10), pet: { id: 'p1', name: 'Biscuit' } },
        { id: 'vx2', petId: 'p1', name: 'Bordetella', dueDate: manilaDay(-40), pet: { id: 'p1', name: 'Biscuit' } },
      ])
      .mockResolvedValueOnce([]); // no newer superseding doses
    prisma.appointment.findMany.mockResolvedValue([
      {
        id: 'a1', petId: 'p1', serviceName: 'Health Checkup', serviceKind: 'CLINICAL',
        start: new Date(Date.now() + 2 * 86_400_000), pet: { id: 'p1', name: 'Biscuit' },
      },
      {
        id: 'a2', petId: 'p2', serviceName: 'Full Grooming', serviceKind: 'GROOMING',
        start: new Date(Date.now() + 3 * 86_400_000), pet: { id: 'p2', name: 'Mochi' },
      },
    ]);
    prisma.reminder.findMany.mockResolvedValue([]);
    const result = await service.generate(staff);
    expect(result.createdCount).toBe(4);
    expect(result.skippedCount).toBe(0);
    const data = prisma.reminder.create.mock.calls.map((c) => c[0].data);
    expect(data).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'VACCINE', label: 'Rabies booster due', status: 'PENDING', dedupeKey: 'auto:vaccination:vx1' }),
        expect.objectContaining({ type: 'CHECKUP', label: 'Health Checkup appointment', dedupeKey: 'auto:appointment:a1' }),
        expect.objectContaining({ type: 'GROOMING', label: 'Full Grooming appointment', dedupeKey: 'auto:appointment:a2' }),
      ]),
    );
    expect(audit.record).toHaveBeenCalled();
  });

  it('re-running creates nothing twice (dedupeKey and pet+type+dueAt)', async () => {
    const { service, prisma } = makeService();
    const due = manilaDay(5);
    prisma.vaccination.findMany
      .mockResolvedValueOnce([
        { id: 'vx1', petId: 'p1', name: 'Rabies', dueDate: due, pet: { id: 'p1', name: 'Biscuit' } },
        { id: 'vx2', petId: 'p2', name: 'Rabies', dueDate: due, pet: { id: 'p2', name: 'Mochi' } },
      ])
      .mockResolvedValueOnce([]);
    prisma.appointment.findMany.mockResolvedValue([]);
    // vx1 already generated; vx2 covered by a manual reminder same slot.
    prisma.reminder.findMany.mockResolvedValue([
      { petId: 'p1', type: 'VACCINE', dueAt: due, dedupeKey: 'auto:vaccination:vx1' },
      { petId: 'p2', type: 'VACCINE', dueAt: due, dedupeKey: null },
    ]);
    const result = await service.generate(staff);
    expect(result.createdCount).toBe(0);
    expect(result.skippedCount).toBe(2);
    expect(prisma.reminder.create).not.toHaveBeenCalled();
  });

  it('a newer dose supersedes an older due dose for the same vaccine', async () => {
    const { service, prisma } = makeService();
    prisma.vaccination.findMany
      .mockResolvedValueOnce([
        { id: 'vx-old', petId: 'p1', name: 'Rabies', dueDate: manilaDay(-10), pet: { id: 'p1', name: 'Biscuit' } },
      ])
      .mockResolvedValueOnce([{ petId: 'p1', name: 'Rabies' }]);
    prisma.appointment.findMany.mockResolvedValue([]);
    prisma.reminder.findMany.mockResolvedValue([]);
    const result = await service.generate(staff);
    expect(result.createdCount).toBe(0);
    expect(prisma.reminder.create).not.toHaveBeenCalled();
  });
});
