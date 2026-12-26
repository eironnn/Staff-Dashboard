// tests/creation-slice-c.test.ts — missing-creation-features Slice C:
// services/suppliers catalog CRUD (admin-only), promo redemption at
// booking/order creation, announcement channel + awaiting-pickup
// audience, appearance sync, client edit (seed-store actions; the API
// mirrors these contracts and is covered by the backend Jest specs).
import { beforeEach, describe, expect, it } from 'vitest';
import {
  __store,
  demoUserForRole,
  getAppointments,
  getOrders,
  getOwners,
  getServices,
  getSuppliers,
  getUserProfile,
  orderTotal,
  setCurrentUserSeed,
} from '@/lib/data';
import {
  createAppointment,
  createOrder,
  createService,
  createSupplier,
  deleteAppointment,
  deleteOrder,
  deleteService,
  deleteSupplier,
  saveAnnouncementDraft,
  sendAnnouncement,
  updateAppearance,
  updateClient,
  updateService,
  updateSupplier,
} from '@/lib/actions';

describe('services catalog CRUD', () => {
  beforeEach(() => setCurrentUserSeed(demoUserForRole('admin')));

  it('admin creates a service with a non-seed id; booking uses its price', async () => {
    const r = await createService({
      name: 'Dental Cleaning',
      durationMinutes: 45,
      price: 1800,
      role: 'vet',
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.service.id).not.toMatch(/^sv[1-7]$/);
    expect(r.service.active).toBe(true);
    expect(getServices().some((s) => s.id === r.service.id)).toBe(true);

    const booking = await createAppointment({
      petId: 'p1',
      serviceId: r.service.id,
      staffId: 's1',
      start: '2028-02-01T09:00',
    });
    expect(booking.ok).toBe(true);
    if (booking.ok) {
      expect(booking.appointment.price).toBe(1800);
      expect(booking.appointment.durationMinutes).toBe(45);
    }

    // Price edit applies to new bookings; the existing one keeps 1800.
    const edit = await updateService(r.service.id, { price: 2000 });
    expect(edit.ok).toBe(true);
    const booking2 = await createAppointment({
      petId: 'p2',
      serviceId: r.service.id,
      staffId: 's1',
      start: '2028-02-01T11:00',
    });
    expect(booking2.ok).toBe(true);
    if (booking2.ok) expect(booking2.appointment.price).toBe(2000);
    if (booking.ok) {
      const kept = getAppointments().find((a) => a.id === booking.appointment.id);
      expect(kept?.price).toBe(1800);
    }
  });

  it('rejects duplicates and out-of-bounds values', async () => {
    await expect(
      createService({ name: 'vet consultation', durationMinutes: 30, price: 100, role: 'vet' }),
    ).resolves.toMatchObject({ ok: false });
    await expect(
      createService({ name: 'Xray', durationMinutes: 2, price: 100, role: 'vet' }),
    ).resolves.toMatchObject({ ok: false });
    await expect(
      createService({ name: 'Xray', durationMinutes: 30, price: 99.5, role: 'vet' }),
    ).resolves.toMatchObject({ ok: false });
    await expect(
      createService({ name: 'Xray', durationMinutes: 30, price: 100001, role: 'vet' }),
    ).resolves.toMatchObject({ ok: false });
  });

  it('deactivated service cannot be booked; reactivation restores it', async () => {
    const r = await createService({
      name: 'Puppy Socialisation',
      durationMinutes: 60,
      price: 500,
      role: 'groomer',
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const off = await deleteService(r.service.id);
    expect(off.ok).toBe(true);
    if (off.ok) expect(off.service.active).toBe(false);

    const booking = await createAppointment({
      petId: 'p3',
      serviceId: r.service.id,
      staffId: 's3',
      start: '2028-02-02T09:00',
    });
    expect(booking.ok).toBe(false);

    const on = await updateService(r.service.id, { active: true });
    expect(on.ok).toBe(true);
    const booking2 = await createAppointment({
      petId: 'p3',
      serviceId: r.service.id,
      staffId: 's3',
      start: '2028-02-02T09:00',
    });
    expect(booking2.ok).toBe(true);
  });

  it('non-admin roles are denied catalog writes', async () => {
    setCurrentUserSeed(demoUserForRole('vet'));
    await expect(
      createService({ name: 'Nope', durationMinutes: 30, price: 100, role: 'vet' }),
    ).rejects.toThrow();
    setCurrentUserSeed(demoUserForRole('staffGroomer'));
    await expect(deleteService('sv1')).rejects.toThrow();
    await expect(updateService('sv1', { price: 1 })).rejects.toThrow();
  });
});

describe('suppliers CRUD', () => {
  beforeEach(() => setCurrentUserSeed(demoUserForRole('admin')));

  it('admin creates/edits/deactivates a supplier with product links', async () => {
    const r = await createSupplier({
      name: 'PetSupply Co',
      contact: 'Ana Lim',
      phone: '+63 917 555 0199',
      email: 'ana@petsupply.test',
      productIds: ['pr1', 'pr1', 'pr2'],
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.supplier.productIds).toEqual(['pr1', 'pr2']);
    expect(getSuppliers().some((s) => s.id === r.supplier.id)).toBe(true);

    const edit = await updateSupplier(r.supplier.id, { productIds: ['pr3'] });
    expect(edit.ok).toBe(true);
    if (edit.ok) expect(edit.supplier.productIds).toEqual(['pr3']);

    const off = await deleteSupplier(r.supplier.id);
    expect(off.ok).toBe(true);
    if (off.ok) expect(off.supplier.active).toBe(false);
  });

  it('validates fields and product links; non-admin denied', async () => {
    await expect(
      createSupplier({
        name: 'Bad Co', contact: 'X', phone: '123', email: 'nope',
      }),
    ).resolves.toMatchObject({ ok: false });
    await expect(
      createSupplier({
        name: 'Bad Co', contact: 'X', phone: '+63 917 555 0100',
        email: 'x@bad.test', productIds: ['nope'],
      }),
    ).resolves.toMatchObject({ ok: false });
    setCurrentUserSeed(demoUserForRole('vet'));
    await expect(
      createSupplier({
        name: 'Nope Co', contact: 'X', phone: '+63 917 555 0100',
        email: 'x@nope.test',
      }),
    ).rejects.toThrow();
  });
});

describe('promo redemption', () => {
  beforeEach(() => setCurrentUserSeed(demoUserForRole('vet')));

  it('GROOM15 discounts a grooming booking, floored to whole pesos', async () => {
    const r = await createAppointment({
      petId: 'p4',
      serviceId: 'sv4', // Full Grooming ₱1,450
      staffId: 's3',
      start: '2028-02-03T09:00',
      promoCode: 'groom15',
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.appointment.promoCode).toBe('GROOM15');
    expect(r.appointment.discount).toBe(217); // floor(1450 * 15%)
    expect(r.appointment.price).toBe(1233);
  });

  it('service-scoped code is rejected for other services, nothing created', async () => {
    const before = getAppointments().length;
    const r = await createAppointment({
      petId: 'p4',
      serviceId: 'sv1',
      staffId: 's1',
      start: '2028-02-03T13:00',
      promoCode: 'GROOM15',
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('Full Grooming');
    expect(getAppointments().length).toBe(before);
  });

  it('PAWELCOME10 is once per pet; delete-undo releases it', async () => {
    const first = await createAppointment({
      petId: 'p5',
      serviceId: 'sv1',
      staffId: 's1',
      start: '2028-02-04T09:00',
      promoCode: 'PAWELCOME10',
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.appointment.discount).toBe(85);
    expect(first.appointment.price).toBe(765);

    const second = await createAppointment({
      petId: 'p5',
      serviceId: 'sv1',
      staffId: 's1',
      start: '2028-02-04T11:00',
      promoCode: 'PAWELCOME10',
    });
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.error).toContain('already used');

    const del = await deleteAppointment(first.appointment.id);
    expect(del.ok).toBe(true);
    const retry = await createAppointment({
      petId: 'p5',
      serviceId: 'sv1',
      staffId: 's1',
      start: '2028-02-04T11:00',
      promoCode: 'PAWELCOME10',
    });
    expect(retry.ok).toBe(true);
  });

  it('invalid code rejects the booking outright', async () => {
    const before = getAppointments().length;
    const r = await createAppointment({
      petId: 'p6',
      serviceId: 'sv1',
      staffId: 's1',
      start: '2028-02-05T09:00',
      promoCode: 'NOPE20',
    });
    expect(r.ok).toBe(false);
    expect(getAppointments().length).toBe(before);
  });

  it('order promo: exact discount, stored payable total, limit enforced', async () => {
    __store.promoCodes.push({
      code: 'SAVE100',
      label: '₱100 off',
      detail: 'Test code',
      discountType: 'fixed',
      discountValue: 100,
      active: true,
      remainingUses: 1,
    });
    const r = await createOrder({
      lines: [{ productId: 'pr2', qty: 2 }], // 2 × ₱285
      promoCode: 'SAVE100',
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.order.discount).toBe(100);
    expect(r.order.total).toBe(470);
    expect(orderTotal(r.order)).toBe(470);

    // The single use is spent.
    const again = await createOrder({
      lines: [{ productId: 'pr2', qty: 1 }],
      promoCode: 'SAVE100',
    });
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.error).toContain('used up');

    // Undo-delete releases the use.
    const del = await deleteOrder(r.order.id);
    expect(del.ok).toBe(true);
    const retry = await createOrder({
      lines: [{ productId: 'pr2', qty: 1 }],
      promoCode: 'SAVE100',
    });
    expect(retry.ok).toBe(true);
    if (retry.ok) await deleteOrder(retry.order.id);
  });

  it('once-per-pet and service-scoped codes cannot redeem on orders', async () => {
    const before = getOrders().length;
    const once = await createOrder({
      lines: [{ productId: 'pr2', qty: 1 }],
      promoCode: 'PAWELCOME10',
    });
    expect(once.ok).toBe(false);
    const scoped = await createOrder({
      lines: [{ productId: 'pr2', qty: 1 }],
      promoCode: 'GROOM15',
    });
    expect(scoped.ok).toBe(false);
    expect(getOrders().length).toBe(before);
  });

  it('expired code is rejected', async () => {
    __store.promoCodes.push({
      code: 'OLDCODE',
      label: 'Expired',
      detail: 'Test code',
      discountType: 'percent',
      discountValue: 50,
      active: true,
      expiresAt: '2020-01-01T00:00:00',
    });
    const r = await createOrder({
      lines: [{ productId: 'pr2', qty: 1 }],
      promoCode: 'OLDCODE',
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('expired');
  });
});

describe('announcement channel + awaiting-pickup audience', () => {
  beforeEach(() => setCurrentUserSeed(demoUserForRole('admin')));

  it('draft records channel/audience; send resolves the pickup count', async () => {
    // Two ready orders for one client + one for another.
    __store.orders.push(
      {
        id: 'o-test-pickup-1', placedAt: '2028-02-01T09:00:00',
        lines: [], status: 'readyForPickup', pickupCode: 'TST1',
        method: 'Cash', clientId: 'o1', clientName: 'Test One',
      },
      {
        id: 'o-test-pickup-2', placedAt: '2028-02-01T09:05:00',
        lines: [], status: 'readyForPickup', pickupCode: 'TST2',
        method: 'Cash', clientId: 'o1', clientName: 'Test One',
      },
      {
        id: 'o-test-pickup-3', placedAt: '2028-02-01T09:10:00',
        lines: [], status: 'readyForPickup', pickupCode: 'TST3',
        method: 'Cash', clientId: 'o2', clientName: 'Test Two',
      },
    );
    const expected = new Set(
      __store.orders
        .filter((o) => o.status === 'readyForPickup' && o.clientId)
        .map((o) => o.clientId),
    ).size;

    const draft = await saveAnnouncementDraft({
      title: 'Pickup ready',
      body: 'Your order is ready at the counter.',
      audience: 'awaiting-pickup',
      channel: 'sms',
    });
    expect(draft.audience).toBe('awaiting-pickup');
    expect(draft.channel).toBe('sms');

    const sent = await sendAnnouncement(draft.id);
    expect(sent.status).toBe('sent');
    expect(sent.audienceCount).toBe(expected);
    expect(sent.channel).toBe('sms');
  });

  it('channel defaults to in-app', async () => {
    const draft = await saveAnnouncementDraft({
      title: 'Hours',
      body: 'Open late Friday.',
      audience: 'all',
    });
    expect(draft.channel).toBe('in-app');
  });
});

describe('appearance sync', () => {
  it('persists on the acting user profile only', async () => {
    setCurrentUserSeed(demoUserForRole('vet'));
    const r = await updateAppearance('dark');
    expect(r).toEqual({ ok: true, appearance: 'dark' });
    expect(getUserProfile('vet').appearance).toBe('dark');
    expect(getUserProfile('admin').appearance).toBe('system');
    await updateAppearance('system');
    expect(getUserProfile('vet').appearance).toBe('system');
  });
});

describe('client edit', () => {
  beforeEach(() => setCurrentUserSeed(demoUserForRole('staffGroomer')));

  it('updates contact fields and returns the owner', async () => {
    const owner = getOwners().find((o) => o.id === 'o1')!;
    const prev = {
      name: owner.name, phone: owner.phone,
      email: owner.email ?? '', address: owner.address ?? '',
    };
    const r = await updateClient('o1', {
      name: 'Maria Clara Santos',
      email: 'maria.clara@mail.test',
      address: '12 Rose St',
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.owner.name).toBe('Maria Clara Santos');
    expect(r.owner.email).toBe('maria.clara@mail.test');
    // Undo snapshot restores.
    const back = await updateClient('o1', prev);
    expect(back.ok).toBe(true);
    if (back.ok) expect(back.owner.name).toBe(prev.name);
  });

  it('phone uniqueness is by digits, excluding self', async () => {
    const [a, b] = getOwners();
    const dup = await updateClient(a.id, { phone: b.phone.replace(/[\s-]/g, '') });
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.error).toContain('already registered');
    // Reformatting own number is fine.
    const own = await updateClient(a.id, { phone: a.phone.replace(/\s/g, '-') });
    expect(own.ok).toBe(true);
    if (own.ok) await updateClient(a.id, { phone: a.phone });
  });

  it('validates name/email and unknown clients', async () => {
    await expect(updateClient('o1', { name: 'X' })).resolves.toMatchObject({ ok: false });
    await expect(updateClient('o1', { email: 'nope' })).resolves.toMatchObject({ ok: false });
    await expect(updateClient('nope', { name: 'Valid Name' })).resolves.toMatchObject({ ok: false });
  });
});
