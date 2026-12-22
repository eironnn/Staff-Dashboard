import { ForbiddenException } from '@nestjs/common';
import { assertSingleAdmin } from '../../prisma/seed';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { StaffService } from './staff.service';

const admin: AuthenticatedUser = {
  id: 'admin1',
  email: 'joanne@carepaws.test',
  name: 'Joanne',
  role: 'ADMIN',
  clinicalRole: null,
  status: 'ACTIVE',
};

function userRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'u2',
    email: 'miguel.cruz@carepaws.test',
    passwordHash: 'hash',
    name: 'Miguel Cruz',
    role: 'STAFF_GROOMER',
    clinicalRole: 'VET_ASSISTANT',
    status: 'ACTIVE',
    initials: 'MC',
    photoUrl: null,
    focus: null,
    years: null,
    bio: null,
    contact: null,
    deactivatedAt: null,
    ...overrides,
  };
}

function makeService(prisma: Record<string, unknown>) {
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
    audit,
  };
}

describe('single-admin protections', () => {
  it('seed refuses a second admin', () => {
    expect(() =>
      assertSingleAdmin('joanne@carepaws.test', 'someone-else@carepaws.test'),
    ).toThrow(/second admin/);
    expect(() =>
      assertSingleAdmin('joanne@carepaws.test', 'joanne@carepaws.test'),
    ).not.toThrow();
    expect(() => assertSingleAdmin(null, 'joanne@carepaws.test')).not.toThrow();
  });

  it('admin cannot deactivate herself (the single admin)', async () => {
    const prisma = {
      user: {
        findUnique: jest
          .fn()
          .mockResolvedValue(userRow({ id: 'admin1', role: 'ADMIN', name: 'Joanne' })),
        update: jest.fn(),
      },
      refreshToken: { updateMany: jest.fn() },
    };
    const { service } = makeService(prisma);
    await expect(service.deactivate(admin, 'admin1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(prisma.user.update).not.toHaveBeenCalled();
  });
});

describe('StaffService deactivate/reactivate', () => {
  it('deactivates a staff member, revokes sessions, and audits', async () => {
    const target = userRow();
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue(target),
        update: jest
          .fn()
          .mockResolvedValue({ ...target, status: 'DEACTIVATED' }),
      },
      refreshToken: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    const { service, audit } = makeService(prisma);

    const result = await service.deactivate(admin, 'u2');

    expect(result.status).toBe('DEACTIVATED');
    expect(JSON.stringify(result)).not.toContain('passwordHash');
    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { userId: 'u2', revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
    expect(audit.record).toHaveBeenCalled();
  });

  it('refuses to reactivate or deactivate a pending invite', async () => {
    const target = userRow({ status: 'INVITED' });
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue(target),
        update: jest.fn(),
      },
      refreshToken: { updateMany: jest.fn() },
    };
    const { service } = makeService(prisma);
    await expect(service.reactivate(admin, 'u2'))
      .rejects.toThrow(/resend the invite link/);
    await expect(service.deactivate(admin, 'u2'))
      .rejects.toThrow(/revoke the invite/);
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('reactivates a deactivated member and audits', async () => {
    const target = userRow({ status: 'DEACTIVATED' });
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue(target),
        update: jest.fn().mockResolvedValue({ ...target, status: 'ACTIVE' }),
      },
      refreshToken: { updateMany: jest.fn() },
    };
    const { service, audit } = makeService(prisma);
    const result = await service.reactivate(admin, 'u2');
    expect(result.status).toBe('ACTIVE');
    expect(audit.record).toHaveBeenCalled();
  });
});
