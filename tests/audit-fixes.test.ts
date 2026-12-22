// tests/audit-fixes.test.ts — pre-backend audit fixes (2026-12-22).
// Denied-role behavior is proven against the server actions themselves
// (cookie-stubbed actor), not by nav visibility — the audit lesson.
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
  SEED_TODAY,
  demoUserForRole,
  getAppointmentsForDay,
  setCurrentUserSeed,
  todayISO,
} from '@/lib/data';
import { can, visibleNav } from '@/lib/access';
import {
  cancelOrder,
  confirmBooking,
  declineBooking,
  deleteStaffReply,
  escalateTriage,
  overrideUrgency,
  pauseRecurring,
  recordVerdict,
  removeWaitlistEntry,
  restoreStaffReply,
  restoreWaitlistEntry,
  undoCancelOrder,
  undoLastChange,
  undoTriageVerdict,
  updateWeeklyHours,
} from '@/lib/actions';

let storeSnap: string;

beforeEach(() => {
  storeSnap = JSON.stringify(__store);
  stubRole = undefined;
  setCurrentUserSeed(demoUserForRole('admin'));
});

afterEach(() => {
  const snap = JSON.parse(storeSnap) as typeof __store;
  for (const k of Object.keys(__store) as (keyof typeof __store)[]) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (__store as any)[k] = (snap as any)[k];
  }
  stubRole = undefined;
  setCurrentUserSeed(demoUserForRole('admin'));
});

describe('item 1 — triage gate (staffGroomer denied, Oct 17 decision)', () => {
  it('recordVerdict throws for staffGroomer and records nothing', async () => {
    stubRole = 'staffGroomer';
    await expect(recordVerdict('tc1', 'confirmed', 'note', 's2')).rejects.toThrow(
      /not permitted|triage/i,
    );
    expect(__store.triageQueue.find((t) => t.id === 'tc1')!.reviewStatus).toBe('new');
  });

  it('overrideUrgency and escalateTriage throw for staffGroomer', async () => {
    stubRole = 'staffGroomer';
    await expect(overrideUrgency('tc1', 'urgent', 'why', 's2')).rejects.toThrow();
    await expect(escalateTriage('tc1', 'callback', 'note', 's2')).rejects.toThrow();
  });

  it('undoTriageVerdict throws for staffGroomer', async () => {
    stubRole = 'staffGroomer';
    await expect(undoTriageVerdict('tc-r1')).rejects.toThrow();
  });

  it('vet can still record a verdict', async () => {
    stubRole = 'vet';
    await recordVerdict('tc1', 'confirmed', 'looks fine', 's1');
    expect(__store.triageQueue.find((t) => t.id === 'tc1')!.reviewStatus).toBe('reviewed');
  });

  it('Triage is absent from staffGroomer nav, present for vet/admin', () => {
    expect(visibleNav('staffGroomer').map((i) => i.href)).not.toContain('/triage');
    expect(visibleNav('vet').map((i) => i.href)).toContain('/triage');
    expect(visibleNav('admin').map((i) => i.href)).toContain('/triage');
  });
});

describe('item 2 — order cancel/refund is admin-only', () => {
  it.each(['vet', 'staffGroomer'] as const)(
    'cancelOrder throws for %s and leaves the order untouched',
    async (role) => {
      stubRole = role;
      const before = __store.orders.find((o) => o.id === 'o1')!.status;
      await expect(cancelOrder('o1')).rejects.toThrow(/not permitted|refund/i);
      expect(__store.orders.find((o) => o.id === 'o1')!.status).toBe(before);
    },
  );

  it('undoCancelOrder throws for vet', async () => {
    stubRole = 'vet';
    await expect(undoCancelOrder('o1')).rejects.toThrow();
  });

  it('admin can still cancel', async () => {
    stubRole = 'admin';
    const { order } = await cancelOrder('o1');
    expect(order.status).toBe('cancelled');
  });
});

describe('item 4 — roles-editor overrides actually enforce', () => {
  it('override off removes the nav item for that role', () => {
    __store.permissionOverrides = { reminders: { vet: false } };
    expect(can('vet', 'reminders')).toBe(false);
    expect(visibleNav('vet').map((i) => i.href)).not.toContain('/reminders');
    expect(visibleNav('admin').map((i) => i.href)).toContain('/reminders');
  });

  it('override off denies the server action for that role', async () => {
    __store.permissionOverrides = { ordersAdvance: { staffGroomer: false } };
    stubRole = 'staffGroomer';
    const { advanceOrder } = await import('@/lib/actions');
    await expect(advanceOrder('o1')).rejects.toThrow(/not permitted/i);
  });
});

