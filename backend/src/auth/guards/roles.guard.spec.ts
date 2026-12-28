import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RolesGuard } from './roles.guard';

function contextFor(user: unknown): ExecutionContext {
  return {
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
}

describe('RolesGuard', () => {
  it('allows a listed role', () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(['ADMIN']),
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);
    expect(guard.canActivate(contextFor({ role: 'ADMIN' }))).toBe(true);
  });

  it('super admin passes any @Roles list', () => {
    for (const required of [['ADMIN'], ['DOCTOR'], ['STAFF_GROOMER'], ['DOCTOR', 'STAFF_GROOMER']]) {
      const reflector = {
        getAllAndOverride: jest.fn().mockReturnValue(required),
      } as unknown as Reflector;
      const guard = new RolesGuard(reflector);
      expect(guard.canActivate(contextFor({ role: 'SUPER_ADMIN' }))).toBe(true);
    }
  });

  it('denies an unlisted role (Staff & Groomer on admin route)', () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(['ADMIN', 'DOCTOR']),
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);
    expect(() =>
      guard.canActivate(contextFor({ role: 'STAFF_GROOMER' })),
    ).toThrow(ForbiddenException);
  });

  it('denies when there is no authenticated user', () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(['ADMIN']),
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);
    expect(() => guard.canActivate(contextFor(undefined))).toThrow(
      ForbiddenException,
    );
  });

  it('passes through routes without @Roles metadata', () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(undefined),
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);
    expect(guard.canActivate(contextFor({ role: 'STAFF_GROOMER' }))).toBe(
      true,
    );
  });
});
