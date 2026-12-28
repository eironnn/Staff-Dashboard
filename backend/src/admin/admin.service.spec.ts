import { ForbiddenException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { createHash } from 'crypto';

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');
import { AuthService } from '../auth/auth.service';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { BillingService } from '../commerce/billing.service';
import { AdminService } from './admin.service';
import { SettingsService } from './settings.service';

const admin: AuthenticatedUser = {
  id: 'admin1', email: 'joanne@carepaws.test', name: 'Joanne',
  role: 'ADMIN', clinicalRole: null, status: 'ACTIVE',
};
const superAdmin: AuthenticatedUser = {
  id: 'sa1', email: 'super@carepaws.test', name: 'Super Admin',
  role: 'SUPER_ADMIN', clinicalRole: null, status: 'ACTIVE',
};
const doctor: AuthenticatedUser = {
  id: 'doc1', email: 'rafael@carepaws.test', name: 'Dr. Rafael Alvarez',
  role: 'DOCTOR', clinicalRole: 'VET', status: 'ACTIVE',
};

const audit = () => ({ record: jest.fn().mockResolvedValue(undefined) });
const notifications = () => ({
  emit: jest.fn().mockResolvedValue(null),
  emitSafe: jest.fn().mockResolvedValue(undefined),
  retract: jest.fn().mockResolvedValue(0),
  retractSafe: jest.fn().mockResolvedValue(undefined),
  checkStockCrossing: jest.fn().mockResolvedValue(undefined),
  checkStockCrossingSafe: jest.fn().mockResolvedValue(undefined),
});

function userRow(over: Record<string, unknown> = {}) {
  return {
    id: 'u1', email: 'new@carepaws.test', passwordHash: 'x',
    name: 'New Person', role: 'STAFF_GROOMER',
    clinicalRole: 'VET_ASSISTANT', status: 'INVITED', initials: 'NP',
    photoUrl: null, focus: 'Clinic staff', years: 0, bio: '',
    contact: 'new@carepaws.test', notificationPrefs: null,
    invitedAt: new Date(), deactivatedAt: null,
    inviteTokenHash: null, inviteExpiresAt: null,
    createdAt: new Date(), updatedAt: new Date(),
    ...over,
  };
}

function makeAdmin() {
  const prisma = {
    user: {
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockImplementation(({ data }) =>
        Promise.resolve(userRow(data))),
      update: jest.fn().mockImplementation(({ where, data }) =>
        Promise.resolve(userRow({ id: where.id, ...data }))),
      delete: jest.fn().mockResolvedValue(userRow()),
    },
    clinicSettings: {
      findUnique: jest.fn().mockResolvedValue(null),
      upsert: jest.fn().mockImplementation(({ create, update }) =>
        Promise.resolve({ ...create, ...update })),
      update: jest.fn().mockImplementation(({ data }) =>
        Promise.resolve({
          id: 'current', clinicName: 'CarePaws Veterinary Clinic',
          clinicPhone: '', clinicAddress: '', clinicHours: '',
          slotMinutes: 30, reminderLeadHours: 24,
          notifBookingRequests: true, notifTriageAlerts: true,
          notifPickupReady: true, appearance: 'system',
          permissionOverrides: null, ...data,
        })),
    },
    leaveRequest: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn(),
      create: jest.fn().mockImplementation(({ data }) =>
        Promise.resolve({
          id: 'lr-new', decidedBy: null, decidedAt: null, ...data,
        })),
      delete: jest.fn().mockResolvedValue({}),
      update: jest.fn().mockImplementation(({ where, data }) =>
        Promise.resolve({
          id: where.id, memberId: 's3', memberName: 'Ana Reyes',
          kind: 'LEAVE', startDate: '2026-11-02', endDate: '2026-11-04',
          reason: 'Family trip', status: 'PENDING', decidedBy: null,
          decidedAt: null, ...data,
        })),
    },
    auditEntry: {
      count: jest.fn().mockResolvedValue(2),
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'au2', at: new Date(), actorId: 'admin1', actorName: 'Joanne',
          action: 'Invited team member', target: 'New Person', detail: 'x',
        },
      ]),
    },
    feedback: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'fb1', ownerId: 'o1', petName: 'Biscuit', rating: 5,
          comment: 'Great', serviceId: 'sv1', createdAt: new Date(),
        },
        {
          id: 'fb7', ownerId: 'o2', petName: 'Mochi', rating: 2,
          comment: 'Rushed', serviceId: null, createdAt: new Date(),
        },
      ]),
    },
    branch: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'br-main', name: 'Main', address: 'A', phone: '1',
          hours: '9-6', sortOrder: 0,
        },
      ]),
      findUnique: jest.fn().mockResolvedValue({
        id: 'br-main', name: 'Main', address: 'A', phone: '1',
        hours: '9-6', sortOrder: 0,
      }),
      update: jest.fn().mockImplementation(({ where, data }) =>
        Promise.resolve({
          id: where.id, name: 'Main', address: 'A', ...data,
        })),
    },
  };
  return {
    service: new AdminService(prisma as never, audit() as never, notifications() as never),
    prisma,
  };
}

