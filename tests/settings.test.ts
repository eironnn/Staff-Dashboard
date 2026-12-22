// tests/settings.test.ts — Phase I: per-role settings + profile/security.
// Admin-gated clinic/booking actions, per-role notification preferences,
// and self-service-only profile edits.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  __store,
  demoUserForRole,
  getSettings,
  getUserProfile,
  setCurrentUserSeed,
  type ClinicNotification,
  type ClinicSettings,
  type NotificationKind,
  type NotificationPrefs,
  type UserProfile,
} from '@/lib/data';
import { type AccessRole } from '@/lib/access';
import {
  notificationEnabled,
  notificationPrefKinds,
  notificationVisible,
  visibleNotifications,
} from '@/lib/access';
import {
  resetNotificationPrefs,
  restoreNotificationPrefs,
  updateBookingPrefs,
  updateClinicProfile,
  updateNotificationPref,
  updateOwnProfile,
} from '@/lib/actions';

const ALL_ROLES: readonly AccessRole[] = ['admin', 'vet', 'staffGroomer'];

let prefsSnap: NotificationPrefs;
let profilesSnap: Record<AccessRole, UserProfile>;
let settingsSnap: ClinicSettings;
let auditLenSnap: number;

beforeEach(() => {
  prefsSnap = structuredClone(__store.notificationPrefs);
  profilesSnap = structuredClone(__store.userProfiles);
  settingsSnap = structuredClone(__store.settings);
  auditLenSnap = __store.auditLog.length;
  setCurrentUserSeed(demoUserForRole('admin'));
});

afterEach(() => {
  // Restore in place (never replace the store records): the module-level
  // getters hold the same object identities.
  for (const role of ALL_ROLES) {
    Object.assign(__store.notificationPrefs[role], prefsSnap[role]);
    Object.assign(__store.userProfiles[role], profilesSnap[role]);
  }
  Object.assign(__store.settings, settingsSnap);
  __store.auditLog.length = auditLenSnap;
  setCurrentUserSeed(demoUserForRole('admin'));
});

describe('admin-gated settings actions', () => {
  it.each(['vet', 'staffGroomer'] as const)(
    'non-admin (%s) cannot update the clinic profile',
    async (role) => {
      setCurrentUserSeed(demoUserForRole(role));
      const before = getSettings().clinic.name;
      await expect(updateClinicProfile({ name: 'Hacked' })).rejects.toThrow(
        'Admin only',
      );
      expect(getSettings().clinic.name).toBe(before);
    },
  );

  it.each(['vet', 'staffGroomer'] as const)(
    'non-admin (%s) cannot update booking preferences',
    async (role) => {
      setCurrentUserSeed(demoUserForRole(role));
      const before = getSettings().booking.slotMinutes;
      await expect(updateBookingPrefs({ slotMinutes: 60 })).rejects.toThrow(
        'Admin only',
      );
      expect(getSettings().booking.slotMinutes).toBe(before);
    },
  );

  it('admin can update the clinic profile', async () => {
    await updateClinicProfile({ name: 'CarePaws Test Clinic' });
    expect(getSettings().clinic.name).toBe('CarePaws Test Clinic');
  });
});

