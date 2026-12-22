// tests/notifications-generation.test.ts — slice C frontend mirror:
// backend-generated notification fields survive the mapper, and
// lib/access.ts notificationVisible mirrors the server visibility
// rules so the client filter never hides a row the API sent.
import { describe, expect, it } from 'vitest';
import { notificationVisible } from '@/lib/access';
import type { ClinicNotification } from '@/lib/data';
import { mapNotification } from '@/lib/mappers';

function notif(over: Partial<ClinicNotification> = {}): ClinicNotification {
  return {
    id: 'gen1',
    kind: 'booking',
    title: 'Booking request needs a decision',
    body: 'Biscuit — Full Grooming',
    at: '2026-12-23T09:00:00',
    read: false,
    href: '/bookings',
    ...over,
  };
}

describe('mapNotification generation fields', () => {
  it('passes actor/recipient/source/event through, mapping the role', () => {
    const n = mapNotification({
      id: 'gen1', kind: 'BOOKING', title: 't', body: 'b',
      at: '2026-12-23T01:00:00.000Z', read: false, href: '/bookings',
      urgent: null, reminderScope: null,
      actorId: 'admin1', recipientUserId: null,
      recipientRole: 'staffGroomer',
      sourceRef: 'appointment:a1', event: 'booking-request',
    });
    expect(n.actorId).toBe('admin1');
    expect(n.recipientUserId).toBeUndefined();
    expect(n.recipientRole).toBe('staffGroomer');
    expect(n.sourceRef).toBe('appointment:a1');
    expect(n.event).toBe('booking-request');
  });

  it('also accepts raw backend AccessRole values', () => {
    const base = {
      id: 'g', kind: 'TEAM', title: 't', body: 'b',
      at: '2026-12-23T01:00:00.000Z', read: false, href: '/admin/team',
    };
    expect(mapNotification({ ...base, recipientRole: 'ADMIN' }).recipientRole)
      .toBe('admin');
    expect(mapNotification({ ...base, recipientRole: 'DOCTOR' }).recipientRole)
      .toBe('vet');
    expect(
      mapNotification({ ...base, recipientRole: 'STAFF_GROOMER' })
        .recipientRole,
    ).toBe('staffGroomer');
    expect(mapNotification({ ...base, recipientRole: null }).recipientRole)
      .toBeUndefined();
  });
});

describe('notificationVisible mirror (slice C)', () => {
  it('recipientRole grooming booking reaches staff, not the vet', () => {
    const n = notif({ recipientRole: 'staffGroomer', actorId: 'admin1' });
    expect(notificationVisible('staffGroomer', n, 's2')).toBe(true);
    expect(notificationVisible('vet', n, 's1')).toBe(false);
    expect(notificationVisible('admin', n, null)).toBe(true);
  });

  it('recipientUserId leave decision reaches only the requester + admin', () => {
    const n = notif({
      kind: 'team', href: '/team',
      actorId: 'admin1', recipientUserId: 's2',
    });
    expect(notificationVisible('staffGroomer', n, 's2')).toBe(true);
    expect(notificationVisible('staffGroomer', n, 's3')).toBe(false);
    expect(notificationVisible('vet', n, 's1')).toBe(false);
    expect(notificationVisible('admin', n, null)).toBe(true);
  });

  it('actor does not see own echo; role peers and admin do', () => {
    const n = notif({ recipientRole: 'vet', actorId: 's1' });
    expect(notificationVisible('vet', n, 's1')).toBe(false);
    expect(notificationVisible('vet', n, 's9')).toBe(true);
    expect(notificationVisible('admin', n, null)).toBe(true);
  });

  it('self-assigned inbox thread stays visible to the assignee', () => {
    const n = notif({
      kind: 'inbox', href: '/inbox', actorId: 's2', recipientUserId: 's2',
    });
    expect(notificationVisible('staffGroomer', n, 's2')).toBe(true);
    expect(notificationVisible('staffGroomer', n, 's3')).toBe(false);
  });

  it('legacy seed rows still use the kind table', () => {
    expect(notificationVisible('vet', notif(), 's1')).toBe(true);
    expect(notificationVisible('staffGroomer', notif(), 's2')).toBe(false);
    expect(
      notificationVisible('staffGroomer', notif({ kind: 'order' }), 's2'),
    ).toBe(true);
    expect(
      notificationVisible('vet', notif({ kind: 'triage', urgent: true }), 's1'),
    ).toBe(true);
    expect(
      notificationVisible('vet', notif({ kind: 'triage' }), 's1'),
    ).toBe(false);
  });
});
