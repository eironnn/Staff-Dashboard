import { ForbiddenException } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { OrdersService } from './orders.service';

const admin: AuthenticatedUser = {
  id: 'admin1', email: 'joanne@carepaws.test', name: 'Joanne',
  role: 'ADMIN', clinicalRole: null, status: 'ACTIVE',
};
const doctor: AuthenticatedUser = {
  id: 'doc1', email: 'rafael.alvarez@carepaws.test',
  name: 'Dr. Rafael Alvarez', role: 'DOCTOR', clinicalRole: 'VET',
  status: 'ACTIVE',
};
const staffGroomer: AuthenticatedUser = {
  id: 'staff1', email: 'miguel.cruz@carepaws.test', name: 'Miguel Cruz',
  role: 'STAFF_GROOMER', clinicalRole: 'VET_ASSISTANT', status: 'ACTIVE',
};

function order(overrides: Record<string, unknown> = {}) {
  return {
    id: 'o1', placedAt: new Date('2026-10-06T14:12:00Z'), status: 'PAID',
    pickupCode: 'PC-4820', method: 'GCash', previousStatus: null,
    cancelPreviousStatus: null, cancelRestocked: false, cancelRefundId: null,
    clientId: null, clientName: null, paidAt: null,
    promoCode: null, discountCentavos: 0, totalCentavos: null,
    createdAt: new Date(), updatedAt: new Date(),
    lines: [
      { id: 'ol1', orderId: 'o1', productId: 'pr3', qty: 2, unitPriceCentavos: 32000 },
      { id: 'ol2', orderId: 'o1', productId: 'pr2', qty: 3, unitPriceCentavos: 28500 },
    ],
    ...overrides,
  };
}

