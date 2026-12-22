// tests/phase-j.test.ts — Phase J: check-in, clients, billing server actions.
// Guards, queue flow, invoice totals, and registration validation.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  __store,
  collectedTotal,
  demoUserForRole,
  getDayClose,
  getInvoices,
  getOwner,
  getOwners,
  getPet,
  getWaitingEntries,
  getWaitlistEntries,
  outstandingTotal,
  setCurrentUserSeed,
  type Appointment,
  type Invoice,
  type Owner,
  type Pet,
  type WaitingEntry,
  type WaitlistEntry,
} from '@/lib/data';
import { can, visibleNav } from '@/lib/access';
import {
  advanceQueue,
  checkInAppointment,
  closeDay,
  joinWaitlist,
  markInvoicePaid,
  notifyWaitlist,
  registerClient,
  reopenDay,
  undoCheckIn,
  undoRegisterClient,
  unmarkInvoicePaid,
} from '@/lib/actions';

let waitingSnap: WaitingEntry[];
let waitlistSnap: WaitlistEntry[];
let ownersSnap: Owner[];
let petsSnap: Pet[];
let invoicesSnap: Invoice[];
let appointmentsSnap: Appointment[];
let dayCloseSnap: typeof __store.dayClose;

beforeEach(() => {
  waitingSnap = structuredClone(__store.waitingEntries);
  waitlistSnap = structuredClone(__store.waitlist);
  ownersSnap = structuredClone(__store.owners);
  petsSnap = structuredClone(__store.pets);
  invoicesSnap = structuredClone(__store.invoices);
  appointmentsSnap = structuredClone(__store.appointments);
  dayCloseSnap = __store.dayClose;
  setCurrentUserSeed(demoUserForRole('admin'));
});

afterEach(() => {
  __store.waitingEntries.length = 0;
  __store.waitingEntries.push(...waitingSnap);
  __store.waitlist.length = 0;
  __store.waitlist.push(...waitlistSnap);
  __store.owners.length = 0;
  __store.owners.push(...ownersSnap);
  __store.pets.length = 0;
  __store.pets.push(...petsSnap);
  __store.invoices.length = 0;
  __store.invoices.push(...invoicesSnap);
  __store.appointments.length = 0;
  __store.appointments.push(...appointmentsSnap);
  __store.dayClose = dayCloseSnap;
  setCurrentUserSeed(demoUserForRole('admin'));
});

