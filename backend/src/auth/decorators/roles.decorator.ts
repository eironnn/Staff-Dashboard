import { SetMetadata } from '@nestjs/common';
import type { AccessRole } from '@prisma/client';

export const ROLES_KEY = 'roles';
/** Restrict a route/controller to the listed access roles. */
export const Roles = (
  ...roles: AccessRole[]
): MethodDecorator & ClassDecorator => SetMetadata(ROLES_KEY, roles);
