// tests/admin-actions.test.ts — Phase G: admin server actions.
// Guards, team lifecycle, and the permission-editor last-holder block.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  __store,
  demoUserForRole,
  getCurrentUser,
  getTeamMembers,
  setCurrentUserSeed,
  type TeamMember,
  type Thread,
} from '@/lib/data';
import { can } from '@/lib/access';
import {
  assignThread,
  deactivateStaffMember,
  inviteStaffMember,
  reactivateStaffMember,
  resendInvite,
  revokeInvite,
  savePermissions,
  updateStaffClinicalRole,
} from '@/lib/actions';

let teamSnap: TeamMember[];
let overridesSnap: typeof __store.permissionOverrides;
let auditLenSnap: number;
let threadAssignees: [string, string | undefined][];

beforeEach(() => {
  // Deep snapshots so each test starts from the seed.
  teamSnap = structuredClone(__store.teamMembers);
  overridesSnap = structuredClone(__store.permissionOverrides);
  auditLenSnap = __store.auditLog.length;
  threadAssignees = __store.threads.map((t: Thread) => [t.id, t.assigneeId]);
  setCurrentUserSeed(demoUserForRole('admin'));
});

afterEach(() => {
  __store.teamMembers.length = 0;
  __store.teamMembers.push(...teamSnap);
  __store.permissionOverrides = overridesSnap;
  __store.auditLog.length = auditLenSnap;
  for (const [id, assigneeId] of threadAssignees) {
    const t = __store.threads.find((x: Thread) => x.id === id);
    if (t) t.assigneeId = assigneeId;
  }
  setCurrentUserSeed(demoUserForRole('admin'));
});

const ADMIN_ACTIONS = [
  () => inviteStaffMember({ name: 'X', email: 'x@y.z', accessRole: 'vet' }),
  () => revokeInvite('s1'),
  () => deactivateStaffMember('s1'),
  () => reactivateStaffMember('s1'),
  () => updateStaffClinicalRole('s1', 'groomer'),
  () => savePermissions({}),
] as const;

describe('admin guard', () => {
  it.each(['vet', 'staffGroomer'] as const)(
    'every admin action throws "Admin only" for %s',
    async (role) => {
      setCurrentUserSeed(demoUserForRole(role));
      expect(getCurrentUser().role).toBe(role);
      for (const run of ADMIN_ACTIONS) {
        await expect(run()).rejects.toThrow('Admin only');
      }
    },
  );

  it('a non-admin failed invite leaves the roster untouched', async () => {
    setCurrentUserSeed(demoUserForRole('vet'));
    const before = getTeamMembers().length;
    await expect(
      inviteStaffMember({ name: 'Nope', email: 'n@n.co', accessRole: 'vet' }),
    ).rejects.toThrow('Admin only');
    expect(getTeamMembers()).toHaveLength(before);
  });
});

describe('invite lifecycle', () => {
  it('invite creates an Invited member (vet → clinical vet role)', async () => {
    const m = await inviteStaffMember({
      name: 'Rosa Lim',
      email: 'rosa.lim@carepaws.test',
      accessRole: 'vet',
    });
    expect(m.status).toBe('invited');
    expect(m.role).toBe('vet');
    expect(m.loginEmail).toBe('rosa.lim@carepaws.test');
    expect(getTeamMembers().some((x) => x.id === m.id)).toBe(true);
  });

  it('invite maps staffGroomer to a non-vet clinical role, never admin', async () => {
    const m = await inviteStaffMember({
      name: 'Ben Sy',
      email: 'ben.sy@carepaws.test',
      accessRole: 'staffGroomer',
    });
    expect(['vetAssistant', 'groomer']).toContain(m.role);
  });

  it('invite validates name, email, and role', async () => {
    await expect(
      inviteStaffMember({ name: '  ', email: 'a@b.co', accessRole: 'vet' }),
    ).rejects.toThrow();
    await expect(
      inviteStaffMember({ name: 'A', email: 'not-an-email', accessRole: 'vet' }),
    ).rejects.toThrow();
    await expect(
      inviteStaffMember({
        name: 'A',
        email: 'a@b.co',
        accessRole: 'admin' as never,
      }),
    ).rejects.toThrow(/admin/i);
  });

  it('revokeInvite removes the invite (the Undo path)', async () => {
    const m = await inviteStaffMember({
      name: 'Undo Me',
      email: 'undo@carepaws.test',
      accessRole: 'vet',
    });
    await revokeInvite(m.id);
    expect(getTeamMembers().some((x) => x.id === m.id)).toBe(false);
  });

  it('revokeInvite refuses non-invited members', async () => {
    await expect(revokeInvite('s1')).rejects.toThrow(/pending invites/);
  });

  it('groomer invited directly; seed mode returns no accept token', async () => {
    const m = await inviteStaffMember({
      name: 'Gio Lim',
      email: 'gio.lim@carepaws.test',
      accessRole: 'staffGroomer',
      clinicalRole: 'groomer',
    });
    expect(m.status).toBe('invited');
    expect(m.role).toBe('groomer');
    expect(m.focus).toBe('Groomer');
    // Accept links are live-API only; seed invite carries no token.
    expect(m.inviteToken).toBeUndefined();
    expect(m.inviteExpiresAt).toBeUndefined();
    await expect(
      inviteStaffMember({
        name: 'X', email: 'x@b.co',
        accessRole: 'vet', clinicalRole: 'groomer',
      }),
    ).rejects.toThrow(/Veterinarian/);
    await expect(
      inviteStaffMember({
        name: 'X', email: 'x@b.co',
        accessRole: 'staffGroomer', clinicalRole: 'vet',
      }),
    ).rejects.toThrow(/Vet Assistant or Groomer/);
  });

  it('resendInvite validates pending state; invited cannot deactivate/reactivate', async () => {
    const m = await inviteStaffMember({
      name: 'Resend Me',
      email: 'resend@carepaws.test',
      accessRole: 'staffGroomer',
    });
    const resent = await resendInvite(m.id);
    expect(resent.id).toBe(m.id);
    expect(resent.inviteToken).toBeUndefined(); // seed mode: no link
    await expect(resendInvite('s1')).rejects.toThrow(/pending invites/);
    await expect(deactivateStaffMember(m.id)).rejects.toThrow(/revoke the invite/);
    await expect(reactivateStaffMember(m.id)).rejects.toThrow(/not deactivated/);
    expect(getTeamMembers().find((x) => x.id === m.id)?.status).toBe('invited');
  });
});