describe('notification preferences', () => {
  it('toggles one kind for the acting role only and persists it', async () => {
    setCurrentUserSeed(demoUserForRole('vet'));
    const next = await updateNotificationPref('booking', false);
    expect(next.booking).toBe(false);
    expect(__store.notificationPrefs.vet.booking).toBe(false);
    // Other roles are untouched.
    expect(__store.notificationPrefs.admin.booking).toBe(true);
    expect(__store.notificationPrefs.staffGroomer.booking).toBe(true);
    // Return value is a copy: mutating it must not touch the store.
    next.booking = true;
    expect(__store.notificationPrefs.vet.booking).toBe(false);
  });

  it('hides types switched off from the notification center', async () => {
    setCurrentUserSeed(demoUserForRole('vet'));
    const before = visibleNotifications('vet');
    expect(before.some((n) => n.kind === 'booking')).toBe(true);
    await updateNotificationPref('booking', false);
    const after = visibleNotifications('vet');
    expect(after.some((n) => n.kind === 'booking')).toBe(false);
  });

  it('reset restores all-on, and restore brings back the snapshot', async () => {
    setCurrentUserSeed(demoUserForRole('staffGroomer'));
    await updateNotificationPref('order', false);
    await updateNotificationPref('inventory', false);
    const snapshot = structuredClone(__store.notificationPrefs.staffGroomer);
    const reset = await resetNotificationPrefs();
    expect(Object.values(reset).every(Boolean)).toBe(true);
    expect(__store.notificationPrefs.staffGroomer.order).toBe(true);
    const restored = await restoreNotificationPrefs(snapshot);
    expect(restored.order).toBe(false);
    expect(restored.inventory).toBe(false);
    expect(restored.inbox).toBe(true);
  });

  it('rejects unknown kinds and non-boolean payloads', async () => {
    await expect(
      updateNotificationPref('nope' as NotificationKind, true),
    ).rejects.toThrow('Unknown notification type');
    await expect(
      restoreNotificationPrefs({ booking: 'yes' } as unknown as Record<
        NotificationKind,
        boolean
      >),
    ).rejects.toThrow('Invalid preference');
  });

  it('exposes the role-scoped kind sets from the access model', () => {
    const vet = notificationPrefKinds('vet');
    expect(vet.map((k) => k.kind)).toEqual([
      'booking',
      'triage',
      'inbox',
      'reminder',
    ]);
    expect(vet.find((k) => k.kind === 'reminder')!.label).toBe(
      'Clinical reminders',
    );
    const sg = notificationPrefKinds('staffGroomer');
    expect(sg.map((k) => k.kind)).toEqual([
      'inbox',
      'order',
      'inventory',
      'reminder',
    ]);
    expect(sg.find((k) => k.kind === 'reminder')!.label).toBe(
      'Grooming reminders',
    );
    const admin = notificationPrefKinds('admin');
    expect(admin).toHaveLength(8);
    expect(notificationEnabled('vet', 'booking')).toBe(true);
  });

  it('keeps the underlying role scoping semantics', () => {
    const urgent: ClinicNotification = {
      id: 'x1',
      kind: 'triage',
      title: 't',
      body: 'b',
      at: '2026-10-18T10:00:00',
      read: false,
      href: '/triage',
      urgent: true,
    };
    const calm: ClinicNotification = { ...urgent, id: 'x2', urgent: false };
    expect(notificationVisible('vet', urgent)).toBe(true);
    expect(notificationVisible('vet', calm)).toBe(false);
    expect(notificationVisible('staffGroomer', urgent)).toBe(false);
  });
});

describe('own profile (self-service only)', () => {
  it('lets a user edit only their own role record', async () => {
    setCurrentUserSeed(demoUserForRole('vet'));
    const next = await updateOwnProfile({ name: 'Dr. Rafael Alvarez, DVM' });
    expect(next.name).toBe('Dr. Rafael Alvarez, DVM');
    expect(getUserProfile('vet').name).toBe('Dr. Rafael Alvarez, DVM');
    // Nobody else's record moved.
    expect(getUserProfile('admin').name).toBe('Joanne');
    expect(getUserProfile('staffGroomer').name).toBe('Miguel Cruz');
  });

  it('validates name, email, and phone', async () => {
    setCurrentUserSeed(demoUserForRole('vet'));
    await expect(updateOwnProfile({ name: '  ' })).rejects.toThrow(
      'Enter your name.',
    );
    await expect(updateOwnProfile({ email: 'not-an-email' })).rejects.toThrow(
      'Enter a valid email address.',
    );
    await expect(updateOwnProfile({ phone: '' })).rejects.toThrow(
      'Enter your phone number.',
    );
    expect(getUserProfile('vet').email).toBe(
      profilesSnap.vet.email,
    );
  });

  it('writes an audit entry for profile changes', async () => {
    setCurrentUserSeed(demoUserForRole('staffGroomer'));
    await updateOwnProfile({ phone: '+63 917 555 9999' });
    const last = __store.auditLog[__store.auditLog.length - 1];
    expect(last.action).toBe('Updated own profile');
    expect(last.actor).toBe('Miguel Cruz');
  });
});
