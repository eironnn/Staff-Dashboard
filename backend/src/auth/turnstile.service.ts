import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const SITEVERIFY_URL =
  'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const VERIFY_TIMEOUT_MS = 5_000;

/** Generic bot-check failure. Never reveals whether the account exists. */
export const TURNSTILE_ERROR =
  'Bot check failed. Please complete the verification and try again.';

interface SiteverifyResponse {
  success?: boolean;
  'error-codes'?: string[];
}

/**
 * Cloudflare Turnstile verification for the staff login.
 *
 * Enabled only when TURNSTILE_SECRET_KEY is set (Render env). When unset
 * (local dev / tests) verification is skipped and a startup warning is
 * logged, so protection turns on as soon as Lester sets the secret —
 * no code change needed. When enabled, every failure mode (missing
 * token, invalid/expired token, network error, timeout) fails closed
 * with the same generic error, before any password check.
 */
@Injectable()
export class TurnstileService {
  private readonly logger = new Logger(TurnstileService.name);
  private readonly secret: string | undefined;

  constructor(config: ConfigService) {
    const secret = config.get<string>('TURNSTILE_SECRET_KEY')?.trim();
    this.secret = secret ? secret : undefined;
    if (!this.secret) {
      this.logger.warn(
        'TURNSTILE_SECRET_KEY is not set — login bot check is DISABLED. ' +
          'Set it (and NEXT_PUBLIC_TURNSTILE_SITE_KEY on the frontend) to enable Turnstile.',
      );
    }
  }

  get enabled(): boolean {
    return this.secret !== undefined;
  }

  /**
   * Verify a Turnstile token from the login form. Resolves when the
   * check passes or is disabled; throws ForbiddenException otherwise.
   * `remoteIp` is the end user's IP (forwarded by the frontend server
   * action), included when available.
   */
  async verify(token: string | undefined, remoteIp?: string): Promise<void> {
    if (!this.secret) return;
    if (!token || typeof token !== 'string' || token.length > 2048) {
      throw new ForbiddenException(TURNSTILE_ERROR);
    }

    const body = new URLSearchParams({
      secret: this.secret,
      response: token,
    });
    if (remoteIp && /^[0-9a-fA-F:.]+$/.test(remoteIp)) {
      body.set('remoteip', remoteIp);
    }

    let result: SiteverifyResponse;
    try {
      const res = await fetch(SITEVERIFY_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body,
        signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`siteverify HTTP ${res.status}`);
      result = (await res.json()) as SiteverifyResponse;
    } catch (err) {
      // Fail closed: a Cloudflare outage must not open the login.
      this.logger.warn(
        `Turnstile siteverify unreachable, rejecting login: ${
          err instanceof Error ? err.message : 'unknown error'
        }`,
      );
      throw new ForbiddenException(TURNSTILE_ERROR);
    }

    if (result.success !== true) {
      this.logger.warn(
        `Turnstile verification failed: ${(result['error-codes'] ?? []).join(', ') || 'no error codes'}`,
      );
      throw new ForbiddenException(TURNSTILE_ERROR);
    }
  }
}
