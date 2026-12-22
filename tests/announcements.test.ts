// tests/announcements.test.ts — Phase H: announcement actions, undo paths,
// and the role-scoped notification center.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  __store,
  demoUserForRole,
  getAnnouncements,
  getNotifications,
  setCurrentUserSeed,
  type Announcement,
  type ClinicNotification,
} from '@/lib/data';
import {
  notificationVisible,
  unreadNotificationCount,
  visibleNotifications,
  type AccessRole,
} from '@/lib/access';
import {
  deleteAnnouncement,
  markAllNotificationsRead,
  markNotificationRead,
  restoreAnnouncement,
  saveAnnouncementDraft,
  scheduleAnnouncement,
  sendAnnouncement,
  undoSendAnnouncement,
  unscheduleAnnouncement,
} from '@/lib/actions';

let announcementsSnap: Announcement[];
let notificationsSnap: ClinicNotification[];
let auditLenSnap: number;

beforeEach(() => {
  announcementsSnap = structuredClone(__store.announcements);
  notificationsSnap = structuredClone(__store.notifications);
  auditLenSnap = __store.auditLog.length;
  setCurrentUserSeed(demoUserForRole('admin'));
});

afterEach(() => {
  __store.announcements.length = 0;
  __store.announcements.push(...announcementsSnap);
  __store.notifications.length = 0;
  __store.notifications.push(...notificationsSnap);
  __store.auditLog.length = auditLenSnap;
  setCurrentUserSeed(demoUserForRole('admin'));
});

function lastAuditAction(): string {
  return __store.auditLog[__store.auditLog.length - 1].action;
}

