// tests/phase-f-seam.test.ts — Phase F2: data-seam types, seeds, getters.
import { describe, it, expect, afterEach } from 'vitest';
import {
  __store,
  demoUserForRole,
  getAnnouncements,
  getAuditLog,
  getCurrentUser,
  getTeamMembers,
  setCurrentUserSeed,
} from '@/lib/data';

afterEach(() => {
  // Restore the Admin default so test order never leaks a role.
  setCurrentUserSeed(demoUserForRole('admin'));
});

describe('demo session seam', () => {
  it('defaults to Admin (Joanne) with no staffId', () => {
    const u = getCurrentUser();
    expect(u.role).toBe('admin');
    expect(u.name).toBe('Joanne');
    expect(u.staffId).toBeNull();
  });

  it('maps each role to its demo account', () => {
    expect(demoUserForRole('vet')).toMatchObject({ role: 'vet', staffId: 's1', name: 'Dr. Rafael Alvarez' });
    expect(demoUserForRole('staffGroomer')).toMatchObject({ role: 'staffGroomer', staffId: 's2', name: 'Miguel Cruz' });
  });

  it('setCurrentUserSeed round-trips through the store', () => {
    setCurrentUserSeed(demoUserForRole('vet'));
    expect(getCurrentUser().role).toBe('vet');
    expect(__store.currentUser.role).toBe('vet');
  });
});

describe('team members', () => {
  it('seeds the three staff plus protected Super Admin/Admin rows', () => {
    const team = getTeamMembers();
    expect(team).toHaveLength(5);
    expect(team.map((m) => m.id).sort()).toEqual([
      's1',
      's2',
      's3',
      'seed-admin',
      'seed-super-admin',
    ]);
    expect(team.every((m) => m.status === 'active')).toBe(true);
    // Exactly one Admin (Joanne), under one protected Super Admin.
    expect(team.filter((m) => m.accessRole === 'admin')).toHaveLength(1);
    expect(team.filter((m) => m.accessRole === 'superAdmin')).toHaveLength(1);
  });
});

describe('audit log', () => {
  it('seeds ~20 entries, newest first', () => {
    const log = getAuditLog();
    expect(log.length).toBeGreaterThanOrEqual(20);
    const ats = log.map((e) => e.at);
    expect([...ats].sort().reverse()).toEqual(ats);
  });

  it('covers the main activity categories', () => {
    const text = getAuditLog().map((e) => `${e.action} ${e.target}`.toLowerCase()).join(' | ');
    for (const word of ['booking', 'triage', 'order', 'announcement', 'settings']) {
      expect(text).toContain(word);
    }
  });
});

describe('announcements', () => {
  it('seeds 3 announcements: 1 draft, 1 scheduled, 1 sent', () => {
    const list = getAnnouncements();
    expect(list).toHaveLength(3);
    const byStatus = Object.fromEntries(list.map((a) => [a.status, a]));
    expect(byStatus.draft).toBeDefined();
    expect(byStatus.scheduled).toBeDefined();
    expect(byStatus.scheduled.scheduledFor).toBeDefined();
    expect(byStatus.sent).toBeDefined();
    expect(byStatus.sent.sentAt).toBeDefined();
  });
});
