// Real session (Module 7): httpOnly access/refresh cookies set by the
// login server action, resolved against GET /api/v1/auth/me per request
// (NestJS default) or, under CAREPAWS_BACKEND=supabase (Phase 5), the
// cp-supabase-* cookies resolved against the caller's profiles row.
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
import { backendFlag } from './supabase-read';
import {
  resolveSupabaseSessionProfile,
  type SupabaseProfile,
} from './supabase-auth';
import type { AccessRole } from './access';

/** Legacy demo cookie name, kept so old cookies can be ignored/cleared. */
export const DEMO_ROLE_COOKIE = 'cp-demo-role';

export function accessRoleFor(dto: PublicUserDto): AccessRole {
  if (dto.role === 'SUPER_ADMIN') return 'superAdmin';
  if (dto.role === 'ADMIN') return 'admin';
  if (dto.role === 'DOCTOR') return 'vet';
  return 'staffGroomer';
}

// profiles.clinical_role (vet/groomer/staff) -> legacy Prisma
// ClinicalRole wording the NestJS DTO used (VET/GROOMER/VET_ASSISTANT),
// so dto consumers see identical values on either backend.
const CLINICAL_ROLE_DTO: Record<string, string> = {
  vet: 'VET',
  groomer: 'GROOMER',
  staff: 'VET_ASSISTANT',
};

/** profiles row -> the PublicUserDto shape /auth/me returned. The id is
 *  the legacy "User".id (every existing FK / staffId points there);
 *  profile-only accounts without a legacy row fall back to the Auth
 *  uuid. initials/photoUrl live on the legacy row and arrive via the
 *  bootstrap staff roster, so they are null here. */
export function dtoForProfile(profile: SupabaseProfile): PublicUserDto {
  return {
    id: profile.legacy_user_id ?? profile.id,
    email: profile.email,
    name: profile.name,
    role: profile.access_role,
    clinicalRole: profile.clinical_role
      ? (CLINICAL_ROLE_DTO[profile.clinical_role] ?? null)
      : null,
    status: profile.status,
    initials: null,
    photoUrl: null,
  };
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
    if (backendFlag() === 'supabase') {
      // Phase 5: cp-supabase-* cookies -> refresh rotation if needed ->
      // own profiles row. Missing/INVITED/DEACTIVATED profile = null =
      // redirect to /login (RLS already hides non-ACTIVE rows).
      const profile = await resolveSupabaseSessionProfile();
      if (!profile) return null;
      const dto = dtoForProfile(profile);
      return { dto, user: demoUserForDto(dto) };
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
