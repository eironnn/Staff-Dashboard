import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { normalizeDays, StaffService } from './staff.service';
import type { DayHoursDto } from './dto';

const admin: AuthenticatedUser = {
  id: 'admin1', email: 'joanne@carepaws.test', name: 'Joanne',
  role: 'ADMIN', clinicalRole: null, status: 'ACTIVE',
};
const doctor: AuthenticatedUser = {
  id: 'doc1', email: 'rafael.alvarez@carepaws.test', name: 'Dr. Rafael Alvarez',
  role: 'DOCTOR', clinicalRole: 'VET', status: 'ACTIVE',
};
const superAdmin: AuthenticatedUser = {
  id: 'sa1', email: 'super@carepaws.test', name: 'Super Admin',
  role: 'SUPER_ADMIN', clinicalRole: null, status: 'ACTIVE',
};
const groomer: AuthenticatedUser = {
  id: 'groom1', email: 'miguel.cruz@carepaws.test', name: 'Miguel Cruz',
  role: 'STAFF_GROOMER', clinicalRole: 'GROOMER', status: 'ACTIVE',
};

function week(): DayHoursDto[] {
  return [0, 1, 2, 3, 4, 5, 6].map((day) => ({
    day,
    enabled: day < 6,
    blocks: day < 6 ? [{ start: '09:00', end: '18:00' }] : [],
  }));
}

function makeService() {
  const prisma = {
    user: {
      findUnique: jest.fn().mockImplementation(({ where }) =>
        Promise.resolve({
          id: where.id, name: 'Target', status: 'ACTIVE',
          role: where.id === 'sa1' ? 'SUPER_ADMIN'
            : where.id === 'admin1' ? 'ADMIN' : 'DOCTOR',
        })),
    },
    staffAvailability: {
      findUnique: jest.fn().mockResolvedValue({ staffId: 'doc1', days: week() }),
      upsert: jest.fn().mockResolvedValue({}),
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
    service: new StaffService(prisma as never, audit as never, notifications() as never),
    prisma, audit,
  };
}

describe('availability self-vs-admin rule', () => {
  it('doctor can edit own hours', async () => {
    const { service, audit } = makeService();
    const result = await service.updateWeeklyHours(doctor, 'doc1', week());
    expect(result.days).toHaveLength(7);
    expect(audit.record).toHaveBeenCalled();
  });

  it('staff & groomer can edit own hours', async () => {
    const { service } = makeService();
    await expect(
      service.updateWeeklyHours(groomer, 'groom1', week()),
    ).resolves.toBeDefined();
  });

  it('doctor/staff cannot edit another member\u2019s hours', async () => {
    const { service, prisma } = makeService();
    await expect(
      service.updateWeeklyHours(doctor, 'groom1', week()),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.updateWeeklyHours(groomer, 'doc1', week()),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.staffAvailability.upsert).not.toHaveBeenCalled();
  });

  it('admin can edit anyone\u2019s hours', async () => {
    const { service } = makeService();
    await expect(
      service.updateWeeklyHours(admin, 'doc1', week()),
    ).resolves.toBeDefined();
    await expect(
      service.updateWeeklyHours(admin, 'groom1', week()),
    ).resolves.toBeDefined();
  });

  it('super admin can edit anyone’s hours, including their own', async () => {
    const { service } = makeService();
    await expect(
      service.updateWeeklyHours(superAdmin, 'doc1', week()),
    ).resolves.toBeDefined();
    await expect(
      service.updateWeeklyHours(superAdmin, 'admin1', week()),
    ).resolves.toBeDefined();
    await expect(
      service.updateWeeklyHours(superAdmin, 'sa1', week()),
    ).resolves.toBeDefined();
  });

  it('nobody else can edit the super admin’s hours', async () => {
    const { service, prisma } = makeService();
    await expect(
      service.updateWeeklyHours(admin, 'sa1', week()),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.updateWeeklyHours(doctor, 'sa1', week()),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.staffAvailability.upsert).not.toHaveBeenCalled();
  });

  it('getWeeklyHours returns stored days', async () => {
    const { service } = makeService();
    const result = await service.getWeeklyHours('doc1');
    expect(result.days).toHaveLength(7);
  });
});

describe('normalizeDays validation', () => {
  it('rejects incomplete weeks and duplicate days', () => {
    expect(() => normalizeDays(week().slice(0, 6))).toThrow(BadRequestException);
    const dup = week();
    dup[6] = { ...dup[6], day: 0 };
    expect(() => normalizeDays(dup)).toThrow(BadRequestException);
  });

  it('rejects blocks that do not start before they end', () => {
    const bad = week();
    bad[0] = { day: 0, enabled: true, blocks: [{ start: '18:00', end: '09:00' }] };
    expect(() => normalizeDays(bad)).toThrow(BadRequestException);
  });

  it('clears blocks on disabled days and sorts by day', () => {
    const days = week().reverse();
    days[0] = { day: 6, enabled: false, blocks: [{ start: '09:00', end: '18:00' }] };
    const normalized = normalizeDays(days);
    expect(normalized.map((d) => d.day)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(normalized[6].blocks).toEqual([]);
  });
});
