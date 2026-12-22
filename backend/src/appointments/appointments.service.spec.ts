import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { AppointmentsService } from './appointments.service';

const doctor: AuthenticatedUser = {
  id: 'doc1',
  email: 'rafael.alvarez@carepaws.test',
  name: 'Dr. Rafael Alvarez',
  role: 'DOCTOR',
  clinicalRole: 'VET',
  status: 'ACTIVE',
};
const groomer: AuthenticatedUser = {
  id: 'groom1',
  email: 'ana.reyes@carepaws.test',
  name: 'Ana Reyes',
  role: 'STAFF_GROOMER',
  clinicalRole: 'GROOMER',
  status: 'ACTIVE',
};

function appt(overrides: Record<string, unknown> = {}) {
  return {
    id: 'a1',
    petId: 'p1',
    serviceId: 'sv1',
    serviceName: 'Vet Consultation',
    serviceKind: 'CLINICAL',
    staffId: 'doc1',
    start: new Date(),
    durationMinutes: 30,
    status: 'REQUEST_PENDING',
    price: 850,
    sickPet: false,
    ...overrides,
  };
}

function makeService(row: Record<string, unknown>) {
  const prisma = {
    appointment: {
      findUnique: jest.fn().mockResolvedValue(row),
      update: jest
        .fn()
        .mockImplementation(({ data }) =>
          Promise.resolve({ ...row, ...data }),
        ),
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
    service: new AppointmentsService(prisma as never, audit as never, notifications() as never),
    prisma,
    audit,
  };
}

describe('appointment confirm/decline rules', () => {
  it('Staff & Groomer cannot confirm a clinical booking', async () => {
    const { service, prisma } = makeService(appt());
    await expect(service.confirm(groomer, 'a1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(prisma.appointment.update).not.toHaveBeenCalled();
  });

  it('Staff & Groomer cannot decline a clinical booking', async () => {
    const { service } = makeService(appt());
    await expect(service.decline(groomer, 'a1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('groomer can confirm their own grooming booking', async () => {
    const { service, audit } = makeService(
      appt({ serviceKind: 'GROOMING', serviceName: 'Bath & Brush', staffId: 'groom1' }),
    );
    const result = await service.confirm(groomer, 'a1');
    expect(result.status).toBe('CONFIRMED');
    expect(audit.record).toHaveBeenCalled();
  });

  it("groomer cannot decide another groomer's grooming booking", async () => {
    const { service, prisma } = makeService(
      appt({ serviceKind: 'GROOMING', serviceName: 'Bath & Brush', staffId: 'other-groomer' }),
    );
    await expect(service.confirm(groomer, 'a1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(prisma.appointment.update).not.toHaveBeenCalled();
  });

  it('doctor can confirm a clinical booking', async () => {
    const { service } = makeService(appt());
    const result = await service.confirm(doctor, 'a1');
    expect(result.status).toBe('CONFIRMED');
  });

  it('decline cancels with the reason recorded', async () => {
    const { service } = makeService(appt());
    const result = await service.decline(doctor, 'a1', 'Duplicate request');
    expect(result.status).toBe('CANCELLED');
    expect(result.cancelNote).toBe('Duplicate request');
  });

  it('refuses to decide a booking that is not request-pending', async () => {
    const { service } = makeService(appt({ status: 'CONFIRMED' }));
    await expect(service.confirm(doctor, 'a1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
