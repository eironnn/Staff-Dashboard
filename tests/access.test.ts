// tests/access.test.ts — Phase F1: role model + permission matrix + nav gating.
import { describe, it, expect } from 'vitest';
import {
  ACCESS_ROLE_LABEL,
  PERMISSION_MATRIX,
  can,
  isAccessRole,
  requireAdmin,
  visibleNav,
} from '@/lib/access';
import { demoUserForRole } from '@/lib/data';

describe('permission matrix (plan §1.2)', () => {
  it("staffGroomer can't override triage urgency; vet and admin can", () => {
    expect(can('staffGroomer', 'triageOverride')).toBe(false);
    expect(can('vet', 'triageOverride')).toBe(true);
    expect(can('admin', 'triageOverride')).toBe(true);
  });

  it('triage is hidden for staffGroomer (confirm denied, Oct 17 decision)', () => {
    expect(can('staffGroomer', 'triageConfirm')).toBe(false);
    expect(can('vet', 'triageConfirm')).toBe(true);
  });

  it('only admin can refund/cancel orders', () => {
    expect(can('admin', 'ordersCancelRefund')).toBe(true);
    expect(can('vet', 'ordersCancelRefund')).toBe(false);
    expect(can('staffGroomer', 'ordersCancelRefund')).toBe(false);
  });

  it('staffGroomer cannot touch billing, medical edits, or restricted sign-off', () => {
    expect(can('staffGroomer', 'billing')).toBe(false);
    expect(can('staffGroomer', 'patientsMedicalEdit')).toBe(false);
    expect(can('staffGroomer', 'inventorySignoff')).toBe(false);
    expect(can('vet', 'inventorySignoff')).toBe(true);
  });

  it('only admin manages the team, roles, audit log, and clinic settings', () => {
    for (const cap of ['teamManage', 'rolesEditor', 'auditLog', 'settingsClinic'] as const) {
      expect(can('admin', cap)).toBe(true);
      expect(can('vet', cap)).toBe(false);
      expect(can('staffGroomer', cap)).toBe(false);
    }
  });

  it('admin cannot edit own availability (not clinical staff)', () => {
    expect(can('admin', 'availabilityOwn')).toBe(false);
    expect(can('admin', 'availabilityOthers')).toBe(true);
    expect(can('vet', 'availabilityOwn')).toBe(true);
  });

  it('every matrix cell is an explicit boolean', () => {
    for (const row of Object.values(PERMISSION_MATRIX)) {
      expect(Object.values(row).every((v) => typeof v === 'boolean')).toBe(true);
    }
  });
});

describe('visibleNav', () => {
  it('admin-only routes are hidden for vet and staffGroomer', () => {
    for (const role of ['vet', 'staffGroomer'] as const) {
      const hrefs = visibleNav(role).map((i) => i.href);
      expect(hrefs).not.toContain('/admin');
    }
    expect(visibleNav('admin').map((i) => i.href)).toContain('/admin');
  });

  it('doctor sees analytics, staffGroomer does not', () => {
    expect(visibleNav('vet').map((i) => i.href)).toContain('/analytics');
    expect(visibleNav('staffGroomer').map((i) => i.href)).not.toContain('/analytics');
  });

  it('shared routes are visible to all three roles', () => {
    const shared = ['/', '/bookings', '/appointments', '/patients', '/inbox', '/orders', '/team', '/settings'];
    for (const role of ['admin', 'vet', 'staffGroomer'] as const) {
      const hrefs = visibleNav(role).map((i) => i.href);
      for (const h of shared) expect(hrefs).toContain(h);
    }
  });

  it('the admin entry uses the shield icon in its own section', () => {
    const adminEntry = visibleNav('admin').find((i) => i.href === '/admin')!;
    expect(adminEntry.icon).toBe('shield');
    expect(adminEntry.section).toBe('admin');
  });
});

describe('requireAdmin', () => {
  it('passes for admin, throws "Admin only" for vet and staffGroomer', () => {
    expect(() => requireAdmin(demoUserForRole('admin'))).not.toThrow();
    expect(() => requireAdmin(demoUserForRole('vet'))).toThrow('Admin only');
    expect(() => requireAdmin(demoUserForRole('staffGroomer'))).toThrow('Admin only');
  });
});

describe('role helpers', () => {
  it('labels the three roles', () => {
    expect(ACCESS_ROLE_LABEL.admin).toBe('Admin');
    expect(ACCESS_ROLE_LABEL.vet).toBe('Doctor');
    expect(ACCESS_ROLE_LABEL.staffGroomer).toBe('Staff & Groomer');
  });

  it('isAccessRole validates role strings', () => {
    expect(isAccessRole('admin')).toBe(true);
    expect(isAccessRole('vet')).toBe(true);
    expect(isAccessRole('staffGroomer')).toBe(true);
    expect(isAccessRole('superadmin')).toBe(false);
    expect(isAccessRole(undefined)).toBe(false);
  });
});