function makeService() {
  const prisma: Record<string, never> = {
    order: {
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockImplementation(({ data }) =>
        Promise.resolve(order({
          id: 'o-new', status: data.status, pickupCode: data.pickupCode,
          method: data.method, clientId: data.clientId,
          clientName: data.clientName, promoCode: data.promoCode,
          discountCentavos: data.discountCentavos,
          totalCentavos: data.totalCentavos,
          lines: data.lines.create.map((l: object, i: number) => ({
            id: `ol-new-${i}`, orderId: 'o-new', ...l,
          })),
        }))),
      delete: jest.fn().mockResolvedValue({}),
      update: jest.fn().mockImplementation(({ where, data }) =>
        Promise.resolve(order({ id: where.id, ...data }))),
    },
    client: {
      findUnique: jest.fn().mockImplementation(({ where }) =>
        Promise.resolve(
          where.id === 'c1' ? { id: 'c1', name: 'Maria Clara' } : null,
        )),
    },
    product: {
      findUnique: jest.fn().mockImplementation(({ where }) =>
        Promise.resolve(
          where.id === 'nope'
            ? null
            : {
                id: where.id,
                name: where.id === 'pr3' ? 'Freeze-dried Chicken Treats' : 'Kitten Food',
                stock: where.id === 'pr3' ? 24 : 2,
                priceCentavos: where.id === 'pr3' ? 32000 : 28500,
                restricted: where.id === 'pr-restricted',
                signoffById: null,
              },
        )),
      update: jest.fn().mockImplementation(({ where, data }) =>
        Promise.resolve({ id: where.id, ...data })),
    },
    refund: {
      create: jest.fn().mockImplementation(({ data }) =>
        Promise.resolve({ id: 'rf-o1-1', at: new Date(), ...data })),
      findUnique: jest.fn(),
      delete: jest.fn().mockResolvedValue({}),
    },
    promoCode: {
      findUnique: jest.fn().mockResolvedValue(null),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    promoRedemption: {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockImplementation(({ data }) =>
        Promise.resolve({ id: 'red1', ...data })),
      delete: jest.fn().mockResolvedValue({}),
    },
    auditEntry: { create: jest.fn().mockResolvedValue({}) },
    $transaction: jest.fn(async (cb: (tx: unknown) => unknown) => cb(prisma)),
  } as never;
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const notifications = () => ({
    emit: jest.fn().mockResolvedValue(null),
    emitSafe: jest.fn().mockResolvedValue(undefined),
    retract: jest.fn().mockResolvedValue(0),
    retractSafe: jest.fn().mockResolvedValue(undefined),
    checkStockCrossing: jest.fn().mockResolvedValue(undefined),
    checkStockCrossingSafe: jest.fn().mockResolvedValue(undefined),
  });
  const notif = notifications();
  return {
    service: new OrdersService(prisma as never, audit as never, notif as never),
    prisma: prisma as Record<string, Record<string, jest.Mock>>,
    audit, notifications: notif,
  };
}

describe('orders flow', () => {
  it('advance walks PAID -> PREPARING -> READY -> PICKED_UP deducting at pickup', async () => {
    const { service, prisma } = makeService();
    prisma.order.findUnique.mockResolvedValue(order());
    const step1 = await service.advance(staffGroomer, 'o1');
    expect(step1.order.status).toBe('PREPARING');
    expect(step1.deducted).toEqual([]);
    expect(step1.order.totalCentavos).toBe(149500);
    expect(step1.order.total).toBe(1495);

    prisma.order.findUnique.mockResolvedValue(order({ status: 'READY_FOR_PICKUP' }));
    const picked = await service.advance(doctor, 'o1');
    expect(picked.order.status).toBe('PICKED_UP');
    expect(picked.order.previousStatus).toBe('READY_FOR_PICKUP');
    // pr2 stock 2, qty 3 -> floored at 0, full qty still reported.
    expect(picked.deducted).toEqual([
      { productId: 'pr3', name: 'Freeze-dried Chicken Treats', qty: 2 },
      { productId: 'pr2', name: 'Kitten Food', qty: 3 },
    ]);
    expect(prisma.product.update).toHaveBeenCalledWith({
      where: { id: 'pr2' }, data: { stock: 0 },
    });
    expect(prisma.$transaction).toHaveBeenCalled();
  });

  it('advance/step-back refuse statuses outside the flow', async () => {
    const { service, prisma } = makeService();
    for (const status of ['PENDING_PAYMENT', 'CANCELLED', 'PICKED_UP']) {
      prisma.order.findUnique.mockResolvedValue(order({ status }));
      await expect(service.advance(admin, 'o1')).rejects.toThrow(
        `Order o1 cannot advance from ${status}`,
      );
    }
    prisma.order.findUnique.mockResolvedValue(order({ status: 'PAID' }));
    await expect(service.stepBack(admin, 'o1')).rejects.toThrow(
      'Order o1 cannot step back from PAID',
    );
    prisma.order.findUnique.mockResolvedValue(order({ status: 'PICKED_UP' }));
    await expect(service.stepBack(admin, 'o1')).rejects.toThrow(
      'Use undoPickupOrder for a picked-up order so stock is restored.',
    );
    prisma.order.findUnique.mockResolvedValue(order({ status: 'PREPARING' }));
    const back = await service.stepBack(admin, 'o1');
    expect(back.order.status).toBe('PAID');
  });

  it('verifyPickupCode: wrong code refused, right code (any case) picks up', async () => {
    const { service, prisma } = makeService();
    prisma.order.findUnique.mockResolvedValue(order({ status: 'PREPARING' }));
    await expect(
      service.verifyPickup(staffGroomer, 'o1', 'PC-0000'),
    ).rejects.toThrow('That code does not match this order.');
    expect(prisma.product.update).not.toHaveBeenCalled();

    const picked = await service.verifyPickup(staffGroomer, 'o1', ' pc-4820 ');
    expect(picked.order.status).toBe('PICKED_UP');
    expect(picked.order.previousStatus).toBe('PREPARING');
    expect(picked.deducted).toHaveLength(2);

    prisma.order.findUnique.mockResolvedValue(order({ status: 'CANCELLED' }));
    await expect(
      service.verifyPickup(admin, 'o1', 'PC-4820'),
    ).rejects.toThrow('Order o1 is already CANCELLED');
  });

  it('unknown products are skipped and reported, never block pickup', async () => {
    const { service, prisma } = makeService();
    prisma.order.findUnique.mockResolvedValue(order({ status: 'READY_FOR_PICKUP' }));
    prisma.product.findUnique.mockImplementation(({ where }) =>
      Promise.resolve(
        where.id === 'pr3' ? { id: 'pr3', name: 'Treats', stock: 24 } : null,
      ),
    );
    const picked = await service.advance(admin, 'o1');
    expect(picked.skipped).toEqual(['pr2']);
    expect(picked.deducted).toEqual([
      { productId: 'pr3', name: 'Treats', qty: 2 },
    ]);
  });

  it('undoPickup restocks full quantities and restores pre-pickup status', async () => {
    const { service, prisma } = makeService();
    prisma.order.findUnique.mockResolvedValue(
      order({ status: 'PICKED_UP', previousStatus: 'PREPARING' }),
    );
    const undone = await service.undoPickup(staffGroomer, 'o1');
    expect(undone.order.status).toBe('PREPARING');
    expect(undone.deducted).toHaveLength(2);
    // pr2 restocks +3 even though its deduction was clamped at 0.
    expect(prisma.product.update).toHaveBeenCalledWith({
      where: { id: 'pr2' }, data: { stock: 5 },
    });

    prisma.order.findUnique.mockResolvedValue(order({ status: 'PAID' }));
    await expect(service.undoPickup(admin, 'o1')).rejects.toThrow(
      'Order o1 is not picked up.',
    );
  });
});

describe('order cancel/refund (admin only)', () => {
  it('Doctor and Staff & Groomer are denied cancel and undo-cancel', async () => {
    const { service, prisma } = makeService();
    prisma.order.findUnique.mockResolvedValue(order());
    await expect(service.cancel(doctor, 'o1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(service.cancel(staffGroomer, 'o1')).rejects.toThrow(
      'Only the admin can cancel or refund an order.',
    );
    await expect(service.undoCancel(doctor, 'o1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(service.undoCancel(staffGroomer, 'o1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(prisma.refund.create).not.toHaveBeenCalled();
  });

  it('cancelling a paid order posts a refund without restocking', async () => {
    const { service, prisma } = makeService();
    prisma.order.findUnique.mockResolvedValue(order());
    const result = await service.cancel(admin, 'o1');
    expect(result.order.status).toBe('CANCELLED');
    expect(result.order.cancelPreviousStatus).toBe('PAID');
    expect(result.order.cancelRestocked).toBe(false);
    expect(result.refund!.amountCentavos).toBe(149500);
    expect(result.refund!.amount).toBe(1495);
    expect(result.refund!.by).toBe('Joanne');
    expect(prisma.product.update).not.toHaveBeenCalled();

    prisma.order.findUnique.mockResolvedValue(order({ status: 'CANCELLED' }));
    await expect(service.cancel(admin, 'o1')).rejects.toThrow(
      'Order o1 cannot be cancelled from CANCELLED',
    );
  });

  it('cancelling a picked-up order restocks; undo-cancel reverses both', async () => {
    const { service, prisma } = makeService();
    prisma.order.findUnique.mockResolvedValue(
      order({ status: 'PICKED_UP', previousStatus: 'READY_FOR_PICKUP' }),
    );
    const cancelled = await service.cancel(admin, 'o1');
    expect(cancelled.order.cancelRestocked).toBe(true);
    expect(prisma.product.update).toHaveBeenCalledTimes(2);

    prisma.product.update.mockClear();
    prisma.order.findUnique.mockResolvedValue(
      order({
        status: 'CANCELLED', cancelPreviousStatus: 'PICKED_UP',
        cancelRestocked: true, cancelRefundId: 'rf-o1-1',
      }),
    );
    prisma.refund.findUnique.mockResolvedValue({ id: 'rf-o1-1' });
    const undone = await service.undoCancel(admin, 'o1');
    expect(undone.ok).toBe(true);
    if (undone.ok) {
      expect(undone.status).toBe('PICKED_UP');
      expect(undone.refundId).toBe('rf-o1-1');
    }
    // Restock reversed (deducted again) and refund deleted.
    expect(prisma.product.update).toHaveBeenCalledTimes(2);
    expect(prisma.refund.delete).toHaveBeenCalledWith({
      where: { id: 'rf-o1-1' },
    });
  });

  it('undo-cancel on a non-cancelled or unknown order returns ok:false', async () => {
    const { service, prisma } = makeService();
    prisma.order.findUnique.mockResolvedValue(order());
    expect(await service.undoCancel(admin, 'o1')).toEqual({
      ok: false,
      error: 'This refund cannot be undone — the order is not cancelled.',
    });
    prisma.order.findUnique.mockResolvedValue(null);
    expect(await service.undoCancel(admin, 'nope')).toEqual({
      ok: false,
      error: 'That order could not be found.',
    });
  });

  it('create derives prices server-side, merges lines, checks stock, no deduction', async () => {
    const { service, prisma, audit, notifications } = makeService();
    const r = await service.create(staffGroomer, {
      clientId: 'c1',
      lines: [
        { productId: 'pr3', qty: 1 },
        { productId: 'pr3', qty: 2 },
        { productId: 'pr2', qty: 2 },
      ],
    });
    expect(r.order.status).toBe('PENDING_PAYMENT');
    expect(r.order.clientName).toBe('Maria Clara');
    expect(r.order.pickupCode).toMatch(/^PC-\d{4}$/);
    // 3 x 32000 + 2 x 28500, from product rows — never client-sent.
    expect(r.order.totalCentavos).toBe(153000);
    expect(prisma.product.update).not.toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'Created order' }), expect.anything(),
    );
    expect(notifications.emit).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'order-awaiting-payment' }),
      expect.anything(),
    );
  });

  it('create rejects over-stock, restricted-without-signoff, unknown ids, bad qty', async () => {
    const { service, prisma } = makeService();
    await expect(service.create(admin, {
      lines: [{ productId: 'pr2', qty: 3 }],
    })).rejects.toThrow('Only 2 × Kitten Food in stock.');
    await expect(service.create(admin, {
      lines: [{ productId: 'pr-restricted', qty: 1 }],
    })).rejects.toThrow(/restricted and needs a vet sign-off/);
    await expect(service.create(admin, {
      lines: [{ productId: 'nope', qty: 1 }],
    })).rejects.toThrow('Unknown product nope.');
    await expect(service.create(admin, {
      clientId: 'nope', lines: [{ productId: 'pr3', qty: 1 }],
    })).rejects.toThrow('Unknown client nope.');
    await expect(service.create(admin, {
      lines: [{ productId: 'pr3', qty: 0 }],
    })).rejects.toThrow(/whole numbers between 1 and 1000/);
    await expect(service.create(admin, { lines: [] }))
      .rejects.toThrow('Add at least one product');
    expect(prisma.order.create).not.toHaveBeenCalled();
  });

  it('recordPayment moves PENDING_PAYMENT -> PAID, allowlist + undo', async () => {
    const { service, prisma } = makeService();
    prisma.order.findUnique.mockResolvedValue(
      order({ status: 'PENDING_PAYMENT' }),
    );
    const r = await service.recordPayment(staffGroomer, 'o1', 'gcash');
    expect(r.order.status).toBe('PAID');
    expect(r.order.method).toBe('GCash');
    expect(r.order.paidAt).toBeInstanceOf(Date);
    expect(prisma.product.update).not.toHaveBeenCalled();
    await expect(service.recordPayment(admin, 'o1', 'bitcoin'))
      .rejects.toThrow('Pick a payment method.');
    prisma.order.findUnique.mockResolvedValue(order({ status: 'PAID' }));
    await expect(service.recordPayment(admin, 'o1', 'cash'))
      .rejects.toThrow('cannot take payment from PAID');
    // Undo requires a recorded payment stamp.
    await expect(service.unrecordPayment(admin, 'o1'))
      .rejects.toThrow('no recorded payment to undo');
    prisma.order.findUnique.mockResolvedValue(
      order({ status: 'PAID', paidAt: new Date() }),
    );
    const back = await service.unrecordPayment(admin, 'o1');
    expect(back.order.status).toBe('PENDING_PAYMENT');
    expect(back.order.paidAt).toBeNull();
  });

  it('pickup refuses unpaid orders; delete only unpaid (undo of create)', async () => {
    const { service, prisma } = makeService();
    prisma.order.findUnique.mockResolvedValue(
      order({ status: 'PENDING_PAYMENT' }),
    );
    await expect(service.verifyPickup(admin, 'o1', 'PC-4820'))
      .rejects.toThrow('Record payment before pickup.');
    await expect(service.deleteOrder(admin, 'o1'))
      .resolves.toEqual({ ok: true, id: 'o1' });
    prisma.order.findUnique.mockResolvedValue(order({ status: 'PAID' }));
    await expect(service.deleteOrder(admin, 'o1'))
      .rejects.toThrow(/cannot be deleted from PAID/);
  });

  it('cancelling an unpaid order posts no refund', async () => {
    const { service, prisma } = makeService();
    prisma.order.findUnique.mockResolvedValue(
      order({ status: 'PENDING_PAYMENT' }),
    );
    const r = await service.cancel(admin, 'o1');
    expect(r.refund).toBeNull();
    expect(r.order.status).toBe('CANCELLED');
    expect(prisma.refund.create).not.toHaveBeenCalled();
  });
});

