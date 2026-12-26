// tests/phase2-actions.test.ts
// Phase 2/3 server actions. Each test file gets a fresh seed store, so the
// mutations below never leak into other files' tests.
import { describe, it, expect } from 'vitest';
import {
  getAppointments,
  getOrder,
  getTriageQueue,
  getWeeklyHours,
  getProducts,
  getSettings,
  getThread,
} from '@/lib/data';
import {
  rescheduleBooking,
  undoBookingDecision,
  confirmBooking,
  overrideUrgency,
  undoTriageVerdict,
  escalateTriage,
  advanceOrder,
  verifyPickupCode,
  cancelOrder,
  assignThread,
  updateWeeklyHours,
  signOffProduct,
  updateNotification,
} from '@/lib/actions';

describe('rescheduleBooking + undoBookingDecision', () => {
  it('moves a request to the new time, then undo restores the queue', async () => {
    await rescheduleBooking('ap-req-3', '2026-10-20T09:00:00');
    expect(getAppointments().find((a) => a.id === 'ap-req-3')!.start).toBe('2026-10-20T09:00:00');
    await confirmBooking('ap-req-3');
    expect(getAppointments().find((a) => a.id === 'ap-req-3')!.status).toBe('confirmed');
    await undoBookingDecision('ap-req-3');
    const a = getAppointments().find((x) => x.id === 'ap-req-3')!;
    expect(a.status).toBe('requestPending');
    expect(a.cancelNote).toBeUndefined();
  });
  it('rejects rescheduling a non-pending appointment', async () => {
    await expect(rescheduleBooking('a1', '2026-10-20T09:00:00')).rejects.toThrow();
  });
});

describe('overrideUrgency + undoTriageVerdict', () => {
  it('overrides urgency and records an adjusted verdict, then undo restores it', async () => {
    await overrideUrgency('tc2', 'high', 'Escalating — not eating is concerning.', 's1');
    const t = getTriageQueue().find((x) => x.id === 'tc2')!;
    expect(t.urgency).toBe('high');
    expect(t.reviewStatus).toBe('reviewed');
    expect(t.verdict).toBe('adjusted');
    await undoTriageVerdict('tc2');
    const back = getTriageQueue().find((x) => x.id === 'tc2')!;
    expect(back.reviewStatus).toBe('new');
    expect(back.verdict).toBeUndefined();
  });
  it('requires a note', async () => {
    await expect(overrideUrgency('tc1', 'low', '  ', 's1')).rejects.toThrow();
  });
});

describe('escalateTriage', () => {
  it('creates a booking request and marks the case reviewed', async () => {
    await escalateTriage('tc3', 'booking', 'Owner agreed to come in.', 's1');
    const appt = getAppointments().find((a) => a.id === 'ap-esc-tc3')!;
    expect(appt.status).toBe('requestPending');
    expect(appt.petId).toBe('p1');
    const t = getTriageQueue().find((x) => x.id === 'tc3')!;
    expect(t.reviewStatus).toBe('reviewed');
    expect(t.verdictNote).toContain('Escalated to booking');
  });
  it('records a callback verdict without creating a booking', async () => {
    const before = getAppointments().length;
    await escalateTriage('tc1', 'callback', 'Will call this afternoon.', 's1');
    expect(getAppointments().length).toBe(before);
    const t = getTriageQueue().find((x) => x.id === 'tc1')!;
    expect(t.verdictNote).toContain('Callback requested');
  });
});

describe('order board actions', () => {
  it('advances paid → preparing → readyForPickup', async () => {
    await advanceOrder('o1');
    expect(getOrder('o1').status).toBe('preparing');
    await advanceOrder('o1');
    expect(getOrder('o1').status).toBe('readyForPickup');
  });
  it('rejects a wrong pickup code, accepts the right one', async () => {
    await expect(verifyPickupCode('o2', 'PC-0000')).rejects.toThrow();
    expect(getOrder('o2').status).toBe('paid');
    await verifyPickupCode('o2', 'pc-9102');
    expect(getOrder('o2').status).toBe('pickedUp');
  });
  it('cancels an order in the pipeline', async () => {
    await cancelOrder('o1');
    expect(getOrder('o1').status).toBe('cancelled');
    // Phase C: a picked-up order (o2 was picked up by the earlier tests
    // in this file) can now be cancelled as a return — it restocks and
    // posts a refund instead of rejecting.
    const r = await cancelOrder('o2');
    expect(getOrder('o2').status).toBe('cancelled');
    expect(r.refund!.orderId).toBe('o2');
    await expect(cancelOrder('o2')).rejects.toThrow(); // already cancelled
  });
});

describe('inbox assign', () => {
  it('assigns a thread to a staff member', async () => {
    await assignThread('th_ai', 's3');
    expect(getThread('th_ai')!.assigneeId).toBe('s3');
  });
});

describe('availability + inventory + settings', () => {
  it('replaces weekly hours', async () => {
    const days = getWeeklyHours('s3').map((d) => ({ ...d, blocks: [...d.blocks] }));
    await updateWeeklyHours('s3', days.map((d) => (d.day === 0 ? { ...d, enabled: true, blocks: [{ start: '10:00', end: '16:00' }] } : d)));
    expect(getWeeklyHours('s3').find((d) => d.day === 0)!.enabled).toBe(true);
  });
  it('signs off a restricted product', async () => {
    await signOffProduct('pr6', 's1');
    expect(getProducts().find((p) => p.id === 'pr6')!.signoff!.by).toBe('s1');
    await expect(signOffProduct('pr1', 's1')).rejects.toThrow();
  });
  it('toggles a notification', async () => {
    await updateNotification('triageAlerts', false);
    expect(getSettings().notifications.triageAlerts).toBe(false);
  });
});
