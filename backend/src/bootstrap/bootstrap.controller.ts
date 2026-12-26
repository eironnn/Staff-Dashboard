import { Controller, Get } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { BootstrapService } from './bootstrap.service';

@Controller()
export class BootstrapController {
  constructor(private readonly bootstrapService: BootstrapService) {}

  /** Whole-dashboard hydration payload in one request (see service). */
  @Get('bootstrap')
  bootstrap(@CurrentUser() actor: AuthenticatedUser) {
    return this.bootstrapService.bootstrap(actor);
  }

  /**
   * Lightweight liveness probe (no DB, no auth): suitable for uptime
   * checks and for waking the free-tier instance before a demo. It
   * intentionally reveals nothing beyond "process is up".
   */
  @Public()
  @Get('health')
  health() {
    return { status: 'ok' };
  }
}
