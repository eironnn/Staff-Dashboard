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

const superAdmin: AuthenticatedUser = {
  id: 'sa1',
  email: 'super@carepaws.test',
  name: 'Super Admin',
  role: 'SUPER_ADMIN',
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

describe('super admin protections', () => {
  function prismaFor(target: Record<string, unknown>) {
    return {
      user: {
        findUnique: jest.fn().mockResolvedValue(target),
        update: jest.fn().mockImplementation(({ data }) =>
          Promise.resolve({ ...target, ...data })),
      },
      refreshToken: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
  }
  const saRow = () => userRow({
    id: 'sa1', role: 'SUPER_ADMIN', clinicalRole: null, name: 'Super Admin',
  });
  const adminRow = (status = 'ACTIVE') => userRow({
    id: 'admin1', role: 'ADMIN', clinicalRole: null, name: 'Joanne', status,
  });

  it('nobody deactivates the super admin (admin, self, another super admin)', async () => {
    for (const actor of [admin, superAdmin, { ...superAdmin, id: 'sa2' }]) {
      const prisma = prismaFor(saRow());
      const { service } = makeService(prisma);
      await expect(service.deactivate(actor, 'sa1'))
        .rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.user.update).not.toHaveBeenCalled();
      expect(prisma.refreshToken.updateMany).not.toHaveBeenCalled();
    }
  });

  it('nobody reactivates the super admin', async () => {
    for (const actor of [admin, superAdmin]) {
      const prisma = prismaFor({ ...saRow(), status: 'DEACTIVATED' });
      const { service } = makeService(prisma);
      await expect(service.reactivate(actor, 'sa1'))
        .rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.user.update).not.toHaveBeenCalled();
    }
  });

  it('admin cannot deactivate or reactivate the admin (self or other)', async () => {
    const prisma = prismaFor(adminRow());
    const { service } = makeService(prisma);
    await expect(service.deactivate(admin, 'admin1'))
      .rejects.toBeInstanceOf(ForbiddenException);
    const prisma2 = prismaFor(adminRow('DEACTIVATED'));
    const { service: service2 } = makeService(prisma2);
    await expect(service2.reactivate(admin, 'admin1'))
      .rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(prisma2.user.update).not.toHaveBeenCalled();
  });

  it('super admin deactivates the admin and revokes sessions', async () => {
    const prisma = prismaFor(adminRow());
    const { service, audit } = makeService(prisma);
    const result = await service.deactivate(superAdmin, 'admin1');
    expect(result.status).toBe('DEACTIVATED');
    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { userId: 'admin1', revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
    expect(audit.record).toHaveBeenCalled();
  });

  it('super admin reactivates the admin', async () => {
    const prisma = prismaFor(adminRow('DEACTIVATED'));
    const { service } = makeService(prisma);
    const result = await service.reactivate(superAdmin, 'admin1');
    expect(result.status).toBe('ACTIVE');
  });
});
