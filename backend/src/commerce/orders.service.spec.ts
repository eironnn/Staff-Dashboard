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
      update: jest.fn().mockImplementation(({ where, data }) =>
        Promise.resolve(order({ id: where.id, ...data }))),
    },
    product: {
      findUnique: jest.fn().mockImplementation(({ where }) =>
        Promise.resolve({
          id: where.id,
          name: where.id === 'pr3' ? 'Freeze-dried Chicken Treats' : 'Kitten Food',
          stock: where.id === 'pr3' ? 24 : 2,
        })),
      update: jest.fn().mockImplementation(({ where, data }) =>
        Promise.resolve({ id: where.id, ...data })),
    },
    refund: {
      create: jest.fn().mockImplementation(({ data }) =>
        Promise.resolve({ id: 'rf-o1-1', at: new Date(), ...data })),
      findUnique: jest.fn(),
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
  return {
    service: new OrdersService(prisma as never, audit as never, notifications() as never),
    prisma: prisma as Record<string, Record<string, jest.Mock>>,
    audit,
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
    expect(result.refund.amountCentavos).toBe(149500);
    expect(result.refund.amount).toBe(1495);
    expect(result.refund.by).toBe('Joanne');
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
});