describe('check-in queue flow', () => {
  it('check-in moves an appointment onto the waiting board', async () => {
    // ap-req-1 is requestPending, so confirm it first via the store shape.
    const target = __store.appointments.find((a) => a.id === 'ap-req-1')!;
    target.status = 'confirmed';
    const r = await checkInAppointment('ap-req-1');
    expect(r.ok).toBe(true);
    if (!r.ok) throw new Error(`expected success, got: ${r.error}`);
    const { entry, appointment } = r;
    expect(appointment.id).toBe('ap-req-1');
    expect(entry.stage).toBe('waiting');
    expect(entry.queueNumber).toBeGreaterThan(0);
    expect(getWaitingEntries().some((w) => w.appointmentId === 'ap-req-1')).toBe(true);
  });

  it('returns {ok:false,error} when checking in a non-booked appointment or twice', async () => {
    // Validation failures must return the result (thrown Errors are
    // redacted in production server actions), not reject.
    const bad = await checkInAppointment('a3'); // completed
    expect(bad).toEqual(expect.objectContaining({ ok: false }));
    if (bad.ok) throw new Error('expected failure for completed appointment');
    expect(bad.error).toMatch(/Only confirmed or booked/);
    const twice = await checkInAppointment('ap-conf-1'); // already checked in (seed)
    expect(twice).toEqual(expect.objectContaining({ ok: false }));
    if (twice.ok) throw new Error('expected failure for double check-in');
    expect(twice.error).toBe('That appointment is already checked in.');
  });

  it('advances Waiting → In room → Done, never skipping', async () => {
    const target = __store.appointments.find((a) => a.id === 'ap-req-1')!;
    target.status = 'confirmed';
    const checkedIn = await checkInAppointment('ap-req-1');
    if (!checkedIn.ok) throw new Error(`expected success: ${checkedIn.error}`);
    const { entry } = checkedIn;
    const toRoom = await advanceQueue(entry.id, 'inRoom');
    expect(toRoom.ok).toBe(true);
    if (!toRoom.ok) throw new Error(`expected success: ${toRoom.error}`);
    expect(toRoom.entry.stage).toBe('inRoom');
    const skip = await advanceQueue(entry.id, 'inRoom');
    expect(skip).toEqual(expect.objectContaining({ ok: false }));
    if (skip.ok) throw new Error('expected failure for a skipped stage');
    expect(skip.error).toMatch(/Cannot move from/);
    const done = await advanceQueue(entry.id, 'done');
    expect(done.ok).toBe(true);
    if (!done.ok) throw new Error(`expected success: ${done.error}`);
    expect(done.entry.stage).toBe('done');
  });

  it('undoCheckIn removes the entry from the board', async () => {
    const target = __store.appointments.find((a) => a.id === 'ap-req-1')!;
    target.status = 'confirmed';
    await checkInAppointment('ap-req-1');
    await undoCheckIn('ap-req-1');
    expect(getWaitingEntries().some((w) => w.appointmentId === 'ap-req-1')).toBe(false);
  });

  it('joinWaitlist returns validation failures; notifyWaitlist flags notified', async () => {
    const noName = await joinWaitlist({ petName: '', contact: '+63 1' });
    expect(noName).toEqual(expect.objectContaining({ ok: false }));
    if (noName.ok) throw new Error('expected failure for empty pet name');
    expect(noName.error).toBe("Enter the pet's name.");
    const noContact = await joinWaitlist({ petName: 'Coco', contact: '123' });
    expect(noContact).toEqual(expect.objectContaining({ ok: false }));
    if (noContact.ok) throw new Error('expected failure for short contact');
    expect(noContact.error).toBe('Enter a contact number we can reach you at.');
    const joined = await joinWaitlist({ petName: 'Coco', contact: '+63 917 555 0999' });
    expect(joined.ok).toBe(true);
    if (!joined.ok) throw new Error(`expected success: ${joined.error}`);
    expect(joined.entry.notified).toBe(false);
    expect(getWaitlistEntries().some((w) => w.id === joined.entry.id)).toBe(true);
    expect((await notifyWaitlist(joined.entry.id)).notified).toBe(true);
  });
});

describe('register client', () => {
  it('returns validation failures with the real message (no throw)', async () => {
    const cases: Array<[Parameters<typeof registerClient>[0], string]> = [
      [{ name: '', phone: '+63 917 555 1000' }, "Enter the client's full name."],
      [{ name: 'A B', phone: '123' }, 'Enter a valid phone number.'],
      [
        { name: 'A B', phone: '+63 917 555 1000', email: 'nope' },
        'Enter a valid email address.',
      ],
      // Maria Santos' number — duplicate phone
      [
        { name: 'Copy Cat', phone: '+63 917 555 0201' },
        'A client with this phone number is already registered.',
      ],
    ];
    for (const [input, message] of cases) {
      const r = await registerClient(input);
      expect(r).toEqual(expect.objectContaining({ ok: false }));
      if (r.ok) throw new Error(`expected failure for ${JSON.stringify(input)}`);
      expect(r.error).toBe(message);
    }
  });

  it('creates an owner and the optional first pet; undo removes both', async () => {
    const before = getOwners().length;
    const r = await registerClient({
      name: 'Test Client',
      phone: '+63 917 555 1999',
      firstPetName: 'Testy',
      firstPetSpecies: 'cat',
    });
    expect(r.ok).toBe(true);
    if (!r.ok) throw new Error(`expected success: ${r.error}`);
    const created = r.owner;
    expect(getOwners()).toHaveLength(before + 1);
    expect(created.petIds).toHaveLength(1);
    expect(getPet(created.petIds[0])?.name).toBe('Testy');
    await undoRegisterClient(created.id);
    expect(getOwners()).toHaveLength(before);
    expect(getPet(created.petIds[0])).toBeUndefined();
  });

  it('creates an owner without a pet when no first pet is given', async () => {
    const r = await registerClient({ name: 'Petless', phone: '+63 917 555 1888' });
    expect(r.ok).toBe(true);
    if (!r.ok) throw new Error(`expected success: ${r.error}`);
    const created = r.owner;
    expect(created.petIds).toHaveLength(0);
    expect(getOwner(created.id).name).toBe('Petless');
  });
});

