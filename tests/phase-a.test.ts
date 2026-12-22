// tests/phase-a.test.ts — Phase A pure logic: do-next priority and the
// weekly analytics insight, plus the regrouped nav order/labels.
import { describe, it, expect } from 'vitest';
import { pickDoNext } from '@/lib/doNext';
import { mostNoShowsClient } from '@/lib/insights';
import { NAV_ITEMS, visibleNav } from '@/lib/access';
import type { Appointment, Order, Thread, TriageCase, Owner } from '@/lib/data';

const triage = (over: Partial<TriageCase>): TriageCase => ({
  id: 'tr-x',
  petId: 'p1',
  summary: 's',
  urgency: 'low',
  recommendation: 'r',
  route: 'book',
  createdAt: '2026-10-01T09:00',
  reviewStatus: 'new',
  ...over,
});
const booking = (over: Partial<Appointment>): Appointment => ({
  id: 'a1',
  petId: 'p1',
  serviceId: 's1',
  staffId: 'st1',
  start: '2026-10-27T09:00',
  durationMinutes: 30,
  status: 'requestPending',
  price: 100,
  sickPet: false,
  ...over,
});
const order = (over: Partial<Order>): Order => ({
  id: 'o1',
  placedAt: '2026-10-01T09:00',
  lines: [],
  status: 'readyForPickup',
  pickupCode: 'PC-1',
  method: 'cash',
  ...over,
});
const thread = (over: Partial<Thread>): Thread => ({
  id: 'th1',
  title: 'Hello',
  subtitle: 'sub',
  unread: true,
  lastMessage: { id: 'm1', threadId: 'th1', author: 'ai', text: 'hi', at: '2026-10-01T09:00', kind: 'text', sentByMe: false },
  ...over,
});
const owner = (over: Partial<Owner>): Owner => ({
  id: 'ow1',
  name: 'Ana',
  phone: '',
  email: '',
  address: '',
  petIds: [],
  unlinkedPets: [],
  joinedAt: '2026-01-01',
  noShows: 0,
  visitCount: 0,
  lifetimeSpend: 0,
  ...over,
} as Owner);

describe('pickDoNext priority', () => {
  const empty = { triage: [], bookings: [], orders: [], threads: [] };
  it('returns null when nothing is waiting', () => {
    expect(pickDoNext(empty)).toBeNull();
  });
  it('prefers an unreviewed triage case over everything else', () => {
    const got = pickDoNext({
      triage: [triage({ urgency: 'urgent' })],
      bookings: [booking({})],
      orders: [order({})],
      threads: [thread({})],
    })!;
    expect(got.kind).toBe('triage');
    expect(got.href).toBe('/triage');
    expect(got.urgent).toBe(true);
  });
  it('skips reviewed triage cases, then picks a pending booking', () => {
    const got = pickDoNext({
      triage: [triage({ reviewStatus: 'reviewed', urgency: 'urgent' })],
      bookings: [booking({})],
      orders: [order({})],
      threads: [thread({})],
    })!;
    expect(got.kind).toBe('booking');
    expect(got.href).toBe('/bookings');
  });
  it('picks an awaiting-pickup order before an unread thread', () => {
    const got = pickDoNext({ ...empty, orders: [order({})], threads: [thread({})] })!;
    expect(got.kind).toBe('order');
    expect(got.href).toBe('/orders');
  });
  it('falls back to the first unread thread, skipping read threads', () => {
    const got = pickDoNext({
      ...empty,
      threads: [thread({ unread: false, id: 'read' }), thread({ id: 'unread' })],
    })!;
    expect(got.kind).toBe('inbox');
    expect(got.id).toBe('unread');
    expect(got.href).toBe('/inbox/unread');
  });
  it('does not flag a low-urgency triage case as urgent', () => {
    const got = pickDoNext({ ...empty, triage: [triage({ urgency: 'low' })] })!;
    expect(got.urgent).toBe(false);
  });
});

describe('mostNoShowsClient', () => {
  it('returns null when nobody has a no-show', () => {
    expect(mostNoShowsClient([owner({}), owner({ id: 'ow2', name: 'Ben' })])).toBeNull();
  });
  it('picks the owner with the most no-shows', () => {
    const got = mostNoShowsClient([
      owner({ noShows: 1 }),
      owner({ id: 'ow2', name: 'Ben', noShows: 2 }),
      owner({ id: 'ow3', name: 'Cid', noShows: 1 }),
    ])!;
    expect(got.name).toBe('Ben');
    expect(got.noShows).toBe(2);
  });
});

describe('Phase A nav', () => {
  it('renames Overview→Today and Schedule→Appointments, in daily-flow order', () => {
    const labels = NAV_ITEMS.map((i) => i.label);
    expect(labels).not.toContain('Overview');
    expect(labels).not.toContain('Schedule');
    const daily = NAV_ITEMS.filter((i) => i.section === 'daily').map((i) => i.label);
    expect(daily).toEqual(['Today', 'Appointments', 'Check-in', 'Triage', 'Inbox', 'Orders', 'My Work']);
    expect(NAV_ITEMS.filter((i) => i.section === 'clinic').map((i) => i.label)).toEqual([
      'Patients', 'Clients', 'Bookings', 'Availability', 'Inventory',
    ]);
    expect(NAV_ITEMS.filter((i) => i.section === 'plan').map((i) => i.label)).toEqual([
      'Billing', 'Reminders', 'Announcements', 'Analytics',
    ]);
  });
  it('keeps role gating: staffGroomer sees no Billing/Analytics/Admin', () => {
    const labels = visibleNav('staffGroomer').map((i) => i.label);
    expect(labels).not.toContain('Billing');
    expect(labels).not.toContain('Analytics');
    expect(labels).not.toContain('Admin');
    expect(labels).toContain('Announcements');
  });
});
