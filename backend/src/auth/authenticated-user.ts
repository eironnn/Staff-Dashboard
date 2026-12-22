import type { AccessRole, ClinicalRole, TeamMemberStatus } from '@prisma/client';

/** The authenticated principal attached to requests. Never carries a password hash. */
export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  role: AccessRole;
  clinicalRole: ClinicalRole | null;
  status: TeamMemberStatus;
}

export interface JwtPayload {
  sub: string;
  email: string;
  role: AccessRole;
}
