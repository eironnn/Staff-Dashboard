// tests/super-admin.test.ts — Super Admin role above the single Admin:
// full capabilities, protected row, Admin row manageable only by Super
// Admin, invite never offers admin/super admin.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  ACCESS_ROLES,
  ACCESS_ROLE_LABEL,
  NAV_ITEMS,
  PERMISSION_MATRIX,
  can,
  canManageTeamMember,
  isAccessRole,
  notificationPrefKinds,
  notificationVisible,
  requireAdmin,
  visibleNav,
  type Capability,
} from '@/lib/access';
import {
  NOTIFICATION_KINDS,
  __store,
  demoUserForRole,
  getActiveTeamMembers,
  getNotificationPrefs,
  getTeamMembers,
  getUserProfile,
  setCurrentUserSeed,
  type ClinicNotification,
  type TeamMember,
} from '@/lib/data';
import { mapNotification, mapTeamMember } from '@/lib/mappers';
import { accessRoleFor, demoUserForDto, getSessionUser } from '@/lib/session';
import type { PublicUserDto } from '@/lib/api';
import {
  deactivateStaffMember,
  inviteStaffMember,
  reactivateStaffMember,
  resendInvite,
  revokeInvite,
  updateStaffClinicalRole,
} from '@/lib/actions';

describe('super admin access model', () => {
  it('sits above admin with its own label', () => {
    expect(ACCESS_ROLES).toEqual(['superAdmin', 'admin', 'vet', 'staffGroomer']);
    expect(ACCESS_ROLE_LABEL.superAdmin).toBe('Super Admin');
    expect(isAccessRole('superAdmin')).toBe(true);
    expect(isAccessRole('superadmin')).toBe(false);
  });

  it('holds every capability, including locked cells and availabilityOwn', () => {
    for (const cap of Object.keys(PERMISSION_MATRIX) as Capability[]) {
      expect(PERMISSION_MATRIX[cap].superAdmin).toBe(true);
      expect(can('superAdmin', cap)).toBe(true);
    }
    expect(can('superAdmin', 'availabilityOwn')).toBe(true);
    expect(can('admin', 'availabilityOwn')).toBe(false);
  });

  it('permission overrides never apply to super admin', () => {
    const snap = structuredClone(__store.permissionOverrides);
    try {
      // Tampered override shape: even a superAdmin cell is ignored.
      __store.permissionOverrides = {
        bookings: { vet: false },
      } as typeof __store.permissionOverrides;
      (
        __store.permissionOverrides.bookings as Record<string, boolean>
      ).superAdmin = false;
      expect(can('superAdmin', 'bookings')).toBe(true);
      expect(can('vet', 'bookings')).toBe(false);
    } finally {
      __store.permissionOverrides = snap;
    }
  });

  it('sees every nav item and passes requireAdmin', () => {
    expect(visibleNav('superAdmin').map((i) => i.href)).toEqual(
      NAV_ITEMS.map((i) => i.href),
    );
    expect(() => requireAdmin(demoUserForRole('superAdmin'))).not.toThrow();
    expect(() => requireAdmin(demoUserForRole('admin'))).not.toThrow();
    expect(() => requireAdmin(demoUserForRole('vet'))).toThrow('Admin only');
  });

  it('team-target rules: SA row protected, Admin row SA-only', () => {
    for (const actor of ACCESS_ROLES) {
      expect(canManageTeamMember(actor, 'superAdmin')).toBe(false);
    }
    expect(canManageTeamMember('superAdmin', 'admin')).toBe(true);
    expect(canManageTeamMember('admin', 'admin')).toBe(false);
    expect(canManageTeamMember('vet', 'admin')).toBe(false);
    expect(canManageTeamMember('admin', 'vet')).toBe(true);
    expect(canManageTeamMember('superAdmin', 'staffGroomer')).toBe(true);
    expect(canManageTeamMember('vet', 'staffGroomer')).toBe(false);
    expect(canManageTeamMember('admin', undefined)).toBe(true);
  });
});

