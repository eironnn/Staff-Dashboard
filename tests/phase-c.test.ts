// tests/phase-c.test.ts — Phase C: connected flows + undo everywhere.
// Each test snapshots the store slices it touches and restores them, so
// tests stay independent within this file (vitest isolates files).
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { __store, addDaysISO, SEED_TODAY } from '@/lib/data';
import {
  getAppointments,
  getAppointmentsForDay,
  getActiveAppointments,
  getInvoices,
  getOrder,
  getOrdersForPickup,
  getProduct,
  getTriageQueue,
  getWeeklyHours,
  outstandingTotal,
  collectedTotal,
  orderTotal,
} from '@/lib/data';
import { notificationVisible } from '@/lib/access';
import {
  advanceOrder,
  advanceQueue,
  assignThread,
  cancelOrder,
  confirmBooking,
  createReminder,
  deleteProduct,
  deleteReminder,
  deleteStaffReply,
  adjustStock,
  addProduct,
  updateProduct,
  escalateTriage,
  joinWaitlist,
  markAllNotificationsRead,
  markInvoicePaid,
  markNotificationRead,
  notifyWaitlist,
  overrideUrgency,
  removeWaitlistEntry,
  restoreBranch,
  restoreNotificationsUnread,
  restoreThreadAssignment,
  restoreWeeklyHours,
  rescheduleBooking,
  sendStaffReply,
  stepBackOrder,
  undoBookingDecision,
  undoCancelOrder,
  undoPickupOrder,
  undoQueueAdvance,
  undoRescheduleBooking,
  undoTriageVerdict,
  unmarkInvoicePaid,
  unmarkNotificationRead,
  unnotifyWaitlist,
  updateBranch,
  updateWeeklyHours,
  verifyPickupCode,
} from '@/lib/actions';

let snap: Record<string, unknown> = {};

beforeEach(() => {
  snap = {
    orders: structuredClone(__store.orders),
    products: structuredClone(__store.products),
    batches: structuredClone(__store.productBatches),
    invoices: structuredClone(__store.invoices),
    refunds: structuredClone(__store.refunds),
    appointments: structuredClone(__store.appointments),
    triage: structuredClone(__store.triageQueue),
    waiting: structuredClone(__store.waitingEntries),
    waitlist: structuredClone(__store.waitlist),
    availability: structuredClone(__store.availability),
    notifications: structuredClone(__store.notifications),
    threads: structuredClone(__store.threads),
    threadMessages: structuredClone(__store.threadMessages),
    reminders: structuredClone(__store.reminders),
    branches: structuredClone(__store.branches),
  };
});

afterEach(() => {
  const restore = <T>(arr: T[], s: T[]) => {
    arr.length = 0;
    arr.push(...structuredClone(s));
  };
  restore(__store.orders, snap.orders as typeof __store.orders);
  restore(__store.products, snap.products as typeof __store.products);
  restore(__store.productBatches, snap.batches as typeof __store.productBatches);
  restore(__store.invoices, snap.invoices as typeof __store.invoices);
  restore(__store.refunds, snap.refunds as typeof __store.refunds);
  restore(__store.appointments, snap.appointments as typeof __store.appointments);
  restore(__store.triageQueue, snap.triage as typeof __store.triageQueue);
  restore(__store.waitingEntries, snap.waiting as typeof __store.waitingEntries);
  restore(__store.waitlist, snap.waitlist as typeof __store.waitlist);
  restore(__store.availability, snap.availability as typeof __store.availability);
  restore(__store.notifications, snap.notifications as typeof __store.notifications);
  restore(__store.threads, snap.threads as typeof __store.threads);
  restore(__store.threadMessages, snap.threadMessages as typeof __store.threadMessages);
  restore(__store.reminders, snap.reminders as typeof __store.reminders);
  restore(__store.branches, snap.branches as typeof __store.branches);
});