describe('deactivate / reactivate', () => {
  it('deactivate then reactivate restores active', async () => {
    await deactivateStaffMember('s2');
    expect(
      getTeamMembers().find((m) => m.id === 's2')?.status,
    ).toBe('deactivated');
    await reactivateStaffMember('s2');
    expect(getTeamMembers().find((m) => m.id === 's2')?.status).toBe('active');
  });

  it('deactivate is blocked while inbox threads are assigned', async () => {
    await assignThread('th_clinic', 's2');
    await expect(deactivateStaffMember('s2')).rejects.toThrow(/Reassign/);
    expect(getTeamMembers().find((m) => m.id === 's2')?.status).toBe('active');
  });

  it('reactivate refuses members that are not deactivated', async () => {
    await expect(reactivateStaffMember('s1')).rejects.toThrow(/not deactivated/);
  });

  it('the single admin identity can never be deactivated', async () => {
    // The admin has no team row; a row colliding with the admin identity
    // must still be rejected.
    __store.teamMembers.push({
      ...structuredClone(__store.teamMembers[0]),
      id: 's-admin',
      name: 'Joanne',
      status: 'active',
    });
    await expect(deactivateStaffMember('s-admin')).rejects.toThrow(
      /single admin/i,
    );
    await expect(updateStaffClinicalRole('s-admin', 'groomer')).rejects.toThrow(
      /single admin/i,
    );
  });
});

describe('clinical role changes', () => {
  it('updates the clinical role', async () => {
    await updateStaffClinicalRole('s3', 'vetAssistant');
    expect(getTeamMembers().find((m) => m.id === 's3')?.role).toBe(
      'vetAssistant',
    );
  });

  it('rejects non-clinical role values', async () => {
    await expect(
      updateStaffClinicalRole('s3', 'admin' as never),
    ).rejects.toThrow(/never admin/);
  });
});

describe('permission editor', () => {
  it('savePermissions applies overrides consulted by can()', async () => {
    expect(can('staffGroomer', 'bookings')).toBe(true);
    await savePermissions({ bookings: { staffGroomer: false } });
    expect(can('staffGroomer', 'bookings')).toBe(false);
    // Untouched roles keep the base matrix.
    expect(can('vet', 'bookings')).toBe(true);
    expect(can('admin', 'bookings')).toBe(true);
  });

  it('blocks removing the last clinical holder of a critical permission', async () => {
    // triageOverride: vet is the only clinical holder in the base matrix.
    await expect(
      savePermissions({ triageOverride: { vet: false } }),
    ).rejects.toThrow(/no role would keep/i);
    // …but granting ordersCancelRefund to vet first is fine, and then
    // removing it again is blocked.
    await savePermissions({ ordersCancelRefund: { vet: true } });
    expect(can('vet', 'ordersCancelRefund')).toBe(true);
    await expect(
      savePermissions({ ordersCancelRefund: { vet: false } }),
    ).rejects.toThrow(/no role would keep/i);
  });

  it('rejects locked cells and unknown capabilities', async () => {
    // Clinical authority: vet only — staffGroomer can never hold triageOverride.
    await expect(
      savePermissions({ triageOverride: { staffGroomer: true } }),
    ).rejects.toThrow(/not editable/);
    // Admin-only capabilities are not editable for clinical roles.
    await expect(
      savePermissions({ teamManage: { vet: true } }),
    ).rejects.toThrow(/not editable/);
    await expect(savePermissions({ nope: { vet: true } })).rejects.toThrow(
      /Unknown capability/,
    );
  });

  it('non-boolean values are rejected', async () => {
    await expect(
      savePermissions({ bookings: { vet: 'yes' as never } }),
    ).rejects.toThrow(/Invalid value/);
  });
});
