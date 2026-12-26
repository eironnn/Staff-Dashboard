import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { User } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../comms/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import type { AuthenticatedUser } from './authenticated-user';
import { TurnstileService } from './turnstile.service';

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: User['role'];
  clinicalRole: User['clinicalRole'];
  status: User['status'];
  initials: string | null;
  photoUrl: string | null;
}

export interface AuthSession {
  user: PublicUser;
  accessToken: string;
  refreshToken: string;
}

const LOGIN_ERROR = 'Email or password is incorrect.';

/** Precomputed bcrypt hash compared against when the email is unknown,
 *  so unknown-email and wrong-password take the same time (no account
 *  enumeration by timing). Not a real credential. */
const DUMMY_PASSWORD_HASH =
  '$2b$12$esi070izZ7vValFNgKMDs.iFdSF3ZUL0SwcfML73PWDKCOcEGd0zu';

/** Account-level login lockout (hacker-checklist #9): after this many
 *  failed attempts for one email+IP inside the window, further attempts
 *  get the same generic error until the window passes — even with the
 *  correct password. In-memory: correct for the single Render instance;
 *  a multi-instance deploy should move this to Redis/DB. */
export const LOGIN_MAX_FAILURES = 10;
export const LOGIN_LOCKOUT_MS = 15 * 60 * 1000;

/** One generic error for every bad invite link (unknown / expired /
 *  reused / not pending) so the endpoint cannot be used to probe which
 *  tokens exist. */
export const INVITE_ERROR =
  'This invite link is invalid or has expired. Ask your admin to resend it.';

/** Invite links live 7 days from invite/resend. */
export const INVITE_TTL_DAYS = 7;

export function toPublicUser(user: User): PublicUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    clinicalRole: user.clinicalRole,
    status: user.status,
    initials: user.initials,
    photoUrl: user.photoUrl,
  };
}

/** SHA-256 hex of an opaque token. Only hashes are ever stored
 *  (refresh tokens and invite tokens alike). */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * Mint an invite accept token: 32 random bytes as 64 hex chars. The
 * plaintext is returned to the admin exactly once (invite/resend
 * response) and never stored or logged; the row keeps only the hash.
 */
export function newInviteToken(): {
  token: string;
  tokenHash: string;
  expiresAt: Date;
} {
  const token = randomBytes(32).toString('hex');
  return {
    token,
    tokenHash: hashToken(token),
    expiresAt: new Date(Date.now() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000),
  };
}

