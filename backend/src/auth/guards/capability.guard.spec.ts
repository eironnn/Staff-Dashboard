import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { can, CAPABILITIES, normalizeOverrides } from '../../access/capabilities';
import { CapabilityGuard } from './capability.guard';

function contextFor(user: unknown): ExecutionContext {
  return {
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
}

function guardFor(capability: string | undefined, overrides: unknown) {
  const reflector = {
    getAllAndOverride: jest.fn().mockReturnValue(capability),
  } as unknown as Reflector;
  const prisma = {
    clinicSettings: {
      findUnique: jest.fn().mockResolvedValue(
        overrides === null ? null : { permissionOverrides: overrides },
      ),
    },
  };
  return new CapabilityGuard(reflector, prisma as never);
}

describe('CapabilityGuard (live permission overrides)', () => {
  it('base matrix: Staff & Groomer denied billing, Doctor allowed', async () => {
    const guard = guardFor('billing', null);
    await expect(
      guard.canActivate(contextFor({ role: 'STAFF_GROOMER' })),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      guard.canActivate(contextFor({ role: 'DOCTOR' })),
    ).resolves.toBe(true);
  });

  it('override grants billing to Staff & Groomer', async () => {
    const guard = guardFor('billing', {
      billing: { staffGroomer: true },
    });
    await expect(
      guard.canActivate(contextFor({ role: 'STAFF_GROOMER' })),
    ).resolves.toBe(true);
  });

  it('override denies billing to Doctor', async () => {
    const guard = guardFor('billing', { billing: { vet: false } });
    await expect(
      guard.canActivate(contextFor({ role: 'DOCTOR' })),
    ).rejects.toThrow(/Billing is not available/);
  });

  it('locked admin-only cells ignore stored overrides', async () => {
    const guard = guardFor('auditLog', {
      auditLog: { vet: true, staffGroomer: true },
    });
    await expect(
      guard.canActivate(contextFor({ role: 'DOCTOR' })),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      guard.canActivate(contextFor({ role: 'ADMIN' })),
    ).resolves.toBe(true);
  });

  it('vet-only cells cannot be granted to Staff & Groomer', async () => {
    const guard = guardFor('triageConfirm', {
      triageConfirm: { staffGroomer: true },
    });
    await expect(
      guard.canActivate(contextFor({ role: 'STAFF_GROOMER' })),
    ).rejects.toThrow(ForbiddenException);
  });

  it('admin row is fixed even if an override denies', async () => {
    const guard = guardFor('billing', { billing: { vet: false } });
    await expect(
      guard.canActivate(contextFor({ role: 'ADMIN' })),
    ).resolves.toBe(true);
  });

  it('super admin passes locked admin-only and vet-only cells', async () => {
    for (const cap of ['auditLog', 'triageConfirm', 'availabilityOwn']) {
      const guard = guardFor(cap, {
        [cap]: { vet: false, staffGroomer: false },
      });
      await expect(
        guard.canActivate(contextFor({ role: 'SUPER_ADMIN' })),
      ).resolves.toBe(true);
    }
  });

  it('passes through routes without capability metadata', async () => {
    const guard = guardFor(undefined, null);
    await expect(
      guard.canActivate(contextFor({ role: 'STAFF_GROOMER' })),
    ).resolves.toBe(true);
  });
});

describe('can() / normalizeOverrides', () => {
  it('normalizes frontend key spellings and drops junk', () => {
    expect(
      normalizeOverrides({
        billing: { vet: false, staffGroomer: true },
        nope: { vet: true },
        inbox: 'x',
      }),
    ).toEqual({ billing: { DOCTOR: false, STAFF_GROOMER: true } });
  });

  it('super admin holds every capability, incl. availabilityOwn', () => {
    for (const cap of CAPABILITIES) {
      expect(can('SUPER_ADMIN', cap)).toBe(true);
    }
  });

  it('overrides never apply to super admin or admin', () => {
    const denyAll = Object.fromEntries(
      CAPABILITIES.map((cap) => [cap, { DOCTOR: false, STAFF_GROOMER: false }]),
    );
    for (const cap of CAPABILITIES) {
      expect(can('SUPER_ADMIN', cap, denyAll)).toBe(true);
    }
    // Admin row stays as the matrix says (availabilityOwn false) even
    // with overrides present.
    expect(can('ADMIN', 'availabilityOwn', denyAll)).toBe(false);
    expect(can('ADMIN', 'teamManage', denyAll)).toBe(true);
  });

  it('ordersCancelRefund can be granted to Doctor by override', () => {
    expect(can('DOCTOR', 'ordersCancelRefund')).toBe(false);
    expect(
      can('DOCTOR', 'ordersCancelRefund', {
        ordersCancelRefund: { DOCTOR: true },
      }),
    ).toBe(true);
  });
});