describe('billing', () => {
  it('seed totals match the verified numbers', () => {
    const invoices = getInvoices();
    expect(outstandingTotal(invoices)).toBe(3240);
    expect(collectedTotal(invoices)).toBe(24850);
    expect(collectedTotal(invoices)).toBe(
      invoices.filter((i) => i.status === 'paid').reduce((s, i) => s + i.amount, 0),
    );
  });

  it('mark-paid updates the outstanding total; undo restores it', async () => {
    const before = outstandingTotal(getInvoices());
    const r = await markInvoicePaid('inv10', 'card');
    expect(r.ok).toBe(true);
    if (!r.ok) throw new Error(`expected success: ${r.error}`);
    const paid = r.invoice;
    expect(paid.status).toBe('paid');
    expect(paid.method).toBe('card');
    expect(outstandingTotal(getInvoices())).toBe(before - 1450);
    const undone = await unmarkInvoicePaid('inv10');
    expect(undone.status).toBe('unpaid');
    expect(outstandingTotal(getInvoices())).toBe(before);
  });

  it('mark-paid returns a validation failure for a paid invoice', async () => {
    const seedPaid = getInvoices().find((i) => i.status === 'paid')!;
    const r = await markInvoicePaid(seedPaid.id);
    expect(r).toEqual(expect.objectContaining({ ok: false }));
    if (r.ok) throw new Error('expected failure for an already-paid invoice');
    expect(r.error).toBe('That invoice is already paid.');
  });

  it('closeDay marks the day closed with a timestamp; reopenDay clears it', async () => {
    expect(getDayClose()).toBeNull();
    const r = await closeDay();
    expect(r.ok).toBe(true);
    if (!r.ok) throw new Error('expected the first closeDay to succeed');
    expect(r.dayClose.at).toBeTruthy();
    expect(getDayClose()?.by).toBe(r.dayClose.by);
    const r2 = await reopenDay();
    expect(r2).toEqual({ ok: true });
    expect(getDayClose()).toBeNull();
  });

  it('double closeDay returns { ok:false, error } instead of throwing', async () => {
    const first = await closeDay();
    expect(first.ok).toBe(true);
    const second = await closeDay();
    expect(second).toEqual({ ok: false, error: 'The day is already closed.' });
    expect(getDayClose()).not.toBeNull();
  });

  it('double reopenDay returns { ok:false, error } instead of throwing', async () => {
    const first = await closeDay();
    expect(first.ok).toBe(true);
    const r1 = await reopenDay();
    expect(r1).toEqual({ ok: true });
    const r2 = await reopenDay();
    expect(r2).toEqual({ ok: false, error: 'The day is not closed.' });
    expect(getDayClose()).toBeNull();
  });

  it('staff & groomer cannot mark paid or close the day', async () => {
    setCurrentUserSeed(demoUserForRole('staffGroomer'));
    await expect(markInvoicePaid('inv10')).rejects.toThrow();
    await expect(closeDay()).rejects.toThrow();
  });
});

describe('billing visibility matrix', () => {
  it('billing is admin + doctor only', () => {
    expect(can('admin', 'billing')).toBe(true);
    expect(can('vet', 'billing')).toBe(true);
    expect(can('staffGroomer', 'billing')).toBe(false);
  });

  it('billing is hidden from staffGroomer nav, shown for admin and doctor', () => {
    for (const role of ['admin', 'vet'] as const) {
      expect(visibleNav(role).some((n) => n.href === '/billing')).toBe(true);
    }
    expect(visibleNav('staffGroomer').some((n) => n.href === '/billing')).toBe(false);
  });

  it('check-in and clients are visible to all roles', () => {
    for (const role of ['admin', 'vet', 'staffGroomer'] as const) {
      const hrefs = visibleNav(role).map((n) => n.href);
      expect(hrefs).toContain('/checkin');
      expect(hrefs).toContain('/clients');
    }
  });
});