describe('super admin notifications', () => {
  const base: ClinicNotification = {
    id: 'n1',
    kind: 'team',
    title: 't',
    body: 'b',
    at: '2026-12-29T09:00:00',
    read: false,
    href: '/admin/team',
  };

  it('sees every notification, like admin', () => {
    expect(notificationVisible('superAdmin', base)).toBe(true);
    expect(
      notificationVisible(
        'superAdmin',
        { ...base, kind: 'order', recipientUserId: 'someone-else' },
        null,
      ),
    ).toBe(true);
    expect(
      notificationVisible(
        'superAdmin',
        { ...base, kind: 'inbox', actorId: 'sa1' },
        'sa1',
      ),
    ).toBe(true);
    expect(
      notificationVisible('superAdmin', {
        ...base,
        kind: 'booking',
        recipientRole: 'staffGroomer',
      }),
    ).toBe(true);
  });

  it('preference kinds cover every kind', () => {
    expect(notificationPrefKinds('superAdmin').map((p) => p.kind)).toEqual([
      ...NOTIFICATION_KINDS,
    ]);
    expect(
      Object.values(getNotificationPrefs().superAdmin).every(Boolean),
    ).toBe(true);
  });
});

describe('super admin session + seed data', () => {
  const dto: PublicUserDto = {
    id: 'sa-1',
    email: 'superadmin@carepaws.test',
    name: 'Super Admin',
    role: 'SUPER_ADMIN',
    clinicalRole: null,
    status: 'ACTIVE',
    initials: 'SA',
    photoUrl: null,
  };

  it('maps SUPER_ADMIN dto to superAdmin with no clinical staffId', () => {
    expect(accessRoleFor(dto)).toBe('superAdmin');
    expect(demoUserForDto(dto)).toEqual({
      role: 'superAdmin',
      staffId: null,
      name: 'Super Admin',
      photoUrl: undefined,
    });
    expect(
      demoUserForDto({ ...dto, id: 'a-1', role: 'ADMIN', name: 'Joanne' })
        .staffId,
    ).toBeNull();
  });

  it('seed demo user/profile exist; current user stays admin by default shape', () => {
    const sa = demoUserForRole('superAdmin');
    expect(sa).toMatchObject({
      role: 'superAdmin',
      staffId: null,
      name: 'Super Admin',
    });
    expect(sa.photoUrl).toBeUndefined();
    expect(getUserProfile('superAdmin').email).toBe(
      'superadmin@carepaws.test',
    );
    expect(demoUserForRole('admin').name).toBe('Joanne');
  });

  it('seed-mode session dto maps superAdmin back to SUPER_ADMIN', async () => {
    setCurrentUserSeed(demoUserForRole('superAdmin'));
    try {
      const session = await getSessionUser();
      expect(session?.dto.role).toBe('SUPER_ADMIN');
      expect(session?.dto.id).toBe('seed-super-admin');
      expect(session?.user.role).toBe('superAdmin');
    } finally {
      setCurrentUserSeed(demoUserForRole('admin'));
    }
  });

  it('seed roster carries protected rows outside the clinical pool', () => {
    const team = getTeamMembers();
    expect(team.find((m) => m.accessRole === 'superAdmin')).toMatchObject({
      name: 'Super Admin',
      loginEmail: 'superadmin@carepaws.test',
      status: 'active',
    });
    expect(team.find((m) => m.accessRole === 'admin')).toMatchObject({
      name: 'Joanne',
      status: 'active',
    });
    const activeIds = getActiveTeamMembers().map((m) => m.id);
    expect(activeIds).toEqual(expect.arrayContaining(['s1', 's2', 's3']));
    expect(activeIds).not.toContain('seed-admin');
    expect(activeIds).not.toContain('seed-super-admin');
  });
});

