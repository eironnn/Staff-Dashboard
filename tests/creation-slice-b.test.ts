// tests/creation-slice-b.test.ts — missing-creation-features Slice B:
// staff create-appointment, inbox thread creation, client counters
// (visitCount/lifetimeSpend/noShows), recurring rule creation, and
// reminder due-date generation (seed-store actions; the API mirrors
// these contracts and is covered by the backend Jest specs).
import { beforeEach, describe, expect, it } from 'vitest';
import {
  demoUserForRole,
  getAppointments,
  getOwners,
  getRecurringRules,
  getReminders,
  getThreads,
  setCurrentUserSeed,
} from '@/lib/data';
import {
  advanceQueue,
  confirmBooking,
  createAppointment,
  createRecurring,
  createThread,
  deleteAppointment,
  deleteRecurring,
  deleteReminder,
  deleteThread,
  generateReminders,
  markInvoicePaid,
  markNoShow,
  undoBookingDecision,
  undoNoShow,
  undoQueueAdvance,
  unmarkInvoicePaid,
} from '@/lib/actions';

const owner = (id: string) => getOwners().find((o) => o.id === id)!;

describe('createAppointment', () => {
  beforeEach(() => setCurrentUserSeed(demoUserForRole('vet')));

  it('creates a request-pending booking with catalog price and notes', async () => {
    const r = await createAppointment({
      petId: 'p1',
      serviceId: 'sv1',
      staffId: 's1',
      start: '2028-01-10T10:00',
      notes: '  Owner asked for a morning slot  ',
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.appointment.status).toBe('requestPending');
    expect(r.appointment.price).toBe(850);
    expect(r.appointment.durationMinutes).toBe(30);
    expect(r.appointment.notes).toBe('Owner asked for a morning slot');
    expect(getAppointments().some((a) => a.id === r.appointment.id)).toBe(true);

    // Overlapping the same staff member is refused with a clear error.
    const clash = await createAppointment({
      petId: 'p2',
      serviceId: 'sv1',
      staffId: 's1',
      start: '2028-01-10T10:15',
    });
    expect(clash.ok).toBe(false);
    if (!clash.ok) expect(clash.error).toContain('overlaps');

    // Undo of create deletes the pending request.
    const del = await deleteAppointment(r.appointment.id);
    expect(del.ok).toBe(true);
    expect(getAppointments().some((a) => a.id === r.appointment.id)).toBe(false);
  });

  it('refuses line-mismatched assignees and unknown pets/services', async () => {
    // Grooming assigned to the vet.
    await expect(
      createAppointment({
        petId: 'p1', serviceId: 'sv4', staffId: 's1', start: '2028-01-11T10:00',
      }),
    ).resolves.toMatchObject({ ok: false });
    // Clinical assigned to the groomer.
    await expect(
      createAppointment({
        petId: 'p1', serviceId: 'sv1', staffId: 's3', start: '2028-01-11T10:00',
      }),
    ).resolves.toMatchObject({ ok: false });
    await expect(
      createAppointment({
        petId: 'nope', serviceId: 'sv1', staffId: 's1', start: '2028-01-11T10:00',
      }),
    ).resolves.toMatchObject({ ok: false });
  });

  it('decided bookings cannot be deleted; undo-decision restores deletability', async () => {
    const r = await createAppointment({
      petId: 'p1', serviceId: 'sv3', staffId: 's1', start: '2028-01-12T10:00',
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    await confirmBooking(r.appointment.id);
    await expect(deleteAppointment(r.appointment.id)).resolves.toMatchObject({
      ok: false,
    });
    await undoBookingDecision(r.appointment.id);
    await expect(deleteAppointment(r.appointment.id)).resolves.toMatchObject({
      ok: true,
    });
  });

  it('Staff & Groomer may create a clinical request but not delete/decide it', async () => {
    setCurrentUserSeed(demoUserForRole('staffGroomer'));
    const r = await createAppointment({
      petId: 'p1', serviceId: 'sv1', staffId: 's1', start: '2028-01-13T10:00',
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    await expect(deleteAppointment(r.appointment.id)).rejects.toThrow(
      /only decide grooming/,
    );
    setCurrentUserSeed(demoUserForRole('vet'));
    await deleteAppointment(r.appointment.id);
  });
});

describe('createThread', () => {
  beforeEach(() => setCurrentUserSeed(demoUserForRole('vet')));

  it('starts a thread to a client with an opening staff message', async () => {
    const r = await createThread({
      clientId: 'o1',
      petId: 'p1',
      subject: 'Lab results ready',
      message: 'Hi Maria, Biscuit’s results are ready.',
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.thread.title).toBe('Lab results ready');
    expect(r.thread.subtitle).toBe('Maria Santos · Biscuit');
    expect(r.thread.clientId).toBe('o1');
    expect(r.thread.assigneeId).toBe('s1');
    expect(r.thread.lastMessage.sentByMe).toBe(false);
    expect(r.thread.lastMessage.author).toBe('vet');
    expect(getThreads().some((t) => t.id === r.thread.id)).toBe(true);

    // Undo of create deletes the unanswered thread.
    await expect(deleteThread(r.thread.id)).resolves.toMatchObject({ ok: true });
    expect(getThreads().some((t) => t.id === r.thread.id)).toBe(false);
  });

  it('refuses a pet that belongs to another client', async () => {
    await expect(
      createThread({
        clientId: 'o1', petId: 'p3', subject: 'X', message: 'Y',
      }),
    ).resolves.toMatchObject({ ok: false });
    await expect(
      createThread({ clientId: 'nope', subject: 'X', message: 'Y' }),
    ).resolves.toMatchObject({ ok: false });
  });

  it('cannot delete a thread with customer conversation', async () => {
    await expect(deleteThread('th_clinic')).resolves.toMatchObject({
      ok: false,
    });
    expect(getThreads().some((t) => t.id === 'th_clinic')).toBe(true);
  });
});

describe('createRecurring', () => {
  beforeEach(() => setCurrentUserSeed(demoUserForRole('vet')));

  it('creates an active rule with a derived label; duplicate refused', async () => {
    const r = await createRecurring({
      petId: 'p1', serviceId: 'sv3', staffId: 's1',
      weekday: 3, time: '09:00', frequency: 'weekly',
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.rule.label).toBe('Health Checkup · Biscuit');
    expect(r.rule.status).toBe('active');
    expect(getRecurringRules().some((x) => x.id === r.rule.id)).toBe(true);

    await expect(
      createRecurring({
        petId: 'p1', serviceId: 'sv3', staffId: 's1',
        weekday: 3, time: '09:00', frequency: 'biweekly',
      }),
    ).resolves.toMatchObject({ ok: false });

    await expect(deleteRecurring(r.rule.id)).resolves.toMatchObject({ ok: true });
    expect(getRecurringRules().some((x) => x.id === r.rule.id)).toBe(false);
  });

  it('Staff & Groomer create grooming rules only', async () => {
    setCurrentUserSeed(demoUserForRole('staffGroomer'));
    await expect(
      createRecurring({
        petId: 'p1', serviceId: 'sv3', staffId: 's1',
        weekday: 1, time: '09:00', frequency: 'weekly',
      }),
    ).rejects.toThrow(/only manage grooming/);
    const r = await createRecurring({
      petId: 'p2', serviceId: 'sv4', staffId: 's3',
      weekday: 1, time: '09:00', frequency: 'biweekly', label: 'Mochi groom',
    });
    expect(r.ok).toBe(true);
    if (r.ok) await deleteRecurring(r.rule.id);
  });
});

describe('client counters', () => {
  beforeEach(() => setCurrentUserSeed(demoUserForRole('vet')));

  it('visit Done increments visitCount; undo Done reverses it', async () => {
    const before = owner('o1').visitCount;
    const done = await advanceQueue('we1', 'done');
    expect(done.ok).toBe(true);
    if (!done.ok || !done.invoice) return;
    expect(owner('o1').visitCount).toBe(before + 1);

    // Paying the visit invoice moves lifetimeSpend; unmarking reverses.
    const spendBefore = owner('o1').lifetimeSpend;
    const paid = await markInvoicePaid(done.invoice.id, 'cash');
    expect(paid.ok).toBe(true);
    expect(owner('o1').lifetimeSpend).toBe(spendBefore + done.invoice.amount);
    await unmarkInvoicePaid(done.invoice.id);
    expect(owner('o1').lifetimeSpend).toBe(spendBefore);

    const undone = await undoQueueAdvance('we1');
    expect(undone.ok).toBe(true);
    expect(owner('o1').visitCount).toBe(before);
  });

  it('unmarking a seed-paid invoice does not move lifetimeSpend (no double-count)', async () => {
    const before = owner('o3').lifetimeSpend;
    await unmarkInvoicePaid('inv3');
    expect(owner('o3').lifetimeSpend).toBe(before);
    // Re-marking counts it from now on.
    const paid = await markInvoicePaid('inv3', 'card');
    expect(paid.ok).toBe(true);
    expect(owner('o3').lifetimeSpend).toBe(before + 3800);
    await unmarkInvoicePaid('inv3');
    expect(owner('o3').lifetimeSpend).toBe(before);
    await markInvoicePaid('inv3', 'card');
  });

  it('mark no-show increments noShows; undo reverses; guards hold', async () => {
    const before = owner('o1').noShows;
    const marked = await markNoShow('a1'); // confirmed, in the past
    expect(marked.ok).toBe(true);
    expect(owner('o1').noShows).toBe(before + 1);
    await expect(markNoShow('a1')).resolves.toMatchObject({ ok: false });
    const undone = await undoNoShow('a1');
    expect(undone.ok).toBe(true);
    expect(owner('o1').noShows).toBe(before);

    // Pending request and checked-in visit cannot be no-shows.
    await expect(markNoShow('ap-req-1')).resolves.toMatchObject({ ok: false });
    await expect(markNoShow('ap-conf-1')).resolves.toMatchObject({ ok: false });
  });

  it('a future confirmed booking cannot be a no-show yet', async () => {
    const r = await createAppointment({
      petId: 'p1', serviceId: 'sv1', staffId: 's1', start: '2028-06-01T10:00',
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    await confirmBooking(r.appointment.id);
    await expect(markNoShow(r.appointment.id)).resolves.toMatchObject({
      ok: false,
    });
    await undoBookingDecision(r.appointment.id);
    await deleteAppointment(r.appointment.id);
  });
});

describe('generateReminders', () => {
  beforeEach(() => setCurrentUserSeed(demoUserForRole('vet')));

  it('creates pending deduped reminders; re-running creates none', async () => {
    const first = await generateReminders();
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.createdCount).toBeGreaterThan(0);
    for (const r of first.created) {
      expect(r.status).toBe('pending');
      expect(r.dedupeKey).toBeTruthy();
      expect(getReminders().some((x) => x.id === r.id)).toBe(true);
    }
    const second = await generateReminders();
    expect(second.ok).toBe(true);
    if (second.ok) {
      expect(second.createdCount).toBe(0);
      expect(second.skippedCount).toBeGreaterThan(0);
    }
    for (const r of first.created) await deleteReminder(r.id);
  });
});
