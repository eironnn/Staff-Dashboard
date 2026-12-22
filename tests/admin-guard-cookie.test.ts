// tests/admin-guard-cookie.test.ts — MF-1 regression: assertAdmin() must
// resolve the actor from the cp-demo-role session cookie, never from
// module-state seed. A checker proved the live bypass by replaying a
// captured inviteStaffMember POST with a staffGroomer cookie → HTTP 200,
// member created. We stub next/headers' cookies() with a non-admin role and
// prove every admin action throws 'Admin only' instead.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

let stubRole: string | undefined;

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'cp-demo-role' && stubRole !== undefined
        ? { value: stubRole }
        : undefined,
  }),
}));

import {
  __store,
  demoUserForRole,
  getTeamMembers,
  setCurrentUserSeed,
  type TeamMember,
} from '@/lib/data';
import { inviteStaffMember, revokeInvite } from '@/lib/actions';

let teamSnap: TeamMember[];
let auditLenSnap: number;

beforeEach(() => {
  teamSnap = structuredClone(__store.teamMembers);
  auditLenSnap = __store.auditLog.length;
  stubRole = 'staffGroomer';
  // The seed deliberately says admin: the cookie must win over module
  // state — that is exactly the production bypass being fixed.
  setCurrentUserSeed(demoUserForRole('admin'));
});

afterEach(() => {
  __store.teamMembers.length = 0;
  __store.teamMembers.push(...teamSnap);
  __store.auditLog.length = auditLenSnap;
  setCurrentUserSeed(demoUserForRole('admin'));
  stubRole = undefined;
});

describe('admin guard resolves the actor from the session cookie', () => {
  it.each(['vet', 'staffGroomer'] as const)(
    'inviteStaffMember throws "Admin only" with a %s cookie (even when the seed is admin)',
    async (role) => {
      stubRole = role;
      const before = getTeamMembers().length;
      await expect(
        inviteStaffMember({
          name: 'Sneaky',
          email: 'sneaky@carepaws.test',
          accessRole: 'vet',
        }),
      ).rejects.toThrow('Admin only');
      expect(getTeamMembers()).toHaveLength(before);
    },
  );

  it('revokeInvite is also blocked by a non-admin cookie', async () => {
    stubRole = 'vet';
    await expect(revokeInvite('s1')).rejects.toThrow('Admin only');
  });

  it('falls back to the seed user when there is no cookie (unit-test scope)', async () => {
    stubRole = undefined;
    setCurrentUserSeed(demoUserForRole('admin'));
    const m = await inviteStaffMember({
      name: 'Seed Admin',
      email: 'seed@carepaws.test',
      accessRole: 'vet',
    });
    expect(m.status).toBe('invited');
  });
});