describe('team invite / revoke / clinical role', () => {
  it('invite creates INVITED doctor/staff, never admin', async () => {
    const { service, prisma } = makeAdmin();
    const invited = await service.invite(admin, {
      name: 'Ana Reyes', email: 'ana@carepaws.test',
      accessRole: 'staffGroomer',
    });
    expect(invited.status).toBe('INVITED');
    expect(invited.role).toBe('STAFF_GROOMER');
    expect(prisma.user.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ clinicalRole: 'VET_ASSISTANT' }),
    }));
    await expect(service.invite(admin, {
      name: 'X', email: 'x@carepaws.test', accessRole: 'admin',
    })).rejects.toThrow('admin role cannot be granted');
    await expect(service.invite(admin, {
      name: 'X', email: 'not-an-email', accessRole: 'vet',
    })).rejects.toThrow('valid email');
  });

  it('duplicate email refused; revoke only pending invites', async () => {
    const { service, prisma } = makeAdmin();
    prisma.user.findUnique.mockResolvedValue(userRow());
    await expect(service.invite(admin, {
      name: 'Ana', email: 'new@carepaws.test', accessRole: 'vet',
    })).rejects.toThrow('already has an account');

    await expect(service.revokeInvite(admin, 'u1'))
      .resolves.toEqual({ ok: true });
    prisma.user.findUnique.mockResolvedValue(userRow({ status: 'ACTIVE' }));
    await expect(service.revokeInvite(admin, 'u1'))
      .rejects.toThrow('Only pending invites can be revoked.');
  });

  it('invite returns the plaintext token once and stores only its hash, expiring in ~7 days', async () => {
    const { service, prisma } = makeAdmin();
    const before = Date.now();
    const invited = await service.invite(admin, {
      name: 'Ana Reyes', email: 'ana@carepaws.test',
      accessRole: 'staffGroomer',
    });
    expect(invited.inviteToken).toMatch(/^[0-9a-f]{64}$/);
    const data = prisma.user.create.mock.calls[0][0].data;
    expect(data.inviteTokenHash).not.toBe(invited.inviteToken);
    expect(data.inviteTokenHash).toBe(sha256(invited.inviteToken));
    const ttl = data.inviteExpiresAt.getTime() - before;
    expect(ttl).toBeGreaterThan(6.9 * 24 * 60 * 60 * 1000);
    expect(ttl).toBeLessThan(7.1 * 24 * 60 * 60 * 1000);
    expect(invited.inviteExpiresAt).toEqual(data.inviteExpiresAt);
    // The stored row shape never carries the plaintext.
    expect(JSON.stringify(data)).not.toContain(invited.inviteToken);
  });

  it('groomer can be invited directly; bad combos and admin refused', async () => {
    const { service, prisma } = makeAdmin();
    const groomer = await service.invite(admin, {
      name: 'Gio Lim', email: 'gio@carepaws.test',
      accessRole: 'staffGroomer', clinicalRole: 'groomer',
    });
    expect(groomer.role).toBe('STAFF_GROOMER');
    expect(groomer.clinicalRole).toBe('GROOMER');
    expect(prisma.user.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        clinicalRole: 'GROOMER', focus: 'Groomer',
      }),
    }));

    const alias = await service.invite(admin, {
      name: 'Gia Lim', email: 'gia@carepaws.test', accessRole: 'groomer',
    });
    expect(alias.role).toBe('STAFF_GROOMER');
    expect(alias.clinicalRole).toBe('GROOMER');

    await expect(service.invite(admin, {
      name: 'X', email: 'x@carepaws.test',
      accessRole: 'vet', clinicalRole: 'groomer',
    })).rejects.toThrow('Veterinarian clinical role');
    await expect(service.invite(admin, {
      name: 'X', email: 'x@carepaws.test',
      accessRole: 'staffGroomer', clinicalRole: 'vet',
    })).rejects.toThrow('Vet Assistant or Groomer');
    await expect(service.invite(admin, {
      name: 'X', email: 'x@carepaws.test',
      accessRole: 'admin', clinicalRole: 'groomer',
    })).rejects.toThrow('admin role cannot be granted');
    await expect(service.invite(admin, {
      name: 'X', email: 'x@carepaws.test',
      accessRole: 'groomer', clinicalRole: 'vetAssistant',
    })).rejects.toThrow('Vet Assistant or Groomer');
  });

  it('resend rotates the token (old hash replaced) and refuses non-pending', async () => {
    const { service, prisma } = makeAdmin();
    const oldHash = sha256('old-fixture-token');
    prisma.user.findUnique.mockResolvedValue(
      userRow({ inviteTokenHash: oldHash }),
    );
    const resent = await service.resendInvite(admin, 'u1');
    expect(resent.inviteToken).toMatch(/^[0-9a-f]{64}$/);
    const data = prisma.user.update.mock.calls[0][0].data;
    expect(data.inviteTokenHash).toBe(sha256(resent.inviteToken));
    expect(data.inviteTokenHash).not.toBe(oldHash);
    expect(data.inviteExpiresAt.getTime()).toBeGreaterThan(Date.now());

    prisma.user.findUnique.mockResolvedValue(userRow({ status: 'ACTIVE' }));
    await expect(service.resendInvite(admin, 'u1'))
      .rejects.toThrow('Only pending invites can be resent.');
  });

  it('invite as super admin is refused on every spelling', async () => {
    const { service, prisma } = makeAdmin();
    for (const accessRole of ['superAdmin', 'SUPER_ADMIN', 'admin', 'ADMIN']) {
      await expect(service.invite(admin, {
        name: 'X', email: 'x@carepaws.test', accessRole,
      })).rejects.toThrow('admin/super admin role cannot be granted');
      await expect(service.invite(superAdmin, {
        name: 'X', email: 'x@carepaws.test', accessRole,
      })).rejects.toThrow('cannot be granted');
    }
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('resend/revoke refuse admin and super admin targets defensively', async () => {
    const { service, prisma } = makeAdmin();
    for (const role of ['SUPER_ADMIN', 'ADMIN']) {
      prisma.user.findUnique.mockResolvedValue(
        userRow({ id: 'sa1', role, clinicalRole: null, status: 'INVITED' }),
      );
      await expect(service.resendInvite(superAdmin, 'sa1'))
        .rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.revokeInvite(superAdmin, 'sa1'))
        .rejects.toBeInstanceOf(ForbiddenException);
    }
    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(prisma.user.delete).not.toHaveBeenCalled();
  });

  it('clinical role: super admin target always refused; super admin may change the admin', async () => {
    const { service, prisma } = makeAdmin();
    prisma.user.findUnique.mockResolvedValue(
      userRow({ id: 'sa1', role: 'SUPER_ADMIN', clinicalRole: null, status: 'ACTIVE' }),
    );
    await expect(service.updateClinicalRole(superAdmin, 'sa1', 'vet'))
      .rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.updateClinicalRole(admin, 'sa1', 'vet'))
      .rejects.toBeInstanceOf(ForbiddenException);

    prisma.user.findUnique.mockResolvedValue(
      userRow({ id: 'admin1', role: 'ADMIN', clinicalRole: null, status: 'ACTIVE' }),
    );
    await expect(service.updateClinicalRole(admin, 'admin1', 'vet'))
      .rejects.toBeInstanceOf(ForbiddenException);
    const updated = await service.updateClinicalRole(superAdmin, 'admin1', 'vet');
    expect(updated.clinicalRole).toBe('VET');
    expect(updated.previousClinicalRole).toBeNull();
  });

  it('clinical role change refuses the single admin target', async () => {
    const { service, prisma } = makeAdmin();
    prisma.user.findUnique.mockResolvedValue(
      userRow({ id: 'admin1', role: 'ADMIN', clinicalRole: null }),
    );
    await expect(service.updateClinicalRole(admin, 'admin1', 'vet'))
      .rejects.toBeInstanceOf(ForbiddenException);
    prisma.user.findUnique.mockResolvedValue(userRow({ status: 'ACTIVE' }));
    const updated = await service.updateClinicalRole(admin, 'u1', 'groomer');
    expect(updated.clinicalRole).toBe('GROOMER');
    expect(updated.previousClinicalRole).toBe('VET_ASSISTANT');
  });
});

