import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  can,
  CAPABILITY_LABEL,
  loadOverrides,
  type Capability,
} from '../../access/capabilities';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthenticatedUser } from '../authenticated-user';
import { CAPABILITY_KEY } from '../decorators/capability.decorator';

/**
 * Enforces @RequireCapability against the permission matrix plus the
 * admin-saved overrides (ClinicSettings singleton, read per request so
 * roles-editor saves enforce live — frontend can() parity).
 */
@Injectable()
export class CapabilityGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const capability = this.reflector.getAllAndOverride<
      Capability | undefined
    >(CAPABILITY_KEY, [context.getHandler(), context.getClass()]);
    if (!capability) return true;
    const request = context
      .switchToHttp()
      .getRequest<{ user?: AuthenticatedUser }>();
    const user = request.user;
    if (!user) {
      throw new ForbiddenException(
        'You do not have permission to perform this action.',
      );
    }
    const overrides = await loadOverrides(this.prisma);
    if (!can(user.role, capability, overrides)) {
      throw new ForbiddenException(
        `${CAPABILITY_LABEL[capability]} is not available for your role.`,
      );
    }
    return true;
  }
}