describe('pickup deducts stock and undo restores it', () => {
  it('verifyPickupCode deducts each line and undoPickupOrder restores it', async () => {
    const beforePr3 = getProduct('pr3').stock;
    const beforePr2 = getProduct('pr2').stock;
    const r = await verifyPickupCode('o1', 'PC-4820');
    expect(getOrder('o1').status).toBe('pickedUp');
    expect(r.deducted).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ productId: 'pr3', qty: 2 }),
        expect.objectContaining({ productId: 'pr2', qty: 3 }),
      ]),
    );
    expect(getProduct('pr3').stock).toBe(beforePr3 - 2);
    expect(getProduct('pr2').stock).toBe(beforePr2 - 3);
    expect(getOrdersForPickup().some((o) => o.id === 'o1')).toBe(false);
    const back = await undoPickupOrder('o1');
    expect(back.order.status).toBe('paid');
    expect(getProduct('pr3').stock).toBe(beforePr3);
    expect(getProduct('pr2').stock).toBe(beforePr2);
  });

  it('advanceOrder to pickedUp also deducts, and stepBack reverses earlier steps', async () => {
    const before = getProduct('pr1').stock;
    await advanceOrder('o2'); // paid -> preparing
    expect(getOrder('o2').status).toBe('preparing');
    const back = await stepBackOrder('o2');
    expect(back.order.status).toBe('paid');
    await advanceOrder('o2');
    await advanceOrder('o2'); // readyForPickup
    const r = await advanceOrder('o2'); // pickedUp
    expect(r.order.status).toBe('pickedUp');
    expect(getProduct('pr1').stock).toBe(before - 1);
    await undoPickupOrder('o2');
    expect(getOrder('o2').status).toBe('readyForPickup');
    expect(getProduct('pr1').stock).toBe(before);
  });

  it('unknown products are skipped, never a crash', async () => {
    const knownBefore = getProduct('pr1').stock;
    __store.orders.push({
      id: 'o-test-unknown',
      placedAt: '2026-10-27T10:00:00',
      lines: [
        { productId: 'pr-nope', qty: 5, unitPrice: 100 },
        { productId: 'pr1', qty: 1, unitPrice: 1240 },
      ],
      status: 'readyForPickup',
      pickupCode: 'PC-TEST',
      method: 'Cash',
    });
    const r = await verifyPickupCode('o-test-unknown', 'PC-TEST');
    expect(r.skipped).toContain('pr-nope');
    expect(getProduct('pr1').stock).toBe(knownBefore - 1);
    await undoPickupOrder('o-test-unknown');
    expect(getProduct('pr1').stock).toBe(knownBefore);
  });
});

describe('completing a visit auto-creates an invoice', () => {
  function seedVisit() {
    __store.appointments.push({
      id: 'ap-c-test',
      petId: 'p1',
      serviceId: 'sv1',
      staffId: 's1',
      start: '2026-10-27T10:00:00',
      durationMinutes: 30,
      status: 'confirmed',
      price: 850,
      sickPet: false,
    });
    __store.waitingEntries.push({
      id: 'we-c-test',
      appointmentId: 'ap-c-test',
      queueNumber: 99,
      stage: 'waiting',
      checkedInAt: '2026-10-27T09:55:00',
    });
  }

  it('Done creates an Unpaid invoice for the appointment price; undo removes exactly it', async () => {
    seedVisit();
    const outstandingBefore = outstandingTotal(getInvoices());
    const r1 = await advanceQueue('we-c-test', 'inRoom');
    expect(r1.ok).toBe(true);
    const r2 = await advanceQueue('we-c-test', 'done');
    expect(r2.ok).toBe(true);
    if (!r2.ok) throw new Error('advance to done failed');
    expect(r2.invoice).toBeDefined();
    expect(r2.invoice!.amount).toBe(850); // appointment price (sv1 = 850)
    expect(r2.invoice!.status).toBe('unpaid');
    expect(r2.invoice!.petName).toBe('Biscuit');
    expect(r2.invoice!.description).toBe('Vet Consultation');
    expect(outstandingTotal(getInvoices())).toBe(outstandingBefore + 850);
    const back = await undoQueueAdvance('we-c-test');
    expect(back.ok).toBe(true);
    if (!back.ok) throw new Error('undo queue failed');
    expect(back.entry.stage).toBe('inRoom');
    expect(getInvoices().some((i) => i.id === r2.invoice!.id)).toBe(false);
    expect(outstandingTotal(getInvoices())).toBe(outstandingBefore);
    const back2 = await undoQueueAdvance('we-c-test');
    expect(back2.ok).toBe(true);
    if (!back2.ok) throw new Error('undo to waiting failed');
    expect(back2.entry.stage).toBe('waiting');
  });

  it('undo of a completed visit is refused while its invoice is paid', async () => {
    seedVisit();
    await advanceQueue('we-c-test', 'inRoom');
    const r = await advanceQueue('we-c-test', 'done');
    if (!r.ok || !r.invoice) throw new Error('setup failed');
    const paid = await markInvoicePaid(r.invoice.id, 'cash');
    expect(paid.ok).toBe(true);
    const refused = await undoQueueAdvance('we-c-test');
    expect(refused.ok).toBe(false);
    await unmarkInvoicePaid(r.invoice.id);
    const ok = await undoQueueAdvance('we-c-test');
    expect(ok.ok).toBe(true);
  });
});

