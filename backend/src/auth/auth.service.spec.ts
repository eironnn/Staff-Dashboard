import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { createHash } from 'crypto';
import { AuthService } from './auth.service';

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

async function makeUser(overrides: Record<string, unknown> = {}) {
  return {
    id: 'u1',
    email: 'joanne@carepaws.test',
    passwordHash: await bcrypt.hash('correct-password', 4),
    name: 'Joanne',
    role: 'ADMIN',
    clinicalRole: null,
    status: 'ACTIVE',
    initials: 'J',
    photoUrl: null,
    ...overrides,
  };
}

function makeService(prisma: Record<string, unknown>) {
  const jwt = { signAsync: jest.fn().mockResolvedValue('access-token') };
  const config = { get: jest.fn().mockReturnValue('30') };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const notifications = {
    retractSafe: jest.fn().mockResolvedValue(undefined),
  };
  const service = new AuthService(
    prisma as never,
    jwt as never,
    config as never,
    audit as never,
    notifications as never,
  );
  return { service, jwt, audit };
}

describe('AuthService.login', () => {
  it('returns a session and never leaks the password hash', async () => {
    const user = await makeUser();
    const prisma = {
      user: { findUnique: jest.fn().mockResolvedValue(user) },
      refreshToken: { create: jest.fn().mockResolvedValue({}) },
    };
    const { service, audit } = makeService(prisma);

    const session = await service.login(user.email, 'correct-password');

    expect(session.accessToken).toBe('access-token');
    expect(session.refreshToken).toHaveLength(128);
    expect(session.user.email).toBe(user.email);
    expect(JSON.stringify(session)).not.toContain('passwordHash');
    // Only the hash of the refresh token is stored.
    const stored = prisma.refreshToken.create.mock.calls[0][0].data;
    expect(stored.tokenHash).toBe(sha256(session.refreshToken));
    expect(audit.record).toHaveBeenCalled();
  });

  it('rejects a wrong password with the generic error', async () => {
    const user = await makeUser();
    const prisma = {
      user: { findUnique: jest.fn().mockResolvedValue(user) },
      refreshToken: { create: jest.fn() },
    };
    const { service } = makeService(prisma);
    await expect(service.login(user.email, 'wrong')).rejects.toThrow(
      new UnauthorizedException('Email or password is incorrect.'),
    );
  });

  it('rejects an unknown email with the identical generic error', async () => {
    const prisma = {
      user: { findUnique: jest.fn().mockResolvedValue(null) },
      refreshToken: { create: jest.fn() },
    };
    const { service } = makeService(prisma);
    await expect(
      service.login('nobody@carepaws.test', 'whatever'),
    ).rejects.toThrow(
      new UnauthorizedException('Email or password is incorrect.'),
    );
  });

  it('pending invites get the generic credential error, never invite state', async () => {
    const user = await makeUser({ status: 'INVITED' });
    const prisma = {
      user: { findUnique: jest.fn().mockResolvedValue(user) },
      refreshToken: { create: jest.fn() },
    };
    const { service } = makeService(prisma);
    await expect(
      service.login(user.email, 'correct-password'),
    ).rejects.toThrow(
      new UnauthorizedException('Email or password is incorrect.'),
    );
  });

  it('refuses deactivated accounts', async () => {
    const user = await makeUser({ status: 'DEACTIVATED' });
    const prisma = {
      user: { findUnique: jest.fn().mockResolvedValue(user) },
      refreshToken: { create: jest.fn() },
    };
    const { service } = makeService(prisma);
    await expect(
      service.login(user.email, 'correct-password'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('AuthService.refresh', () => {
  it('rotates: issues a new pair in the same family and revokes the old token', async () => {
    const user = await makeUser();
    const stored = {
      id: 'rt1',
      userId: user.id,
      familyId: 'fam1',
      revokedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
      user,
    };
    const prisma = {
      refreshToken: {
        findUnique: jest.fn().mockResolvedValue(stored),
        create: jest.fn().mockResolvedValue({}),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn(),
      },
    };
    const { service } = makeService(prisma);

    const session = await service.refresh('old-refresh-token');

    expect(session.refreshToken).not.toBe('old-refresh-token');
    expect(prisma.refreshToken.create.mock.calls[0][0].data.familyId).toBe(
      'fam1',
    );
    expect(prisma.refreshToken.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'rt1' } }),
    );
  });

  it('reuse of a revoked token revokes the whole family', async () => {
    const user = await makeUser();
    const stored = {
      id: 'rt1',
      userId: user.id,
      familyId: 'fam1',
      revokedAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
      user,
    };
    const prisma = {
      refreshToken: {
        findUnique: jest.fn().mockResolvedValue(stored),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 2 }),
      },
    };
    const { service, audit } = makeService(prisma);

    await expect(service.refresh('stolen-token')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { familyId: 'fam1', revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
    expect(audit.record).toHaveBeenCalled();
  });

  it('rejects expired tokens', async () => {
    const user = await makeUser();
    const prisma = {
      refreshToken: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'rt1',
          userId: user.id,
          familyId: 'fam1',
          revokedAt: null,
          expiresAt: new Date(Date.now() - 1000),
          user,
        }),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
    };
    const { service } = makeService(prisma);
    await expect(service.refresh('expired')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});

describe('AuthService.acceptInvite', () => {
  const TOKEN = 'fixture-invite-token-0123456789abcdef';
  const GENERIC =
    'This invite link is invalid or has expired. Ask your admin to resend it.';

  async function invitedUser(overrides: Record<string, unknown> = {}) {
    return makeUser({
      id: 'u-inv',
      email: 'gio@carepaws.test',
      name: 'Gio Lim',
      role: 'STAFF_GROOMER',
      clinicalRole: 'GROOMER',
      status: 'INVITED',
      inviteTokenHash: sha256(TOKEN),
      inviteExpiresAt: new Date(Date.now() + 60_000),
      ...overrides,
    });
  }

  it('happy path: ACTIVE, token cleared, password verifies, session issued', async () => {
    const invited = await invitedUser();
    const activated = {
      ...invited, status: 'ACTIVE',
      inviteTokenHash: null, inviteExpiresAt: null,
    };
    const prisma = {
      user: {
        findUnique: jest.fn()
          .mockResolvedValueOnce(invited)
          .mockResolvedValueOnce(activated),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      refreshToken: { create: jest.fn().mockResolvedValue({}) },
    };
    const { service, audit } = makeService(prisma);

    const session = await service.acceptInvite(TOKEN, 'new-password-1');

    expect(session.user.status).toBe('ACTIVE');
    expect(session.accessToken).toBe('access-token');
    expect(session.refreshToken).toHaveLength(128);
    const call = prisma.user.updateMany.mock.calls[0][0];
    // Race-safe conditional write: id + hash + INVITED + unexpired.
    expect(call.where).toMatchObject({
      id: 'u-inv',
      inviteTokenHash: sha256(TOKEN),
      status: 'INVITED',
    });
    expect(call.where.inviteExpiresAt.gt).toBeInstanceOf(Date);
    expect(call.data.status).toBe('ACTIVE');
    expect(call.data.inviteTokenHash).toBeNull();
    expect(call.data.inviteExpiresAt).toBeNull();
    await expect(
      bcrypt.compare('new-password-1', call.data.passwordHash),
    ).resolves.toBe(true);
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ actorId: 'u-inv', action: 'Accepted invite' }),
    );
  });

  it('unknown, expired, reused and non-pending all fail identically', async () => {
    const cases: Array<Record<string, unknown> | null> = [
      null, // unknown / already used (hash cleared) / rotated away
      await invitedUser({ inviteExpiresAt: new Date(Date.now() - 1000) }),
      await invitedUser({ inviteExpiresAt: null }),
      await invitedUser({ status: 'ACTIVE' }),
      await invitedUser({ status: 'DEACTIVATED' }),
    ];
    for (const row of cases) {
      const prisma = {
        user: {
          findUnique: jest.fn().mockResolvedValue(row),
          updateMany: jest.fn(),
        },
        refreshToken: { create: jest.fn() },
      };
      const { service } = makeService(prisma);
      await expect(service.acceptInvite(TOKEN, 'new-password-1'))
        .rejects.toThrow(new UnauthorizedException(GENERIC));
      expect(prisma.user.updateMany).not.toHaveBeenCalled();
    }
  });

  it('losing the accept race (count 0) fails generically', async () => {
    const invited = await invitedUser();
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue(invited),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      refreshToken: { create: jest.fn() },
    };
    const { service } = makeService(prisma);
    await expect(service.acceptInvite(TOKEN, 'new-password-1'))
      .rejects.toThrow(new UnauthorizedException(GENERIC));
    expect(prisma.refreshToken.create).not.toHaveBeenCalled();
  });

  it('short passwords are refused before any lookup', async () => {
    const prisma = {
      user: { findUnique: jest.fn(), updateMany: jest.fn() },
      refreshToken: { create: jest.fn() },
    };
    const { service } = makeService(prisma);
    await expect(service.acceptInvite(TOKEN, 'short'))
      .rejects.toThrow('at least 8 characters');
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });
});
