import { resolveSuperAdminSeed } from './seed';

const none = { superAdminEmail: null, emailOwnerRole: null } as const;
const good = {
  SUPER_ADMIN_EMAIL: 'super@carepaws.test',
  SUPER_ADMIN_PASSWORD: 'a-long-enough-password',
};

describe('resolveSuperAdminSeed (env gating, never throws)', () => {
  it('both absent -> skip with the not-configured info message', () => {
    expect(resolveSuperAdminSeed({}, none)).toEqual({
      action: 'skip',
      level: 'info',
      message:
        'Super admin not configured ' +
        '(SUPER_ADMIN_EMAIL/SUPER_ADMIN_PASSWORD unset) — skipping.',
    });
  });

  it('both blank / placeholders -> skip info', () => {
    for (const env of [
      { SUPER_ADMIN_EMAIL: '', SUPER_ADMIN_PASSWORD: '' },
      { SUPER_ADMIN_EMAIL: '  ', SUPER_ADMIN_PASSWORD: '   ' },
      { SUPER_ADMIN_EMAIL: '<set-me>', SUPER_ADMIN_PASSWORD: '<set-me>' },
    ]) {
      expect(resolveSuperAdminSeed(env, none)).toMatchObject({
        action: 'skip', level: 'info',
      });
    }
  });

  it('exactly one set -> skip error (either direction)', () => {
    expect(
      resolveSuperAdminSeed({ SUPER_ADMIN_EMAIL: good.SUPER_ADMIN_EMAIL }, none),
    ).toMatchObject({ action: 'skip', level: 'error' });
    expect(
      resolveSuperAdminSeed(
        { SUPER_ADMIN_PASSWORD: good.SUPER_ADMIN_PASSWORD }, none,
      ),
    ).toMatchObject({ action: 'skip', level: 'error' });
    expect(
      resolveSuperAdminSeed(
        { SUPER_ADMIN_EMAIL: '', SUPER_ADMIN_PASSWORD: good.SUPER_ADMIN_PASSWORD },
        none,
      ),
    ).toMatchObject({ action: 'skip', level: 'error' });
  });

  it('invalid email -> skip error', () => {
    expect(
      resolveSuperAdminSeed({ ...good, SUPER_ADMIN_EMAIL: 'not-an-email' }, none),
    ).toMatchObject({ action: 'skip', level: 'error' });
  });

  it('password under 12 chars -> skip error, password never echoed', () => {
    const decision = resolveSuperAdminSeed(
      { ...good, SUPER_ADMIN_PASSWORD: 'short-pw' }, none,
    );
    expect(decision).toMatchObject({ action: 'skip', level: 'error' });
    expect(JSON.stringify(decision)).not.toContain('short-pw');
  });

  it('existing super admin with a different email -> skip, never a second', () => {
    const decision = resolveSuperAdminSeed(good, {
      superAdminEmail: 'other@carepaws.test',
      emailOwnerRole: null,
    });
    expect(decision).toMatchObject({ action: 'skip', level: 'error' });
    if (decision.action === 'skip') {
      expect(decision.message).toMatch(/already the single super admin/);
    }
  });

  it('email owned by a non-super-admin account -> skip, never hijack', () => {
    for (const role of ['ADMIN', 'DOCTOR', 'STAFF_GROOMER'] as const) {
      const decision = resolveSuperAdminSeed(good, {
        superAdminEmail: null,
        emailOwnerRole: role,
      });
      expect(decision).toMatchObject({ action: 'skip', level: 'error' });
      if (decision.action === 'skip') {
        expect(decision.message).toMatch(/refusing to hijack/);
      }
    }
  });

  it('happy path: fresh super admin, name defaults, email normalized', () => {
    expect(
      resolveSuperAdminSeed(
        { ...good, SUPER_ADMIN_EMAIL: '  Super@CarePaws.test ' }, none,
      ),
    ).toEqual({
      action: 'upsert',
      email: 'super@carepaws.test',
      password: good.SUPER_ADMIN_PASSWORD,
      name: 'Super Admin',
    });
  });

  it('happy path: same-email re-seed upserts (password reset to env)', () => {
    expect(
      resolveSuperAdminSeed(
        { ...good, SUPER_ADMIN_NAME: '  Lester  ' },
        { superAdminEmail: 'SUPER@carepaws.test', emailOwnerRole: 'SUPER_ADMIN' },
      ),
    ).toEqual({
      action: 'upsert',
      email: 'super@carepaws.test',
      password: good.SUPER_ADMIN_PASSWORD,
      name: 'Lester',
    });
  });
});