describe('Slice C: promo redemption on order create', () => {
  const promoRow = {
    id: 'promo9', code: 'SAVE10', label: '10% off', detail: '',
    active: true, sortOrder: 9, discountType: 'PERCENT',
    discountValue: 10, serviceId: null, oncePerPet: false,
    usageLimit: null, remainingUses: null, expiresAt: null,
  };

  it('stores discount + applied total; totals/refund use the payable amount', async () => {
    const { service, prisma, audit } = makeService();
    prisma.promoCode.findUnique.mockResolvedValue(promoRow);
    const { order: created } = await service.create(staffGroomer, {
      clientId: 'c1',
      lines: [{ productId: 'pr3', qty: 1 }],
      promoCode: 'save10',
    });
    // ₱320.00 - 10% = ₱288.00 payable, exact centavos.
    expect(created).toMatchObject({
      promoCode: 'SAVE10', discountCentavos: 3200,
      subtotalCentavos: 32000, totalCentavos: 28800, total: 288,
    });
    expect(prisma.promoRedemption.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        code: 'SAVE10', orderId: 'o-new', clientId: 'c1',
        discountCentavos: 3200, totalAfterCentavos: 28800,
      }),
    });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        detail: expect.stringContaining('Promo SAVE10 redeemed'),
      }),
      expect.anything(),
    );

    // Cancel refunds the payable amount, not the subtotal.
    prisma.order.findUnique.mockResolvedValue(
      order({
        status: 'PAID', promoCode: 'SAVE10', discountCentavos: 3200,
        totalCentavos: 28800,
        lines: [
          { id: 'ol1', orderId: 'o1', productId: 'pr3', qty: 1, unitPriceCentavos: 32000 },
        ],
      }),
    );
    const cancelled = await service.cancel(admin, 'o1');
    expect(cancelled.refund).toMatchObject({ amountCentavos: 28800 });
  });

  it('an invalid or used-up code rejects the whole order', async () => {
    const { service, prisma } = makeService();
    prisma.promoCode.findUnique.mockResolvedValue(null);
    await expect(
      service.create(staffGroomer, {
        lines: [{ productId: 'pr3', qty: 1 }], promoCode: 'NOPE',
      }),
    ).rejects.toThrow(/isn't valid/);
    expect(prisma.order.create).not.toHaveBeenCalled();

    prisma.promoCode.findUnique.mockResolvedValue({
      ...promoRow, usageLimit: 1, remainingUses: 0,
    });
    prisma.promoCode.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.create(staffGroomer, {
        lines: [{ productId: 'pr3', qty: 1 }], promoCode: 'SAVE10',
      }),
    ).rejects.toThrow(/used up/);
    expect(prisma.order.create).not.toHaveBeenCalled();
  });

  it('delete-undo of a promo order releases the redemption', async () => {
    const { service, prisma } = makeService();
    prisma.order.findUnique.mockResolvedValue(
      order({ status: 'PENDING_PAYMENT', promoCode: 'SAVE10' }),
    );
    prisma.promoRedemption.findFirst.mockResolvedValue({
      id: 'red1', promoCodeId: 'promo9', orderId: 'o1',
    });
    await service.deleteOrder(staffGroomer, 'o1');
    expect(prisma.promoRedemption.delete).toHaveBeenCalledWith({
      where: { id: 'red1' },
    });
    expect(prisma.promoCode.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { remainingUses: { increment: 1 } },
      }),
    );
  });
});