describe('savePermissions (roles editor)', () => {
  it('saves editable overrides and returns previous for undo', async () => {
    const { service, prisma } = makeAdmin();
    const result = await service.savePermissions(admin, {
      overrides: { billing: { staffGroomer: true } },
    });
    expect(result.overrides).toEqual({
      billing: { STAFF_GROOMER: true },
    });
    expect(result.previous).toEqual({});
    expect(prisma.clinicSettings.upsert).toHaveBeenCalled();
  });

  it('locked cells and unknown capabilities throw', async () => {
    const { service } = makeAdmin();
    await expect(service.savePermissions(admin, {
      overrides: { auditLog: { vet: true } },
    })).rejects.toThrow('not editable for Doctor');
    await expect(service.savePermissions(admin, {
      overrides: { triageConfirm: { staffGroomer: true } },
    })).rejects.toThrow('not editable for Staff & Groomer');
    await expect(service.savePermissions(admin, {
      overrides: { nope: { vet: true } },
    })).rejects.toThrow('Unknown capability nope');
  });

  it('last clinical holder of a critical permission is protected', async () => {
    const { service, prisma } = makeAdmin();
    // Doctor currently holds triageOverride via base matrix; removing it
    // (staffGroomer never holds it) must be refused.
    await expect(service.savePermissions(admin, {
      overrides: { triageOverride: { vet: false } },
    })).rejects.toThrow('no role would keep');
    expect(prisma.clinicSettings.upsert).not.toHaveBeenCalled();
  });

  it('saved override actually grants a guarded service capability', async () => {
    // Billing service assert reads the same ClinicSettings overrides.
    const prisma = {
      clinicSettings: {
        findUnique: jest.fn().mockResolvedValue({
          permissionOverrides: { billing: { staffGroomer: true } },
        }),
      },
      invoice: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const billing = new BillingService(prisma as never, audit() as never);
    const staff: AuthenticatedUser = {
      id: 'staff1', email: 'miguel@carepaws.test', name: 'Miguel Cruz',
      role: 'STAFF_GROOMER', clinicalRole: 'VET_ASSISTANT',
      status: 'ACTIVE',
    };
    await expect(billing.listInvoices(staff)).resolves.toEqual([]);
    // And a deny override blocks the doctor.
    prisma.clinicSettings.findUnique.mockResolvedValue({
      permissionOverrides: { billing: { vet: false } },
    });
    await expect(billing.listInvoices(doctor))
      .rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('leave create/withdraw (own requests)', () => {
  const staff: AuthenticatedUser = {
    id: 'staff1', email: 'miguel@carepaws.test', name: 'Miguel Cruz',
    role: 'STAFF_GROOMER', clinicalRole: 'VET_ASSISTANT', status: 'ACTIVE',
  };

  it('files own pending request; member is the caller', async () => {
    const { service, prisma } = makeAdmin();
    const r = await service.createLeave(staff, {
      kind: 'leave', startDate: '2027-01-05', endDate: '2027-01-07',
      reason: '  Family trip  ',
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.request).toMatchObject({
      memberId: 'staff1', memberName: 'Miguel Cruz', kind: 'leave',
      status: 'pending', reason: 'Family trip',
    });
    expect(prisma.leaveRequest.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ memberId: 'staff1', kind: 'LEAVE' }),
    });
  });

  it('rejects end<start, empty reason, bad kind and overlaps', async () => {
    const { service, prisma } = makeAdmin();
    await expect(service.createLeave(staff, {
      kind: 'leave', startDate: '2027-01-07', endDate: '2027-01-05',
      reason: 'x',
    })).resolves.toMatchObject({ ok: false });
    await expect(service.createLeave(staff, {
      kind: 'leave', startDate: '2027-01-05', endDate: '2027-01-05',
      reason: '  ',
    })).resolves.toMatchObject({ ok: false });
    await expect(service.createLeave(staff, {
      kind: 'vacation', startDate: '2027-01-05', endDate: '2027-01-05',
      reason: 'x',
    })).resolves.toMatchObject({ ok: false });
    prisma.leaveRequest.findMany.mockResolvedValue([{ id: 'lr-x' }]);
    await expect(service.createLeave(staff, {
      kind: 'shiftSwap', startDate: '2027-01-05', endDate: '2027-01-05',
      reason: 'Swap with Ana',
    })).resolves.toEqual({
      ok: false,
      error: 'That overlaps one of your pending or approved requests.',
    });
    expect(prisma.leaveRequest.create).not.toHaveBeenCalled();
  });

  it('withdraws only own pending requests', async () => {
    const { service, prisma } = makeAdmin();
    prisma.leaveRequest.findUnique.mockResolvedValue({
      id: 'lr1', memberId: 'staff1', memberName: 'Miguel Cruz',
      kind: 'LEAVE', startDate: '2027-01-05', endDate: '2027-01-05',
      reason: 'x', status: 'PENDING', decidedBy: null, decidedAt: null,
    });
    await expect(service.deleteLeave(staff, 'lr1'))
      .resolves.toEqual({ ok: true, id: 'lr1' });
    // Someone else's request is indistinguishable from unknown.
    prisma.leaveRequest.findUnique.mockResolvedValue({
      id: 'lr2', memberId: 'doc1', memberName: 'Dr. Rafael Alvarez',
      kind: 'LEAVE', startDate: '2027-01-05', endDate: '2027-01-05',
      reason: 'x', status: 'PENDING', decidedBy: null, decidedAt: null,
    });
    await expect(service.deleteLeave(staff, 'lr2'))
      .resolves.toMatchObject({ ok: false });
    prisma.leaveRequest.findUnique.mockResolvedValue({
      id: 'lr1', memberId: 'staff1', memberName: 'Miguel Cruz',
      kind: 'LEAVE', startDate: '2027-01-05', endDate: '2027-01-05',
      reason: 'x', status: 'APPROVED', decidedBy: 'Joanne',
      decidedAt: new Date(),
    });
    await expect(service.deleteLeave(staff, 'lr1'))
      .resolves.toMatchObject({ ok: false });
  });

  it('listLeaveFor scopes non-admin to own requests', async () => {
    const { service, prisma } = makeAdmin();
    await service.listLeaveFor(staff, false);
    expect(prisma.leaveRequest.findMany).toHaveBeenCalledWith({
      where: { memberId: 'staff1' },
    });
    await service.listLeaveFor(admin, true);
    expect(prisma.leaveRequest.findMany).toHaveBeenCalledWith(undefined);
  });
});

describe('leave decide/restore', () => {
  it('decide then restore, with already-decided guards', async () => {
    const { service, prisma } = makeAdmin();
    prisma.leaveRequest.findUnique.mockResolvedValue({
      id: 'lr1', memberId: 's3', memberName: 'Ana Reyes', kind: 'LEAVE',
      startDate: '2026-11-02', endDate: '2026-11-04', reason: 'Trip',
      status: 'PENDING', decidedBy: null, decidedAt: null,
    });
    const decided = await service.decideLeave(admin, 'lr1', 'approved');
    expect(decided.ok && decided.request.status).toBe('approved');
    expect(decided.ok && decided.request.decidedBy).toBe('Joanne');

    prisma.leaveRequest.findUnique.mockResolvedValue({
      id: 'lr1', memberId: 's3', memberName: 'Ana Reyes', kind: 'LEAVE',
      startDate: '2026-11-02', endDate: '2026-11-04', reason: 'Trip',
      status: 'APPROVED', decidedBy: 'Joanne', decidedAt: new Date(),
    });
    await expect(service.decideLeave(admin, 'lr1', 'declined'))
      .resolves.toEqual({
        ok: false, error: 'That request was already decided.',
      });
    const restored = await service.restoreLeave(admin, 'lr1');
    expect(restored.ok && restored.request.status).toBe('pending');
  });
});

describe('audit read / feedback / branches', () => {
  it('audit list paginates and maps actor', async () => {
    const { service } = makeAdmin();
    const page = await service.listAudit({ limit: 500, offset: 0 });
    expect(page.limit).toBe(200);
    expect(page.total).toBe(2);
    expect(page.entries[0].actor).toBe('Joanne');
  });

  it('feedback summary averages and distributes', async () => {
    const { service } = makeAdmin();
    const { summary } = await service.listFeedback();
    expect(summary).toEqual({
      total: 2, average: 3.5,
      distribution: { 1: 0, 2: 1, 3: 0, 4: 0, 5: 1 },
    });
  });

  it('branch update validates and restores', async () => {
    const { service } = makeAdmin();
    await expect(service.updateBranch(admin, 'br-main', {
      phone: ' ', hours: '9-6',
    })).resolves.toEqual({
      ok: false, error: 'Enter the branch phone number.',
    });
    const updated = await service.updateBranch(admin, 'br-main', {
      phone: '2', hours: '10-7',
    });
    expect(updated.ok && updated.branch.phone).toBe('2');
  });
});

describe('clinic settings + own profile', () => {
  it('defaults when no singleton row; admin edits persist', async () => {
    const { prisma } = makeAdmin();
    const settings = new SettingsService(prisma as never, audit() as never);
    const current = await settings.get();
    expect(current.clinic.name).toBe('CarePaws Veterinary Clinic');
    expect(current.booking.slotMinutes).toBe(30);
    const updated = await settings.updateBookingPrefs(admin, {
      slotMinutes: 45,
    });
    expect(updated.booking.slotMinutes).toBe(45);
  });

  it('own profile validates name/email/phone', async () => {
    const { prisma } = makeAdmin();
    prisma.user.findUnique.mockResolvedValue(userRow({
      id: 'doc1', name: 'Dr. Rafael Alvarez',
      email: 'rafael@carepaws.test', contact: '+63 917 555 0142',
      role: 'DOCTOR', clinicalRole: 'VET', status: 'ACTIVE',
    }));
    const settings = new SettingsService(prisma as never, audit() as never);
    await expect(settings.updateOwnProfile(doctor, { email: 'bad' }))
      .rejects.toThrow('valid email');
    const updated = await settings.updateOwnProfile(doctor, {
      phone: '+63 900 000 0000',
    });
    expect(updated.phone).toBe('+63 900 000 0000');
  });

  it('appearance persists on the own account only (Slice C)', async () => {
    const { prisma } = makeAdmin();
    prisma.user.findUnique.mockResolvedValue(userRow({
      id: 'doc1', name: 'Dr. Rafael Alvarez',
      email: 'rafael@carepaws.test', contact: '',
      role: 'DOCTOR', clinicalRole: 'VET', status: 'ACTIVE',
      appearance: 'SYSTEM',
    }));
    const settings = new SettingsService(prisma as never, audit() as never);
    // Appearance-only write succeeds even with an empty phone on file,
    // and always targets actor.id (no client-sent id to abuse).
    const updated = await settings.updateOwnProfile(doctor, {
      appearance: 'dark',
    });
    expect(updated.appearance).toBe('dark');
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'doc1' },
      data: { appearance: 'DARK' },
    });
    const profile = await settings.getOwnProfile(doctor);
    expect(profile.appearance).toBe('system');
  });
});

describe('change password', () => {
  it('verifies current, enforces length, revokes sessions', async () => {
    const hash = await bcrypt.hash('old-password', 4);
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue(userRow({
          id: 'doc1', passwordHash: hash, role: 'DOCTOR',
          clinicalRole: 'VET', status: 'ACTIVE',
        })),
        update: jest.fn().mockResolvedValue({}),
      },
      refreshToken: { updateMany: jest.fn().mockResolvedValue({}) },
    };
    const auth = new AuthService(
      prisma as never,
      { signAsync: jest.fn() } as never,
      { get: jest.fn() } as never,
      audit() as never,
      notifications() as never,
    );
    await expect(auth.changePassword(doctor, 'old-password', 'short'))
      .rejects.toThrow('at least 8 characters');
    await expect(auth.changePassword(doctor, 'wrong', 'new-password-1'))
      .rejects.toThrow('Current password is incorrect.');
    await expect(auth.changePassword(doctor, 'old-password', 'new-password-1'))
      .resolves.toEqual({ ok: true });
    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'doc1', revokedAt: null },
      }),
    );
  });
});