describe('refund restocks and posts to Billing; undo reverses it', () => {
  it('cancelling a picked-up order restocks and creates a refund; undo reverses both', async () => {
    await verifyPickupCode('o1', 'PC-4820');
    const afterPickupPr3 = getProduct('pr3').stock;
    const refundsBefore = __store.refunds.length;
    const total = orderTotal(getOrder('o1'));
    const r = await cancelOrder('o1');
    expect(getOrder('o1').status).toBe('cancelled');
    expect(getProduct('pr3').stock).toBe(afterPickupPr3 + 2);
    expect(__store.refunds.length).toBe(refundsBefore + 1);
    expect(r.refund!.amount).toBe(total);
    expect(r.refund!.orderId).toBe('o1');
    const back = await undoCancelOrder('o1');
    expect(back.ok).toBe(true);
    if (!back.ok) throw new Error('expected ok');
    expect(back.order.status).toBe('pickedUp');
    expect(getProduct('pr3').stock).toBe(afterPickupPr3);
    expect(__store.refunds.length).toBe(refundsBefore);
  });

  it('cancelling a paid order posts a refund but does not restock (nothing left the shelf)', async () => {
    const before = getProduct('pr3').stock;
    const r = await cancelOrder('o1');
    expect(r.refund!.amount).toBe(orderTotal(getOrder('o1')));
    expect(getProduct('pr3').stock).toBe(before);
    const back = await undoCancelOrder('o1');
    expect(back.ok).toBe(true);
    if (!back.ok) throw new Error('expected ok');
    expect(back.order.status).toBe('paid');
    expect(__store.refunds.some((x) => x.id === r.refund!.id)).toBe(false);
  });
});

describe('booking confirm flows to Appointments/Today by status flip', () => {
  it('confirm moves a request into Upcoming; undo returns it to Requests', async () => {
    const day = getAppointmentsForDay(addDaysISO(SEED_TODAY, -1));
    expect(day.some((a) => a.id === 'ap-req-2')).toBe(true);
    await confirmBooking('ap-req-2');
    const appt = getAppointments().find((a) => a.id === 'ap-req-2')!;
    expect(appt.status).toBe('confirmed');
    // Appointments Upcoming filter = ACTIVE (confirmed included); Today
    // uses getAppointmentsForDay with no status filter, so the row is
    // visible in both once confirmed.
    expect(getActiveAppointments().some((a) => a.id === 'ap-req-2')).toBe(true);
    expect(getAppointmentsForDay(addDaysISO(SEED_TODAY, -1)).some((a) => a.id === 'ap-req-2' && a.status === 'confirmed')).toBe(true);
    await undoBookingDecision('ap-req-2');
    expect(getAppointments().find((a) => a.id === 'ap-req-2')!.status).toBe('requestPending');
  });
});

