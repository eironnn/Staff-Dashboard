// Real session (Module 7): httpOnly access/refresh cookies set by the
// login server action, resolved against GET /api/v1/auth/me per request.
// An unauthenticated visitor is redirected to /login — there is no demo
// default account anymore.
//
// SERVER-ONLY: imports next/headers (via lib/api). Never import from
// client components.

import { cache } from 'react';
import { redirect } from 'next/navigation';
import { apiGet, seedMode, type PublicUserDto } from './api';
import { getCurrentUser, type DemoUser } from './data';
import { hydrateFromApi } from './remote';
import type { AccessRole } from './access';

/** Legacy demo cookie name, kept so old cookies can be ignored/cleared. */
export const DEMO_ROLE_COOKIE = 'cp-demo-role';

export function accessRoleFor(dto: PublicUserDto): AccessRole {
  if (dto.role === 'SUPER_ADMIN') return 'superAdmin';
  if (dto.role === 'ADMIN') return 'admin';
  if (dto.role === 'DOCTOR') return 'vet';
  return 'staffGroomer';
}

export function demoUserForDto(dto: PublicUserDto): DemoUser {
  return {
    role: accessRoleFor(dto),
    // Super Admin/Admin have no clinical staff row (oversight accounts).
    staffId: dto.role === 'ADMIN' || dto.role === 'SUPER_ADMIN' ? null : dto.id,
    name: dto.name,
    photoUrl: dto.photoUrl ?? undefined,
  };
}

/** Signed-in user or null. Cached per request. */
export const getSessionUser = cache(
  async (): Promise<{ dto: PublicUserDto; user: DemoUser } | null> => {
    if (seedMode()) {
      const user = getCurrentUser();
      return {
        dto: {
          id:
            user.staffId ??
            (user.role === 'superAdmin' ? 'seed-super-admin' : 'seed-admin'),
          email: '',
          name: user.name,
          role:
            user.role === 'superAdmin'
              ? 'SUPER_ADMIN'
              : user.role === 'admin'
                ? 'ADMIN'
                : user.role === 'vet'
                  ? 'DOCTOR'
                  : 'STAFF_GROOMER',
          clinicalRole: null,
          status: 'ACTIVE',
          initials: null,
          photoUrl: user.photoUrl ?? null,
        },
        user,
      };
    }
    try {
      const dto = await apiGet<PublicUserDto>('/auth/me');
      return { dto, user: demoUserForDto(dto) };
    } catch {
      return null;
    }
  },
);

/**
 * The signed-in user for this request, hydrating the read store from the
 * API first so the sync getters in lib/data.ts serve live data.
 * Redirects to /login when unauthenticated. (Name kept from the demo
 * era so every page/layout call site stays unchanged.)
 */
export async function getCurrentDemoUser(): Promise<DemoUser> {
  const session = await getSessionUser();
  if (!session) redirect('/login');
  if (!seedMode()) await hydrateFromApi(session.user);
  return session.user;
}
