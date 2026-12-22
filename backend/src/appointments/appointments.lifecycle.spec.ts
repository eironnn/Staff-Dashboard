import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  ValidationPipe,
} from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { AppointmentsService } from './appointments.service';
import { CreateAppointmentDto } from './dto';

const admin: AuthenticatedUser = {
  id: 'admin1', email: 'joanne@carepaws.test', name: 'Joanne',
  role: 'ADMIN', clinicalRole: null, status: 'ACTIVE',
};
const doctor: AuthenticatedUser = {
  id: 'doc1', email: 'rafael.alvarez@carepaws.test', name: 'Dr. Rafael Alvarez',
  role: 'DOCTOR', clinicalRole: 'VET', status: 'ACTIVE',
};
const groomer: AuthenticatedUser = {
  id: 'groom1', email: 'miguel.cruz@carepaws.test', name: 'Miguel Cruz',
  role: 'STAFF_GROOMER', clinicalRole: 'GROOMER', status: 'ACTIVE',
};

const T0 = new Date('2026-12-23T02:00:00.000Z'); // 10:00 Asia/Manila

function appt(overrides: Record<string, unknown> = {}) {
  return {
    id: 'a1', petId: 'p1', serviceId: 'sv1', serviceName: 'Vet Consultation',
    serviceKind: 'CLINICAL', staffId: 'doc1', start: T0, durationMinutes: 30,
    status: 'REQUEST_PENDING', price: 850, sickPet: false, cancelNote: null,
    previousStart: null, ...overrides,
  };
}

function makePrisma() {
  return {
    appointment: {
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockImplementation(({ data }) =>
        Promise.resolve({ id: 'new1', ...data })),
      update: jest.fn().mockImplementation(({ where, data }) =>
        Promise.resolve({ ...appt(), id: where.id, ...data })),
    },
    pet: { findUnique: jest.fn().mockResolvedValue({ id: 'p1', name: 'Biscuit', ownerName: 'Maria Santos', ownerEmail: null }) },
    service: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'sv1', name: 'Vet Consultation', durationMinutes: 30,
        priceCentavos: 85000, role: 'VET', active: true, sortOrder: 1,
      }),
    },
    user: { findUnique: jest.fn() },
    waitingEntry: {
      findUnique: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      aggregate: jest.fn().mockResolvedValue({ _max: { queueNumber: 2 } }),
      create: jest.fn().mockImplementation(({ data }) =>
        Promise.resolve({ id: 'we1', invoiceId: null, ...data })),
      update: jest.fn().mockImplementation(({ where, data }) =>
        Promise.resolve({ id: where.id, appointmentId: 'a1', queueNumber: 3, stage: 'WAITING', invoiceId: null, ...data })),
      delete: jest.fn().mockResolvedValue({}),
    },
    waitlistEntry: {
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockImplementation(({ data }) =>
        Promise.resolve({ id: data.id ?? 'wl1', notified: false, addedAt: new Date(), ...data })),
      update: jest.fn().mockImplementation(({ where, data }) =>
        Promise.resolve({ id: where.id, petName: 'Luna', contact: '+63 917 555 0322', notified: false, ...data })),
      delete: jest.fn().mockResolvedValue({}),
    },
    recurringRule: {
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      update: jest.fn().mockImplementation(({ where, data }) =>
        Promise.resolve({ id: where.id, label: 'Rule', ...data })),
    },
    invoice: {
      findUnique: jest.fn(),
      create: jest.fn().mockImplementation(({ data }) =>
        Promise.resolve({ id: 'inv1', ...data })),
      delete: jest.fn().mockResolvedValue({}),
    },
  };
}

function makeService() {
  const prisma = makePrisma();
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
    service: new AppointmentsService(prisma as never, audit as never, notifications() as never),
    prisma, audit,
  };
}

const createDto = {
  petId: 'p1', serviceId: 'sv1', staffId: 'doc1',
  start: T0.toISOString(),
};