describe('item 9 — seed dates relative to today', () => {
  it('SEED_TODAY is the current Manila date', () => {
    expect(SEED_TODAY).toBe(todayISO(new Date()));
  });

  it('seed has appointments on SEED_TODAY (Today page is alive)', () => {
    expect(getAppointmentsForDay(SEED_TODAY).length).toBeGreaterThan(0);
  });

  it('scheduled announcement is in the future relative to SEED_TODAY', () => {
    const an2 = __store.announcements.find((a) => a.id === 'an2')!;
    expect(an2.scheduledFor!.slice(0, 10) > SEED_TODAY).toBe(true);
  });

  it('no seed appointment is stranded in a past month', () => {
    const upcoming = __store.appointments.filter(
      (a) => a.status === 'requestPending' || a.status === 'confirmed',
    );
    for (const a of upcoming) {
      expect(a.start.slice(0, 10) >= SEED_TODAY.slice(0, 8) + '01').toBe(true);
    }
  });
});

describe('item 3 — booking service-line + availability gates', () => {
  it('staffGroomer cannot confirm a clinical booking (ap-req-1, Vet Consultation)', async () => {
    stubRole = 'staffGroomer';
    await expect(confirmBooking('ap-req-1')).rejects.toThrow(/grooming/i);
    expect(__store.appointments.find((a) => a.id === 'ap-req-1')!.status).toBe('requestPending');
  });

  it('staffGroomer can confirm a grooming booking (ap-req-3, Bath & Brush)', async () => {
    stubRole = 'staffGroomer';
    await confirmBooking('ap-req-3');
    expect(__store.appointments.find((a) => a.id === 'ap-req-3')!.status).toBe('confirmed');
  });

  it('staffGroomer cannot decline a clinical booking; vet can confirm it', async () => {
    stubRole = 'staffGroomer';
    await expect(declineBooking('ap-req-1')).rejects.toThrow(/grooming/i);
    stubRole = 'vet';
    await confirmBooking('ap-req-1');
    expect(__store.appointments.find((a) => a.id === 'ap-req-1')!.status).toBe('confirmed');
  });

  it('staffGroomer cannot pause a clinical recurring rule (rr1), can pause grooming (rr2)', async () => {
    stubRole = 'staffGroomer';
    await expect(pauseRecurring('rr1')).rejects.toThrow(/grooming/i);
    const r = await pauseRecurring('rr2');
    expect(r.ok).toBe(true);
  });

  it('vet edits own availability (s1) but not others (s2); admin edits others', async () => {
    const days = structuredClone(__store.availability.find((a) => a.staffId === 's1')!.days);
    stubRole = 'vet';
    await updateWeeklyHours('s1', days);
    await expect(updateWeeklyHours('s2', days)).rejects.toThrow(/not permitted/i);
    stubRole = 'staffGroomer';
    await expect(updateWeeklyHours('s3', days)).rejects.toThrow(/not permitted/i);
    stubRole = 'admin';
    await updateWeeklyHours('s2', days);
  });
});

describe('item 5 — reversibility holes', () => {
  it('deleteStaffReply records a descriptor; shell undo restores the exact message', async () => {
    const before = structuredClone(__store.threadMessages.find((m) => m.id === 'm3')!);
    const res = await deleteStaffReply('th_clinic', 'm3');
    expect(res.ok).toBe(true);
    expect(__store.threadMessages.some((m) => m.id === 'm3')).toBe(false);
    const back = await undoLastChange();
    expect(back.ok).toBe(true);
    expect(__store.threadMessages.find((m) => m.id === 'm3')).toEqual(before);
  });

  it('restoreStaffReply duplicate restore fails gracefully', async () => {
    const msg = structuredClone(__store.threadMessages.find((m) => m.id === 'm3')!);
    const res = await restoreStaffReply(msg);
    expect(res.ok).toBe(false);
  });

  it('removeWaitlistEntry undo restores the exact entry (id/notified/addedAt)', async () => {
    const before = structuredClone(__store.waitlist.find((w) => w.id === 'wl1')!);
    const res = await removeWaitlistEntry('wl1');
    expect(res.ok).toBe(true);
    expect(__store.waitlist.some((w) => w.id === 'wl1')).toBe(false);
    const back = await undoLastChange();
    expect(back.ok).toBe(true);
    expect(__store.waitlist.find((w) => w.id === 'wl1')).toEqual(before);
  });

  it('restoreWaitlistEntry duplicate restore fails gracefully', async () => {
    const entry = structuredClone(__store.waitlist.find((w) => w.id === 'wl1')!);
    const res = await restoreWaitlistEntry(entry);
    expect(res.ok).toBe(false);
  });
});