@Injectable()
export class AuthService {
  private readonly loginFailures = new Map<
    string,
    { count: number; firstAt: number }
  >();

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    // Optional so unit tests can construct AuthService directly; Nest
    // always provides it (AuthModule). Absent = bot check skipped.
    @Optional() private readonly turnstile?: TurnstileService,
  ) {}

  async login(
    email: string,
    password: string,
    turnstileToken?: string,
    remoteIp?: string,
  ): Promise<AuthSession> {
    // Bot check first, before any account lookup or password compare,
    // so automated attempts never reach the credential path. No-op
    // until TURNSTILE_SECRET_KEY is configured.
    await this.turnstile?.verify(turnstileToken, remoteIp);
    const lockKey = `${email.toLowerCase()}|${remoteIp ?? 'unknown'}`;
    const failures = this.loginFailures.get(lockKey);
    if (
      failures &&
      failures.count >= LOGIN_MAX_FAILURES &&
      Date.now() - failures.firstAt < LOGIN_LOCKOUT_MS
    ) {
      throw new UnauthorizedException(LOGIN_ERROR);
    }
    const user = await this.prisma.user.findUnique({
      where: { email: email.toLowerCase() },
    });
    // Same generic error + same bcrypt cost for unknown email and wrong
    // password (no enumeration by message or timing).
    const passwordOk = await bcrypt.compare(
      password,
      user?.passwordHash ?? DUMMY_PASSWORD_HASH,
    );
    if (!user || !passwordOk) {
      const now = Date.now();
      const entry =
        failures && now - failures.firstAt < LOGIN_LOCKOUT_MS
          ? failures
          : { count: 0, firstAt: now };
      entry.count += 1;
      this.loginFailures.set(lockKey, entry);
      throw new UnauthorizedException(LOGIN_ERROR);
    }
    this.loginFailures.delete(lockKey);
    // A pending invite has no usable password yet; answer with the same
    // generic credential error so login never reveals invite state.
    if (user.status === 'INVITED') {
      throw new UnauthorizedException(LOGIN_ERROR);
    }
    if (user.status !== 'ACTIVE') {
      throw new ForbiddenException('Account is deactivated.');
    }
    const session = await this.issueTokens(user, randomUUID());
    await this.audit.record({
      actorId: user.id,
      actorName: user.name,
      action: 'Signed in',
      target: 'Auth',
      detail: `${user.name} signed in as ${user.role}.`,
    });
    return session;
  }

  /**
   * Accept a team invite: exchange the one-time token for a password and
   * an ACTIVE account, then auto-login. Every failure (unknown, expired,
   * already used, account no longer pending) returns the same generic
   * error. The conditional updateMany makes the token single-use even
   * under concurrent accepts: only one writer can match
   * id + hash + INVITED + unexpired.
   */
  async acceptInvite(token: string, password: string): Promise<AuthSession> {
    if (!password || password.length < 8 || password.length > 200) {
      throw new BadRequestException('Use at least 8 characters.');
    }
    const tokenHash = hashToken(token ?? '');
    const user = await this.prisma.user.findUnique({
      where: { inviteTokenHash: tokenHash },
    });
    const now = new Date();
    if (
      !user ||
      user.status !== 'INVITED' ||
      !user.inviteExpiresAt ||
      user.inviteExpiresAt.getTime() <= now.getTime()
    ) {
      throw new UnauthorizedException(INVITE_ERROR);
    }
    const passwordHash = await bcrypt.hash(password, 12);
    const { count } = await this.prisma.user.updateMany({
      where: {
        id: user.id,
        inviteTokenHash: tokenHash,
        status: 'INVITED',
        inviteExpiresAt: { gt: now },
      },
      data: {
        passwordHash,
        status: 'ACTIVE',
        inviteTokenHash: null,
        inviteExpiresAt: null,
      },
    });
    if (count !== 1) throw new UnauthorizedException(INVITE_ERROR);
    const activated = await this.prisma.user.findUnique({
      where: { id: user.id },
    });
    if (!activated) throw new UnauthorizedException(INVITE_ERROR);
    const session = await this.issueTokens(activated, randomUUID());
    await this.audit.record({
      actorId: activated.id,
      actorName: activated.name,
      action: 'Accepted invite',
      target: 'Auth',
      detail: `${activated.name} accepted their invite and set a password.`,
    });
    // The invite is no longer pending.
    await this.notifications.retractSafe({
      sourceRef: `user:${activated.id}`, event: 'invite-pending',
    });
    return session;
  }

  /**
   * Rotate a refresh token. Presenting an already-revoked token is treated as
   * theft: the entire token family is revoked.
   */
  async refresh(refreshToken: string): Promise<AuthSession> {
    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: hashToken(refreshToken) },
      include: { user: true },
    });
    if (!stored) throw new UnauthorizedException('Session is no longer valid.');

    if (stored.revokedAt) {
      await this.prisma.refreshToken.updateMany({
        where: { familyId: stored.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.audit.record({
        actorId: stored.userId,
        actorName: stored.user.name,
        action: 'Refresh token reuse detected',
        target: 'Auth',
        detail: 'Revoked refresh token presented again; whole family revoked.',
      });
      throw new UnauthorizedException('Session is no longer valid.');
    }
    if (stored.expiresAt.getTime() <= Date.now()) {
      throw new UnauthorizedException('Session has expired. Sign in again.');
    }
    if (stored.user.status !== 'ACTIVE') {
      throw new ForbiddenException('Account is deactivated.');
    }

    const session = await this.issueTokens(stored.user, stored.familyId);
    await this.prisma.refreshToken.update({
      where: { id: stored.id },
      data: { revokedAt: new Date() },
    });
    return session;
  }

  async logout(user: AuthenticatedUser, refreshToken?: string): Promise<void> {
    if (refreshToken) {
      const stored = await this.prisma.refreshToken.findUnique({
        where: { tokenHash: hashToken(refreshToken) },
      });
      if (stored && stored.userId === user.id) {
        await this.prisma.refreshToken.updateMany({
          where: { familyId: stored.familyId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
    } else {
      // No token presented: revoke every live session for the user.
      await this.prisma.refreshToken.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    await this.audit.record({
      actorId: user.id,
      actorName: user.name,
      action: 'Signed out',
      target: 'Auth',
      detail: `${user.name} signed out.`,
    });
  }

  /**
   * Change own password: verify current (bcrypt), enforce the Settings
   * 8-character rule, revoke every refresh family so other sessions die.
   */
  async changePassword(
    user: AuthenticatedUser,
    currentPassword: string,
    newPassword: string,
  ): Promise<{ ok: true }> {
    if (!newPassword || newPassword.length < 8) {
      throw new BadRequestException('Use at least 8 characters.');
    }
    const stored = await this.prisma.user.findUnique({
      where: { id: user.id },
    });
    if (!stored) throw new UnauthorizedException('Session is no longer valid.');
    if (!(await bcrypt.compare(currentPassword, stored.passwordHash))) {
      throw new BadRequestException('Current password is incorrect.');
    }
    const passwordHash = await bcrypt.hash(newPassword, 12);
    await this.prisma.user.update({
      where: { id: user.id },
      data: { passwordHash },
    });
    await this.prisma.refreshToken.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await this.audit.record({
      actorId: user.id,
      actorName: user.name,
      action: 'Changed password',
      target: 'Auth',
      detail: `${user.name} changed their password; sessions revoked.`,
    });
    return { ok: true };
  }

  async me(userId: string): Promise<PublicUser> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('Session is no longer valid.');
    return toPublicUser(user);
  }

  private async issueTokens(user: User, familyId: string): Promise<AuthSession> {
    const accessToken = await this.jwt.signAsync({
      sub: user.id,
      email: user.email,
      role: user.role,
    });
    const refreshToken = randomBytes(64).toString('hex');
    const ttlDays = Number(
      this.config.get<string>('REFRESH_TOKEN_TTL_DAYS') ?? 30,
    );
    await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: hashToken(refreshToken),
        familyId,
        expiresAt: new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000),
      },
    });
    return { user: toPublicUser(user), accessToken, refreshToken };
  }
}
