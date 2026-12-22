import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { can, normalizeOverrides } from '../../access/capabilities';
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

  it('ordersCancelRefund can be granted to Doctor by override', () => {
    expect(can('DOCTOR', 'ordersCancelRefund')).toBe(false);
    expect(
      can('DOCTOR', 'ordersCancelRefund', {
        ordersCancelRefund: { DOCTOR: true },
      }),
    ).toBe(true);
  });
});
