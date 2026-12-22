import { SetMetadata } from '@nestjs/common';
import type { Capability } from '../../access/capabilities';

export const CAPABILITY_KEY = 'capability';
/** Require a lib/access.ts capability (live permission overrides apply). */
export const RequireCapability = (
  capability: Capability,
): MethodDecorator & ClassDecorator =>
  SetMetadata(CAPABILITY_KEY, capability);