describe('create booking', () => {
  it('creates a REQUEST_PENDING booking and audits', async () => {
    const { service, prisma, audit } = makeService();
    prisma.user.findUnique.mockResolvedValue({ id: 'doc1', name: 'Dr. Rafael Alvarez', status: 'ACTIVE', clinicalRole: 'VET' });
    const result = await service.create(admin, createDto);
    expect(result.status).toBe('REQUEST_PENDING');
    expect(audit.record).toHaveBeenCalled();
  });

  it('derives name/kind/duration/price from the catalog, not the client', async () => {
    const { service, prisma } = makeService();
    // Catalog values deliberately differ from the seed constants.
    prisma.service.findUnique.mockResolvedValue({
      id: 'sv4', name: 'Full Grooming Deluxe', durationMinutes: 90,
      priceCentavos: 160000, role: 'GROOMER', active: true, sortOrder: 4,
    });
    prisma.user.findUnique.mockResolvedValue({ id: 'groom1', name: 'Miguel Cruz', status: 'ACTIVE', clinicalRole: 'GROOMER' });
    const result = await service.create(admin, {
      ...createDto, serviceId: 'sv4', staffId: 'groom1',
    });
    expect(result).toMatchObject({
      serviceId: 'sv4', serviceName: 'Full Grooming Deluxe',
      serviceKind: 'GROOMING', durationMinutes: 90, price: 1600,
    });
  });

  it('rejects unknown and inactive services', async () => {
    const { service, prisma } = makeService();
    prisma.user.findUnique.mockResolvedValue({ id: 'doc1', name: 'Dr. Rafael Alvarez', status: 'ACTIVE', clinicalRole: 'VET' });
    prisma.service.findUnique.mockResolvedValue(null);
    await expect(
      service.create(admin, { ...createDto, serviceId: 'nope' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    prisma.service.findUnique.mockResolvedValue({
      id: 'sv1', name: 'Vet Consultation', durationMinutes: 30,
      priceCentavos: 85000, role: 'VET', active: false, sortOrder: 1,
    });
    await expect(service.create(admin, createDto)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(prisma.appointment.create).not.toHaveBeenCalled();
  });

  it('rejects a catalog price that is not whole pesos (never rounds)', async () => {
    const { service, prisma } = makeService();
    prisma.service.findUnique.mockResolvedValue({
      id: 'sv1', name: 'Vet Consultation', durationMinutes: 30,
      priceCentavos: 85050, role: 'VET', active: true, sortOrder: 1,
    });
    prisma.user.findUnique.mockResolvedValue({ id: 'doc1', name: 'Dr. Rafael Alvarez', status: 'ACTIVE', clinicalRole: 'VET' });
    await expect(service.create(admin, createDto)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(prisma.appointment.create).not.toHaveBeenCalled();
  });

  it('DTO whitelist rejects client-supplied price/name/kind/duration', async () => {
    const pipe = new ValidationPipe({
      whitelist: true, forbidNonWhitelisted: true, transform: true,
    });
    const meta = {
      type: 'body' as const, metatype: CreateAppointmentDto, data: '',
    };
    await expect(
      pipe.transform({ ...createDto }, meta),
    ).resolves.toMatchObject({ serviceId: 'sv1' });
    for (const extra of [
      { price: 1 }, { serviceName: 'Free' },
      { serviceKind: 'GROOMING' }, { durationMinutes: 5 },
    ]) {
      await expect(
        pipe.transform({ ...createDto, ...extra }, meta),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('rejects an overlapping appointment for the same staff', async () => {
    const { service, prisma } = makeService();
    prisma.user.findUnique.mockResolvedValue({ id: 'doc1', name: 'Dr. Rafael Alvarez', status: 'ACTIVE', clinicalRole: 'VET' });
    prisma.appointment.findMany.mockResolvedValue([
      { id: 'a9', start: new Date(T0.getTime() + 15 * 60_000), durationMinutes: 30, serviceName: 'Vet Consultation' },
    ]);
    await expect(service.create(admin, createDto)).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.appointment.create).not.toHaveBeenCalled();
  });

  it('allows back-to-back appointments (half-open interval)', async () => {
    const { service, prisma } = makeService();
    prisma.user.findUnique.mockResolvedValue({ id: 'doc1', name: 'Dr. Rafael Alvarez', status: 'ACTIVE', clinicalRole: 'VET' });
    prisma.appointment.findMany.mockResolvedValue([
      { id: 'a9', start: new Date(T0.getTime() - 30 * 60_000), durationMinutes: 30, serviceName: 'Vet Consultation' },
    ]);
    await expect(service.create(admin, createDto)).resolves.toBeDefined();
  });

  it('rejects grooming assigned to a vet and clinical assigned to a groomer', async () => {
    const { service, prisma } = makeService();
    prisma.service.findUnique.mockResolvedValue({
      id: 'sv4', name: 'Full Grooming', durationMinutes: 120,
      priceCentavos: 145000, role: 'GROOMER', active: true, sortOrder: 4,
    });
    prisma.user.findUnique.mockResolvedValue({ id: 'doc1', name: 'Dr. Rafael Alvarez', status: 'ACTIVE', clinicalRole: 'VET' });
    await expect(
      service.create(admin, { ...createDto, serviceId: 'sv4' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    prisma.service.findUnique.mockResolvedValue({
      id: 'sv1', name: 'Vet Consultation', durationMinutes: 30,
      priceCentavos: 85000, role: 'VET', active: true, sortOrder: 1,
    });
    prisma.user.findUnique.mockResolvedValue({ id: 'groom1', name: 'Miguel Cruz', status: 'ACTIVE', clinicalRole: 'GROOMER' });
    await expect(
      service.create(admin, { ...createDto, staffId: 'groom1' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects assignment to a deactivated staff member', async () => {
    const { service, prisma } = makeService();
    prisma.user.findUnique.mockResolvedValue({ id: 'doc1', name: 'Dr. Rafael Alvarez', status: 'DEACTIVATED', clinicalRole: 'VET' });
    await expect(service.create(admin, createDto)).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('reschedule / undo / decision undo', () => {
  it('reschedules a request-pending booking and stores previousStart', async () => {
    const { service, prisma } = makeService();
    prisma.appointment.findUnique.mockResolvedValue(appt());
    const newStart = new Date(T0.getTime() + 3_600_000);
    const result = await service.reschedule(doctor, 'a1', newStart.toISOString());
    expect(result.start).toEqual(newStart);
    expect(result.previousStart).toEqual(T0);
  });

  it('reschedule rejects a conflicting slot', async () => {
    const { service, prisma } = makeService();
    prisma.appointment.findUnique.mockResolvedValue(appt());
    prisma.appointment.findMany.mockResolvedValue([
      { id: 'a9', start: new Date(T0.getTime() + 3_600_000), durationMinutes: 30, serviceName: 'Health Checkup' },
    ]);
    await expect(
      service.reschedule(doctor, 'a1', new Date(T0.getTime() + 3_600_000).toISOString()),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('Staff & Groomer cannot reschedule a clinical booking', async () => {
    const { service, prisma } = makeService();
    prisma.appointment.findUnique.mockResolvedValue(appt());
    await expect(
      service.reschedule(groomer, 'a1', new Date(T0.getTime() + 3_600_000).toISOString()),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('undo reschedule restores stored previousStart when no arg given', async () => {
    const { service, prisma } = makeService();
    const moved = new Date(T0.getTime() + 3_600_000);
    prisma.appointment.findUnique.mockResolvedValue(appt({ start: moved, previousStart: T0 }));
    const result = await service.undoReschedule(doctor, 'a1');
    expect(result.start).toEqual(T0);
    expect(result.previousStart).toBeNull();
  });

  it('undo decision returns confirmed/declined bookings to request-pending', async () => {
    const { service, prisma } = makeService();
    prisma.appointment.findUnique.mockResolvedValue(appt({ status: 'CANCELLED', cancelNote: 'Duplicate' }));
    const result = await service.undoDecision(doctor, 'a1');
    expect(result.status).toBe('REQUEST_PENDING');
    expect(result.cancelNote).toBeNull();
  });

  it('undo decision refuses a booking with nothing to undo', async () => {
    const { service, prisma } = makeService();
    prisma.appointment.findUnique.mockResolvedValue(appt());
    await expect(service.undoDecision(doctor, 'a1')).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('check-in and queue', () => {
  it('checks in a confirmed appointment with the next queue number', async () => {
    const { service, prisma, audit } = makeService();
    prisma.appointment.findUnique.mockResolvedValue(appt({ status: 'CONFIRMED' }));
    const { entry } = await service.checkIn(groomer, 'a1');
    expect(entry.queueNumber).toBe(3);
    expect(entry.stage).toBe('WAITING');
    expect(audit.record).toHaveBeenCalled();
  });

  it('refuses check-in for request-pending and double check-in', async () => {
    const { service, prisma } = makeService();
    prisma.appointment.findUnique.mockResolvedValue(appt());
    await expect(service.checkIn(doctor, 'a1')).rejects.toBeInstanceOf(BadRequestException);
    prisma.appointment.findUnique.mockResolvedValue(appt({ status: 'BOOKED' }));
    prisma.waitingEntry.findUnique.mockResolvedValue({ id: 'we1', appointmentId: 'a1' });
    await expect(service.checkIn(doctor, 'a1')).rejects.toBeInstanceOf(ConflictException);
  });

  it('undo check-in removes the waiting entry', async () => {
    const { service, prisma } = makeService();
    prisma.appointment.findUnique.mockResolvedValue(appt({ status: 'CONFIRMED' }));
    prisma.waitingEntry.findUnique.mockResolvedValue({ id: 'we1', appointmentId: 'a1' });
    await service.undoCheckIn(doctor, 'a1');
    expect(prisma.waitingEntry.delete).toHaveBeenCalledWith({ where: { id: 'we1' } });
  });

  it('advances Waiting → In room, rejects skipping to Done', async () => {
    const { service, prisma } = makeService();
    prisma.waitingEntry.findUnique.mockResolvedValue({ id: 'we1', appointmentId: 'a1', queueNumber: 1, stage: 'WAITING', invoiceId: null });
    await expect(service.advanceQueue(doctor, 'we1', 'DONE')).rejects.toBeInstanceOf(BadRequestException);
    const { entry, invoice } = await service.advanceQueue(doctor, 'we1', 'IN_ROOM');
    expect(entry.stage).toBe('IN_ROOM');
    expect(invoice).toBeUndefined();
  });

  it('Done auto-creates an unpaid invoice at the appointment price', async () => {
    const { service, prisma } = makeService();
    prisma.waitingEntry.findUnique.mockResolvedValue({ id: 'we1', appointmentId: 'a1', queueNumber: 1, stage: 'IN_ROOM', invoiceId: null });
    prisma.appointment.findUnique.mockResolvedValue({
      ...appt({ status: 'CONFIRMED' }),
      pet: { name: 'Biscuit', ownerName: 'Maria Santos', ownerEmail: null },
    });
    const { entry, invoice } = await service.advanceQueue(doctor, 'we1', 'DONE');
    expect(entry.stage).toBe('DONE');
    expect(invoice?.amount).toBe(850);
    expect(invoice?.status).toBe('UNPAID');
    expect(invoice?.description).toBe('Vet Consultation');
  });

  it('undo Done removes the unpaid invoice; refuses when paid', async () => {
    const { service, prisma } = makeService();
    prisma.waitingEntry.findUnique.mockResolvedValue({ id: 'we1', appointmentId: 'a1', queueNumber: 1, stage: 'DONE', invoiceId: 'inv1' });
    prisma.invoice.findUnique.mockResolvedValue({ id: 'inv1', status: 'PAID' });
    await expect(service.undoQueueAdvance(doctor, 'we1')).rejects.toBeInstanceOf(ConflictException);
    prisma.invoice.findUnique.mockResolvedValue({ id: 'inv1', status: 'UNPAID' });
    const { entry } = await service.undoQueueAdvance(doctor, 'we1');
    expect(entry.stage).toBe('IN_ROOM');
    expect(prisma.invoice.delete).toHaveBeenCalledWith({ where: { id: 'inv1' } });
  });
});

describe('waitlist', () => {
  it('joins with validation (pet name + reachable contact)', async () => {
    const { service, audit } = makeService();
    const entry = await service.joinWaitlist(groomer, { petName: ' Luna ', contact: '+63 917 555 0322' });
    expect(entry.petName).toBe('Luna');
    expect(audit.record).toHaveBeenCalled();
    await expect(
      service.joinWaitlist(groomer, { petName: 'Luna', contact: '123' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('notify is in-app state, once; unnotify undoes it', async () => {
    const { service, prisma } = makeService();
    prisma.waitlistEntry.findUnique.mockResolvedValue({ id: 'wl1', petName: 'Luna', notified: false });
    const notified = await service.notifyWaitlist(doctor, 'wl1');
    expect(notified.notified).toBe(true);
    prisma.waitlistEntry.findUnique.mockResolvedValue({ id: 'wl1', petName: 'Luna', notified: true });
    await expect(service.notifyWaitlist(doctor, 'wl1')).rejects.toBeInstanceOf(BadRequestException);
    const undone = await service.unnotifyWaitlist(doctor, 'wl1');
    expect(undone.notified).toBe(false);
  });

  it('remove + exact restore round-trips; duplicate restore conflicts', async () => {
    const { service, prisma } = makeService();
    prisma.waitlistEntry.findUnique.mockResolvedValue({ id: 'wl1', petName: 'Luna', notified: true });
    await expect(service.removeWaitlist(doctor, 'wl1')).resolves.toEqual({ ok: true });
    prisma.waitlistEntry.findUnique.mockResolvedValue(null);
    const restored = await service.restoreWaitlist(doctor, {
      id: 'wl1', petName: 'Luna', contact: '+63 917 555 0322',
      notified: true, addedAt: '2026-10-17T11:20:00.000Z',
    });
    expect(restored.id).toBe('wl1');
    expect(restored.notified).toBe(true);
    prisma.waitlistEntry.findUnique.mockResolvedValue({ id: 'wl1' });
    await expect(
      service.restoreWaitlist(doctor, {
        id: 'wl1', petName: 'Luna', contact: '+63 917 555 0322',
        notified: true, addedAt: '2026-10-17T11:20:00.000Z',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});

describe('recurring rules', () => {
  it('Staff & Groomer cannot pause a clinical rule; doctor can', async () => {
    const { service, prisma } = makeService();
    prisma.recurringRule.findUnique.mockResolvedValue({ id: 'r1', label: 'Checkup', serviceKind: 'CLINICAL', status: 'ACTIVE' });
    await expect(service.pauseRecurring(groomer, 'r1')).rejects.toBeInstanceOf(ForbiddenException);
    const paused = await service.pauseRecurring(doctor, 'r1');
    expect(paused.status).toBe('PAUSED');
  });

  it('groomer can pause/resume a grooming rule; same-state refused', async () => {
    const { service, prisma } = makeService();
    prisma.recurringRule.findUnique.mockResolvedValue({ id: 'r2', label: 'Bath', serviceKind: 'GROOMING', status: 'ACTIVE' });
    await expect(service.resumeRecurring(groomer, 'r2')).rejects.toBeInstanceOf(BadRequestException);
    const paused = await service.pauseRecurring(groomer, 'r2');
    expect(paused.status).toBe('PAUSED');
  });
});
