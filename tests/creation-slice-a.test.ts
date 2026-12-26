// tests/creation-slice-a.test.ts — missing-creation-features Slice A:
// triage case creation, order creation + payment, leave request
// creation, medical-record writes (seed-store actions; the API mirrors
// these contracts and is covered by the backend Jest specs).
import { beforeEach, describe, expect, it } from 'vitest';
import {
  demoUserForRole,
  getLeaveRequests,
  getOrders,
  getOwners,
  getPet,
  getPets,
  getProduct,
  getTriageQueue,
  orderTotal,
  setCurrentUserSeed,
} from '@/lib/data';
import {
  addMedicalRecord,
  cancelOrder,
  createLeaveRequest,
  createOrder,
  createTriageCase,
  deleteLeaveRequest,
  deleteMedicalRecord,
  deleteOrder,
  deleteTriageCase,
  recordOrderPayment,
  undoCancelOrder,
  unrecordOrderPayment,
  verifyPickupCode,
} from '@/lib/actions';

describe('createTriageCase', () => {
  beforeEach(() => setCurrentUserSeed(demoUserForRole('vet')));

  it('adds an unreviewed case with the default suggestion', async () => {
    const pet = getPets()[0];
    const r = await createTriageCase({
      petId: pet.id,
      summary: '  Limping since yesterday  ',
      urgency: 'high',
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.triageCase.summary).toBe('Limping since yesterday');
    expect(r.triageCase.route).toBe('book');
    expect(r.triageCase.recommendation).toContain('Book a visit');
    expect(r.triageCase.reviewStatus).toBe('new');
    expect(getTriageQueue().some((t) => t.id === r.triageCase.id)).toBe(true);
    // Undo of create deletes the unreviewed case.
    const del = await deleteTriageCase(r.triageCase.id);
    expect(del.ok).toBe(true);
    expect(getTriageQueue().some((t) => t.id === r.triageCase.id)).toBe(false);
  });

  it('keeps staff-entered suggestion fields', async () => {
    const pet = getPets()[0];
    const r = await createTriageCase({
      petId: pet.id,
      summary: 'Itchy ears',
      urgency: 'low',
      recommendation: 'AI said: monitor at home',
      route: 'chat',
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.triageCase.recommendation).toBe('AI said: monitor at home');
    expect(r.triageCase.route).toBe('chat');
    await deleteTriageCase(r.triageCase.id);
  });

  it('rejects unknown pets and empty symptoms', async () => {
    await expect(
      createTriageCase({ petId: 'nope', summary: 'x', urgency: 'low' }),
    ).resolves.toMatchObject({ ok: false });
    await expect(
      createTriageCase({
        petId: getPets()[0].id,
        summary: '   ',
        urgency: 'low',
      }),
    ).resolves.toMatchObject({ ok: false });
  });

  it('denies Staff & Groomer', async () => {
    setCurrentUserSeed(demoUserForRole('staffGroomer'));
    await expect(
      createTriageCase({
        petId: getPets()[0].id,
        summary: 'x',
        urgency: 'low',
      }),
    ).rejects.toThrow(/Not permitted/);
  });
});

describe('createOrder + recordOrderPayment', () => {
  beforeEach(() => setCurrentUserSeed(demoUserForRole('staffGroomer')));

  it('creates a pending-payment order with catalog prices, no stock move', async () => {
    const stockBefore = getProduct('pr3').stock;
    const client = getOwners()[0];
    const r = await createOrder({
      clientId: client.id,
      lines: [
        { productId: 'pr3', qty: 1 },
        { productId: 'pr3', qty: 1 },
      ],
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.order.status).toBe('pendingPayment');
    expect(r.order.clientName).toBe(client.name);
    expect(r.order.pickupCode).toMatch(/^PC-\d{4}$/);
    expect(orderTotal(r.order)).toBe(2 * getProduct('pr3').price);
    expect(getProduct('pr3').stock).toBe(stockBefore);
    expect(getOrders().some((o) => o.id === r.order.id)).toBe(true);

    // Pickup is refused until payment is recorded.
    await expect(
      verifyPickupCode(r.order.id, r.order.pickupCode),
    ).rejects.toThrow('Record payment before pickup.');

    const paid = await recordOrderPayment(r.order.id, 'gcash');
    expect(paid.ok).toBe(true);
    if (!paid.ok) return;
    expect(paid.order.status).toBe('paid');
    expect(paid.order.method).toBe('GCash');
    expect(paid.order.paidAt).toBeTruthy();
    expect(getProduct('pr3').stock).toBe(stockBefore);

    // Second payment refused; undo returns to pending, then delete.
    await expect(recordOrderPayment(r.order.id, 'cash')).resolves.toMatchObject({
      ok: false,
    });
    const back = await unrecordOrderPayment(r.order.id);
    expect(back.ok && back.order.status).toBe('pendingPayment');
    const del = await deleteOrder(r.order.id);
    expect(del.ok).toBe(true);
    expect(getOrders().some((o) => o.id === r.order.id)).toBe(false);
  });

  it('rejects over-stock, restricted, unknown and bad-qty lines', async () => {
    await expect(
      createOrder({ lines: [{ productId: 'pr4', qty: 1 }] }),
    ).resolves.toMatchObject({ ok: false }); // pr4 stock 0
    await expect(
      createOrder({ lines: [{ productId: 'pr6', qty: 1 }] }),
    ).resolves.toMatchObject({ ok: false }); // restricted, no sign-off
    await expect(
      createOrder({ lines: [{ productId: 'nope', qty: 1 }] }),
    ).resolves.toMatchObject({ ok: false });
    await expect(
      createOrder({ clientId: 'nope', lines: [{ productId: 'pr3', qty: 1 }] }),
    ).resolves.toMatchObject({ ok: false });
    await expect(
      createOrder({ lines: [{ productId: 'pr3', qty: 0 }] }),
    ).resolves.toMatchObject({ ok: false });
    await expect(createOrder({ lines: [] })).resolves.toMatchObject({
      ok: false,
    });
  });

  it('cancelling an unpaid order posts no refund (admin)', async () => {
    const r = await createOrder({ lines: [{ productId: 'pr3', qty: 1 }] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    setCurrentUserSeed(demoUserForRole('admin'));
    const cancelled = await cancelOrder(r.order.id);
    expect(cancelled.refund).toBeNull();
    expect(cancelled.order.status).toBe('cancelled');
    const back = await undoCancelOrder(r.order.id);
    expect(back.ok && back.order.status).toBe('pendingPayment');
    await deleteOrder(r.order.id);
  });
});

describe('createLeaveRequest', () => {
  beforeEach(() => setCurrentUserSeed(demoUserForRole('staffGroomer')));

  it('files own pending request and withdraws it', async () => {
    const r = await createLeaveRequest({
      kind: 'leave',
      startDate: '2027-02-01',
      endDate: '2027-02-03',
      reason: 'Family trip',
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.request.memberId).toBe('s2');
    expect(r.request.status).toBe('pending');
    expect(getLeaveRequests().some((x) => x.id === r.request.id)).toBe(true);
    const del = await deleteLeaveRequest(r.request.id);
    expect(del.ok).toBe(true);
    expect(getLeaveRequests().some((x) => x.id === r.request.id)).toBe(false);
  });

  it('rejects end<start, empty reason and own overlaps', async () => {
    await expect(
      createLeaveRequest({
        kind: 'leave', startDate: '2027-03-05', endDate: '2027-03-01',
        reason: 'x',
      }),
    ).resolves.toMatchObject({ ok: false });
    await expect(
      createLeaveRequest({
        kind: 'leave', startDate: '2027-03-01', endDate: '2027-03-01',
        reason: ' ',
      }),
    ).resolves.toMatchObject({ ok: false });
    const first = await createLeaveRequest({
      kind: 'shiftSwap', startDate: '2027-03-10', endDate: '2027-03-10',
      reason: 'Swap with Ana',
    });
    expect(first.ok).toBe(true);
    await expect(
      createLeaveRequest({
        kind: 'leave', startDate: '2027-03-09', endDate: '2027-03-11',
        reason: 'Overlap',
      }),
    ).resolves.toMatchObject({ ok: false });
    if (first.ok) await deleteLeaveRequest(first.request.id);
  });

  it('cannot withdraw someone else\u2019s request', async () => {
    const mine = await createLeaveRequest({
      kind: 'leave', startDate: '2027-04-01', endDate: '2027-04-01',
      reason: 'Day off',
    });
    expect(mine.ok).toBe(true);
    if (!mine.ok) return;
    setCurrentUserSeed(demoUserForRole('vet'));
    await expect(deleteLeaveRequest(mine.request.id)).resolves.toMatchObject({
      ok: false,
    });
    setCurrentUserSeed(demoUserForRole('staffGroomer'));
    await deleteLeaveRequest(mine.request.id);
  });
});

describe('addMedicalRecord', () => {
  beforeEach(() => setCurrentUserSeed(demoUserForRole('vet')));

  it('adds and deletes each record kind on the pet', async () => {
    const pet = getPets()[0];
    const vac = await addMedicalRecord(pet.id, 'vaccination', {
      name: 'Rabies booster', dateGiven: '2027-01-01', dueDate: '2028-01-01',
    });
    expect(vac.ok).toBe(true);
    if (!vac.ok) return;
    expect(getPet(pet.id)!.vaccinations.some((v) => v.id === vac.record.id)).toBe(true);

    const lab = await addMedicalRecord(pet.id, 'labResult', {
      name: 'CBC', date: '2027-01-02', result: 'Within range', flag: 'normal',
    });
    expect(lab.ok).toBe(true);

    const rx = await addMedicalRecord(pet.id, 'prescription', {
      medication: 'Amoxicillin', dosage: '250mg',
      instructions: 'Twice daily', date: '2027-01-02',
    });
    expect(rx.ok).toBe(true);

    const allergy = await addMedicalRecord(pet.id, 'allergyFlag', {
      allergen: 'Peanuts', severity: 'moderate', note: 'Itching',
    });
    expect(allergy.ok).toBe(true);
    // Duplicate allergen refused case-insensitively.
    await expect(
      addMedicalRecord(pet.id, 'allergyFlag', {
        allergen: 'peanuts', severity: 'mild',
      }),
    ).resolves.toMatchObject({ ok: false });

    const timeline = await addMedicalRecord(pet.id, 'timelineEntry', {
      date: '2027-01-03', title: 'Checkup', detail: 'All good',
    });
    expect(timeline.ok).toBe(true);
    if (timeline.ok) {
      expect(timeline.record.staffName).toBe('Dr. Rafael Alvarez');
    }

    for (const [kind, r] of [
      ['vaccination', vac],
      ['labResult', lab],
      ['prescription', rx],
      ['allergyFlag', allergy],
      ['timelineEntry', timeline],
    ] as const) {
      if (!r.ok) continue;
      const del = await deleteMedicalRecord(pet.id, kind, r.record.id!);
      expect(del.ok).toBe(true);
    }
  });

  it('weight entry: one per day, latest moves pet weight', async () => {
    const pet = getPets()[1];
    const before = getPet(pet.id)!.weightKg;
    const r = await addMedicalRecord(pet.id, 'weightEntry', {
      date: '2027-06-01', kg: 9.876,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.record.kg).toBe(9.88);
    expect(getPet(pet.id)!.weightKg).toBe(9.88);
    await expect(
      addMedicalRecord(pet.id, 'weightEntry', { date: '2027-06-01', kg: 9 }),
    ).resolves.toMatchObject({ ok: false });
    await expect(
      addMedicalRecord(pet.id, 'weightEntry', { date: '2027-06-02', kg: -1 }),
    ).resolves.toMatchObject({ ok: false });
    await deleteMedicalRecord(pet.id, 'weightEntry', r.record.id!);
    expect(before).not.toBe(9.88);
  });

  it('validation and Staff & Groomer denial', async () => {
    const pet = getPets()[0];
    await expect(
      addMedicalRecord(pet.id, 'vaccination', {
        name: 'Rabies', dateGiven: '2027-01-02', dueDate: '2027-01-01',
      }),
    ).resolves.toMatchObject({ ok: false });
    setCurrentUserSeed(demoUserForRole('staffGroomer'));
    await expect(
      addMedicalRecord(pet.id, 'labResult', {
        name: 'CBC', date: '2027-01-02', result: 'x', flag: 'normal',
      }),
    ).rejects.toThrow(/vet or admin/);
  });
});