describe('announcement actions', () => {
  it('saveAnnouncementDraft creates a draft and writes an audit entry', async () => {
    const a = await saveAnnouncementDraft({
      title: 'Test draft',
      body: 'Hello app users.',
      audience: 'all',
    });
    expect(a.status).toBe('draft');
    expect(a.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(getAnnouncements().some((x) => x.id === a.id)).toBe(true);
    expect(lastAuditAction()).toBe('Saved announcement draft');
  });

  it('rejects empty title/body and unknown audience', async () => {
    await expect(
      saveAnnouncementDraft({ title: ' ', body: 'x', audience: 'all' }),
    ).rejects.toThrow('title');
    await expect(
      saveAnnouncementDraft({ title: 't', body: '  ', audience: 'all' }),
    ).rejects.toThrow('body');
    await expect(
      saveAnnouncementDraft({
        title: 't',
        body: 'b',
        audience: 'nobody' as Announcement['audience'],
      }),
    ).rejects.toThrow('audience');
  });

  it('sendAnnouncement moves draft → sent; undoSendAnnouncement restores draft', async () => {
    const a = await saveAnnouncementDraft({
      title: 'Send me',
      body: 'Body.',
      audience: 'app-users',
    });
    await sendAnnouncement(a.id);
    const sent = getAnnouncements().find((x) => x.id === a.id)!;
    expect(sent.status).toBe('sent');
    expect(sent.sentAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(sent.audienceCount).toBeGreaterThan(0);
    expect(lastAuditAction()).toBe('Sent announcement');

    await undoSendAnnouncement(a.id);
    const back = getAnnouncements().find((x) => x.id === a.id)!;
    expect(back.status).toBe('draft');
    expect(back.sentAt).toBeUndefined();
    expect(lastAuditAction()).toBe('Undid announcement send');
  });

  it('sendAnnouncement throws when already sent; undo throws when not sent', async () => {
    const a = await saveAnnouncementDraft({ title: 'T', body: 'B', audience: 'all' });
    await sendAnnouncement(a.id);
    await expect(sendAnnouncement(a.id)).rejects.toThrow('already sent');
    await expect(undoSendAnnouncement('an1')).rejects.toThrow('was not sent');
  });

  it('scheduleAnnouncement sets scheduled status + time; unschedule restores draft', async () => {
    const a = await saveAnnouncementDraft({ title: 'Later', body: 'B', audience: 'all' });
    await scheduleAnnouncement(a.id, '2026-10-19T08:00');
    const s = getAnnouncements().find((x) => x.id === a.id)!;
    expect(s.status).toBe('scheduled');
    expect(s.scheduledFor).toBe('2026-10-19T08:00:00');
    expect(lastAuditAction()).toBe('Scheduled announcement');

    await unscheduleAnnouncement(a.id);
    const d = getAnnouncements().find((x) => x.id === a.id)!;
    expect(d.status).toBe('draft');
    expect(d.scheduledFor).toBeUndefined();
    expect(lastAuditAction()).toBe('Undid announcement schedule');
  });

  it('scheduleAnnouncement rejects a missing or malformed datetime', async () => {
    const a = await saveAnnouncementDraft({ title: 'T', body: 'B', audience: 'all' });
    await expect(scheduleAnnouncement(a.id, '')).rejects.toThrow('date and time');
    await expect(scheduleAnnouncement(a.id, 'tomorrow-ish')).rejects.toThrow(
      'date and time',
    );
  });

  it('a scheduled announcement can be sent directly', async () => {
    await scheduleAnnouncement('an2', '2026-10-20T09:00');
    await sendAnnouncement('an2');
    const s = getAnnouncements().find((x) => x.id === 'an2')!;
    expect(s.status).toBe('sent');
    expect(s.scheduledFor).toBeUndefined();
  });

  it('deleteAnnouncement removes a draft; restoreAnnouncement brings it back', async () => {
    const a = await saveAnnouncementDraft({ title: 'Gone', body: 'B', audience: 'all' });
    const snapshot = { ...a };
    await deleteAnnouncement(a.id);
    expect(getAnnouncements().some((x) => x.id === a.id)).toBe(false);
    expect(lastAuditAction()).toBe('Deleted announcement');

    await restoreAnnouncement(snapshot);
    const back = getAnnouncements().find((x) => x.id === a.id)!;
    expect(back.status).toBe('draft');
    expect(lastAuditAction()).toBe('Undid announcement delete');
  });

  it('deleteAnnouncement refuses sent announcements', async () => {
    await expect(deleteAnnouncement('an3')).rejects.toThrow('stay in the record');
  });

  it('unknown ids throw on every announcement action', async () => {
    await expect(sendAnnouncement('nope')).rejects.toThrow('Unknown announcement');
    await expect(scheduleAnnouncement('nope', '2026-10-19T08:00')).rejects.toThrow(
      'Unknown announcement',
    );
    await expect(deleteAnnouncement('nope')).rejects.toThrow('Unknown announcement');
  });
});

describe('notification center', () => {
  const byId = (id: string): ClinicNotification =>
    getNotifications().find((n) => n.id === id)!;

  it('seeds ~10 notifications with mixed read state', () => {
    const all = getNotifications();
    expect(all.length).toBeGreaterThanOrEqual(10);
    expect(all.some((n) => !n.read)).toBe(true);
    expect(all.some((n) => n.read)).toBe(true);
  });

  it('markNotificationRead flips one notification', async () => {
    expect(byId('n1').read).toBe(false);
    await markNotificationRead('n1');
    expect(byId('n1').read).toBe(true);
  });

  it('markNotificationRead rejects out-of-scope notifications', async () => {
    setCurrentUserSeed(demoUserForRole('vet'));
    // n6 is inventory — vet scope excludes it.
    await expect(markNotificationRead('n6')).rejects.toThrow('not for your role');
    expect(byId('n6').read).toBe(false);
  });

  it('markAllNotificationsRead as admin marks everything read', async () => {
    await markAllNotificationsRead();
    expect(getNotifications().every((n) => n.read)).toBe(true);
    expect(unreadNotificationCount('admin')).toBe(0);
  });

  it('markAllNotificationsRead as vet only clears the vet scope', async () => {
    setCurrentUserSeed(demoUserForRole('vet'));
    await markAllNotificationsRead();
    expect(byId('n1').read).toBe(true); // booking
    expect(byId('n2').read).toBe(true); // urgent triage
    expect(byId('n4').read).toBe(true); // inbox
    expect(byId('n7').read).toBe(true); // clinical reminder
    expect(byId('n3').read).toBe(false); // non-urgent triage: vet never sees it
    expect(byId('n6').read).toBe(false); // inventory: staffGroomer only
    expect(byId('n8').read).toBe(true); // grooming reminder was already read
    expect(unreadNotificationCount('vet')).toBe(0);
  });

  it('scoping: vet sees urgent triage only; staffGroomer sees orders/inventory', () => {
    const n2 = byId('n2');
    const n3 = byId('n3');
    const n5 = byId('n5');
    const n6 = byId('n6');
    expect(notificationVisible('vet', n2)).toBe(true);
    expect(notificationVisible('vet', n3)).toBe(false);
    expect(notificationVisible('vet', n6)).toBe(false);
    expect(notificationVisible('staffGroomer', n5)).toBe(true);
    expect(notificationVisible('staffGroomer', n6)).toBe(true);
    expect(notificationVisible('staffGroomer', n2)).toBe(false);
    expect(notificationVisible('staffGroomer', byId('n4'))).toBe(true); // inbox
    expect(notificationVisible('admin', n3)).toBe(true);
    expect(notificationVisible('admin', n6)).toBe(true);
  });

describe('action return values (client state contract)', () => {
  // The client bundle holds its own stale copy of the seed store, so the
  // pages set state from what these actions return instead of re-reading.
  it('schedule/unschedule/send/undoSend return the updated announcement', async () => {
    const a = await saveAnnouncementDraft({
      title: 'RV',
      body: 'B',
      audience: 'all',
    });
    const scheduled = await scheduleAnnouncement(a.id, '2026-10-19T08:00');
    expect(scheduled.status).toBe('scheduled');
    expect(scheduled.scheduledFor).toBe('2026-10-19T08:00:00');
    const unscheduled = await unscheduleAnnouncement(a.id);
    expect(unscheduled.status).toBe('draft');
    expect(unscheduled.scheduledFor).toBeUndefined();
    const sent = await sendAnnouncement(a.id);
    expect(sent.status).toBe('sent');
    expect(sent.sentAt).toBeDefined();
    const undone = await undoSendAnnouncement(a.id);
    expect(undone.status).toBe('draft');
    expect(undone.sentAt).toBeUndefined();
  });

  it('delete returns the removed announcement; restore returns the restored one', async () => {
    const a = await saveAnnouncementDraft({
      title: 'Gone RV',
      body: 'B',
      audience: 'all',
    });
    const deleted = await deleteAnnouncement(a.id);
    expect(deleted.id).toBe(a.id);
    const restored = await restoreAnnouncement({ ...a });
    expect(restored.id).toBe(a.id);
    expect(restored.status).toBe('draft');
    expect(getAnnouncements().some((x) => x.id === a.id)).toBe(true);
  });

  it('markNotificationRead returns the updated notification', async () => {
    const updated = await markNotificationRead('n1');
    expect(updated.id).toBe('n1');
    expect(updated.read).toBe(true);
  });

  it('markAllNotificationsRead returns the role-visible list, all read', async () => {
    const list = await markAllNotificationsRead();
    expect(list.length).toBe(visibleNotifications('admin').length);
    expect(list.every((n) => n.read)).toBe(true);
    expect(unreadNotificationCount('admin')).toBe(0);
  });
});

  it('visibleNotifications is role-filtered, newest first', () => {
    const vet = visibleNotifications('vet');
    const sg = visibleNotifications('staffGroomer');
    const admin = visibleNotifications('admin');
    expect(vet.length).toBeLessThan(admin.length);
    expect(sg.length).toBeLessThan(admin.length);
    expect(admin.length).toBe(getNotifications().length);
    for (let i = 1; i < admin.length; i++) {
      expect(admin[i - 1].at >= admin[i].at).toBe(true);
    }
    const roles: AccessRole[] = ['admin', 'vet', 'staffGroomer'];
    for (const r of roles) {
      for (const n of visibleNotifications(r)) {
        expect(notificationVisible(r, n)).toBe(true);
      }
    }
  });
});