describe('triage verdict undo removes the escalated appointment', () => {
  it('escalate pushes ap-esc-tc1; undo removes only that appointment and reopens the case', async () => {
    const before = __store.appointments.length;
    await escalateTriage('tc1', 'booking', 'Needs a vet soon', 's1');
    expect(__store.appointments.some((a) => a.id === 'ap-esc-tc1')).toBe(true);
    expect(getTriageQueue().find((t) => t.id === 'tc1')!.reviewStatus).toBe('reviewed');
    await undoTriageVerdict('tc1');
    expect(__store.appointments.some((a) => a.id === 'ap-esc-tc1')).toBe(false);
    expect(__store.appointments.length).toBe(before);
    expect(getTriageQueue().find((t) => t.id === 'tc1')!.reviewStatus).toBe('new');
  });

  it('override urgency is restored by undo', async () => {
    const orig = getTriageQueue().find((t) => t.id === 'tc2')!.urgency;
    await overrideUrgency('tc2', 'urgent', 'Getting worse', 's1');
    expect(getTriageQueue().find((t) => t.id === 'tc2')!.urgency).toBe('urgent');
    await undoTriageVerdict('tc2');
    expect(getTriageQueue().find((t) => t.id === 'tc2')!.urgency).toBe(orig);
  });
});

describe('mark-paid moves totals by derivation', () => {
  it('markInvoicePaid raises Collected and lowers Outstanding; unmark reverses', async () => {
    const beforeOut = outstandingTotal(getInvoices());
    const beforeCol = collectedTotal(getInvoices());
    const r = await markInvoicePaid('inv11', 'cash');
    expect(r.ok).toBe(true);
    expect(outstandingTotal(getInvoices())).toBe(beforeOut - 1790);
    expect(collectedTotal(getInvoices())).toBe(beforeCol + 1790);
    await unmarkInvoicePaid('inv11');
    expect(outstandingTotal(getInvoices())).toBe(beforeOut);
    expect(collectedTotal(getInvoices())).toBe(beforeCol);
  });
});

describe('reschedule revert restores the original start', () => {
  it('reschedule then undoRescheduleBooking restores the original time', async () => {
    const orig = getAppointments().find((a) => a.id === 'ap-req-3')!.start;
    await rescheduleBooking('ap-req-3', '2026-10-20T15:00:00');
    expect(getAppointments().find((a) => a.id === 'ap-req-3')!.start).toBe('2026-10-20T15:00:00');
    await undoRescheduleBooking('ap-req-3', orig);
    expect(getAppointments().find((a) => a.id === 'ap-req-3')!.start).toBe(orig);
  });
});

describe('availability snapshot revert', () => {
  it('restoreWeeklyHours returns the previous week', async () => {
    const prev = structuredClone(getWeeklyHours('s1'));
    const cleared = prev.map((d) => ({ ...d, enabled: false, blocks: [] }));
    await updateWeeklyHours('s1', cleared);
    expect(getWeeklyHours('s1').every((d) => !d.enabled)).toBe(true);
    await restoreWeeklyHours('s1', prev);
    expect(getWeeklyHours('s1')).toEqual(prev);
  });
});

describe('stock and product undo', () => {
  it('adjustStock +/− and its opposite-delta undo', async () => {
    const before = getProduct('pr1').stock;
    const up = await adjustStock('pr1', 3);
    expect(up.ok).toBe(true);
    expect(getProduct('pr1').stock).toBe(before + 3);
    const down = await adjustStock('pr1', -3);
    expect(down.ok).toBe(true);
    expect(getProduct('pr1').stock).toBe(before);
    await adjustStock('pr1', -(before + 100));
    expect(getProduct('pr1').stock).toBe(0); // floored, never negative
  });

  it('addProduct then deleteProduct removes it; updateProduct reverts with previous values', async () => {
    const res = await addProduct({ name: 'Phase C Test Food', need: 'Food', price: 100, stock: 5 });
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error('add failed');
    const id = res.product.id;
    expect(getProduct(id).name).toBe('Phase C Test Food');
    const prev = { name: getProduct(id).name, price: getProduct(id).price };
    const edited = await updateProduct(id, { name: 'Renamed', price: 200 });
    expect(edited.ok).toBe(true);
    const reverted = await updateProduct(id, prev);
    expect(reverted.ok).toBe(true);
    expect(getProduct(id).name).toBe('Phase C Test Food');
    const del = await deleteProduct(id);
    expect(del.ok).toBe(true);
    expect(__store.products.some((p) => p.id === id)).toBe(false);
  });
});