describe('super admin mappers', () => {
  it('recipientRole maps SUPER_ADMIN/superAdmin distinctly', () => {
    const row = {
      id: 'n1',
      kind: 'TEAM',
      title: 't',
      body: 'b',
      at: '2026-12-29T02:00:00.000Z',
      read: false,
      href: '/admin/team',
    };
    expect(
      mapNotification({ ...row, recipientRole: 'SUPER_ADMIN' }).recipientRole,
    ).toBe('superAdmin');
    expect(
      mapNotification({ ...row, recipientRole: 'superAdmin' }).recipientRole,
    ).toBe('superAdmin');
    expect(
      mapNotification({ ...row, recipientRole: 'ADMIN' }).recipientRole,
    ).toBe('admin');
  });

  it('team rows map accessRole distinctly, never collapsing to clinical', () => {
    const mk = (role: string, clinicalRole: string | null) =>
      mapTeamMember({
        id: `id-${role}`,
        name: role,
        email: `${role.toLowerCase()}@carepaws.test`,
        role,
        clinicalRole,
        status: 'ACTIVE',
        initials: null,
        photoUrl: null,
      });
    expect(mk('SUPER_ADMIN', null).accessRole).toBe('superAdmin');
    expect(mk('ADMIN', null).accessRole).toBe('admin');
    expect(mk('DOCTOR', 'VET').accessRole).toBe('vet');
    expect(mk('STAFF_GROOMER', 'GROOMER').accessRole).toBe('staffGroomer');
    expect(mk('SUPER_ADMIN', null).loginEmail).toBe(
      'super_admin@carepaws.test',
    );
  });
});

describe('seed team-action guards', () => {
  let teamSnap: TeamMember[];
  let auditLenSnap: number;

  beforeEach(() => {
    teamSnap = structuredClone(__store.teamMembers);
    auditLenSnap = __store.auditLog.length;
    setCurrentUserSeed(demoUserForRole('admin'));
  });

  afterEach(() => {
    __store.teamMembers.length = 0;
    __store.teamMembers.push(...teamSnap);
    __store.auditLog.length = auditLenSnap;
    setCurrentUserSeed(demoUserForRole('admin'));
  });

  it('admin cannot touch the super admin row', async () => {
    await expect(deactivateStaffMember('seed-super-admin')).rejects.toThrow(
      /Super Admin account is protected/,
    );
    await expect(reactivateStaffMember('seed-super-admin')).rejects.toThrow(
      /protected/,
    );
    await expect(
      updateStaffClinicalRole('seed-super-admin', 'vet'),
    ).rejects.toThrow(/protected/);
    await expect(resendInvite('seed-super-admin')).rejects.toThrow(
      /protected/,
    );
    await expect(revokeInvite('seed-super-admin')).rejects.toThrow(
      /protected/,
    );
  });

  it('admin cannot touch the admin row; super admin can manage it', async () => {
    await expect(deactivateStaffMember('seed-admin')).rejects.toThrow(
      /only be changed by the Super Admin/,
    );
    await expect(updateStaffClinicalRole('seed-admin', 'vet')).rejects.toThrow(
      /only be changed by the Super Admin/,
    );

    setCurrentUserSeed(demoUserForRole('superAdmin'));
    await updateStaffClinicalRole('seed-admin', 'vet');
    expect(
      getTeamMembers().find((m) => m.id === 'seed-admin')?.role,
    ).toBe('vet');
    await deactivateStaffMember('seed-admin');
    expect(
      getTeamMembers().find((m) => m.id === 'seed-admin')?.status,
    ).toBe('deactivated');
    await reactivateStaffMember('seed-admin');
    expect(
      getTeamMembers().find((m) => m.id === 'seed-admin')?.status,
    ).toBe('active');
  });

  it('super admin cannot touch its own protected row', async () => {
    setCurrentUserSeed(demoUserForRole('superAdmin'));
    await expect(deactivateStaffMember('seed-super-admin')).rejects.toThrow(
      /protected/,
    );
    await expect(
      updateStaffClinicalRole('seed-super-admin', 'groomer'),
    ).rejects.toThrow(/protected/);
  });

  it('invite never grants admin or super admin, even for super admin', async () => {
    setCurrentUserSeed(demoUserForRole('superAdmin'));
    await expect(
      inviteStaffMember({
        name: 'Nope',
        email: 'nope@carepaws.test',
        accessRole: 'superAdmin' as never,
      }),
    ).rejects.toThrow(/super admin roles cannot be granted/);
    await expect(
      inviteStaffMember({
        name: 'Nope',
        email: 'nope@carepaws.test',
        accessRole: 'admin' as never,
      }),
    ).rejects.toThrow(/cannot be granted/);
    const invited = await inviteStaffMember({
      name: 'New Vet',
      email: 'new.vet@carepaws.test',
      accessRole: 'vet',
    });
    expect(invited.accessRole).toBe('vet');
  });
});