describe('notification unmark', () => {
  it('mark read then unmark restores unread; mark-all then restore restores the unread set', async () => {
    const target = __store.notifications.find((n) => !n.read && notificationVisible('admin', n));
    expect(target).toBeDefined();
    const updated = await markNotificationRead(target!.id);
    expect(updated.read).toBe(true);
    const back = await unmarkNotificationRead(target!.id);
    expect(back.read).toBe(false);

    const wasUnread = __store.notifications
      .filter((n) => !n.read && notificationVisible('admin', n))
      .map((n) => n.id);
    expect(wasUnread.length).toBeGreaterThan(0);
    await markAllNotificationsRead();
    expect(__store.notifications.filter((n) => notificationVisible('admin', n)).every((n) => n.read)).toBe(true);
    const restored = await restoreNotificationsUnread(wasUnread);
    expect(restored.filter((n) => wasUnread.includes(n.id)).every((n) => !n.read)).toBe(true);
  });
});

describe('inbox reply and assignment undo', () => {
  it('sendStaffReply returns the message; deleteStaffReply removes it and restores lastMessage', async () => {
    const thread = __store.threads[0];
    const prevLast = thread.lastMessage;
    const msg = await sendStaffReply(thread.id, 'Phase C test reply', 'vet');
    expect(__store.threadMessages.some((m) => m.id === msg.id)).toBe(true);
    expect(thread.lastMessage.id).toBe(msg.id);
    const del = await deleteStaffReply(thread.id, msg.id);
    expect(del.ok).toBe(true);
    expect(__store.threadMessages.some((m) => m.id === msg.id)).toBe(false);
    expect(thread.lastMessage.id).toBe(prevLast.id);
  });

  it('assign then restore assignment returns the previous assignee', async () => {
    const thread = __store.threads[0];
    const prev = thread.assigneeId ?? null;
    await assignThread(thread.id, 's1');
    expect(thread.assigneeId).toBe('s1');
    await restoreThreadAssignment(thread.id, prev);
    expect(thread.assigneeId).toBe(prev ?? undefined);
  });
});

describe('reminder, waitlist, branch undo', () => {
  it('createReminder then deleteReminder removes it', async () => {
    const r = await createReminder({ petId: 'p1', type: 'vaccine', label: 'Test vaccine due', dueAt: '2026-11-01', source: 'Test' });
    expect(r.ok).toBe(true);
    if (!r.ok) throw new Error('create failed');
    expect(__store.reminders.some((x) => x.id === r.reminder.id)).toBe(true);
    const del = await deleteReminder(r.reminder.id);
    expect(del.ok).toBe(true);
    expect(__store.reminders.some((x) => x.id === r.reminder.id)).toBe(false);
  });

  it('waitlist join -> notify -> unnotify -> remove', async () => {
    const j = await joinWaitlist({ petName: 'Phase C Pup', contact: '09170000000' });
    expect(j.ok).toBe(true);
    if (!j.ok) throw new Error('join failed');
    const id = j.entry.id;
    const notified = await notifyWaitlist(id);
    expect(notified.notified).toBe(true);
    const unnotified = await unnotifyWaitlist(id);
    expect(unnotified.notified).toBe(false);
    const removed = await removeWaitlistEntry(id);
    expect(removed.ok).toBe(true);
    expect(__store.waitlist.some((w) => w.id === id)).toBe(false);
  });

  it('updateBranch then restoreBranch returns previous phone/hours', async () => {
    const b = __store.branches[0];
    const prev = { phone: b.phone, hours: b.hours };
    const edited = await updateBranch(b.id, { phone: '09000000000', hours: '9-5' });
    expect(edited.ok).toBe(true);
    const back = await restoreBranch(b.id, prev.phone, prev.hours);
    expect(back.ok).toBe(true);
    if (!back.ok) throw new Error('restore failed');
    expect(back.branch.phone).toBe(prev.phone);
    expect(back.branch.hours).toBe(prev.hours);
  });
});
