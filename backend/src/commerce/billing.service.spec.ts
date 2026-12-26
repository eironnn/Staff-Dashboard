import { ForbiddenException } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { BillingService } from './billing.service';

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

function invoice(overrides: Record<string, unknown> = {}) {
  return {
    id: 'inv11', ownerId: 'o6', petName: 'Milo', ownerName: 'Owner',
    ownerEmail: null, visitDate: '2026-10-18',
    description: 'Vaccination booster', amount: 1790, status: 'UNPAID',
    issuedAt: new Date('2026-10-18T13:30:00Z'),
    dueAt: new Date(Date.now() + 7 * 86400000),
    paidAt: null, method: null,
    createdAt: new Date(), updatedAt: new Date(),
    ...overrides,
  };
}

function makeService() {
  const prisma: Record<string, never> = {
    invoice: {
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      update: jest.fn().mockImplementation(({ where, data }) =>
        Promise.resolve(invoice({ id: where.id, ...data }))),
    },
    refund: { findMany: jest.fn().mockResolvedValue([]) },
    client: {
      update: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    waitingEntry: { findUnique: jest.fn().mockResolvedValue(null) },
    promoCode: { findMany: jest.fn().mockResolvedValue([]) },
    dayClose: {
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockImplementation(({ data }) =>
        Promise.resolve({ at: new Date(), ...data })),
      delete: jest.fn().mockResolvedValue({}),
    },
    auditEntry: { create: jest.fn().mockResolvedValue({}) },
    $transaction: jest.fn(async (cb: (tx: unknown) => unknown) => cb(prisma)),
  } as never;
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  return {
    service: new BillingService(prisma as never, audit as never),
    prisma: prisma as Record<string, Record<string, jest.Mock>>,
    audit,
  };
}

describe('billing access', () => {
  it('Staff & Groomer is denied every billing operation', async () => {
    const { service } = makeService();
    await expect(service.listInvoices(staffGroomer)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.getInvoice(staffGroomer, 'inv11')).rejects.toThrow(
      'Billing is for the admin and doctor roles.',
    );
    await expect(service.markInvoicePaid(staffGroomer, 'inv11')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.unmarkInvoicePaid(staffGroomer, 'inv11')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.listRefunds(staffGroomer)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.summary(staffGroomer)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.closeDay(staffGroomer)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.reopenDay(staffGroomer)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.listPromoCodes(staffGroomer)).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('promo codes', () => {
  it('lists active codes in catalog order (display only)', async () => {
    const { service, prisma } = makeService();
    prisma.promoCode.findMany.mockResolvedValue([
      { id: 'p1', code: 'PAWELCOME10', label: '10% off your first visit', detail: 'New clients only. One use per pet.', active: true, sortOrder: 1 },
      { id: 'p2', code: 'GROOM15', label: '15% off Full Grooming', detail: 'Any breed, every Tuesday.', active: true, sortOrder: 2 },
    ]);
    const result = await service.listPromoCodes(doctor);
    expect(prisma.promoCode.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { active: true },
        orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
      }),
    );
    expect(result.map((p) => p.code)).toEqual(['PAWELCOME10', 'GROOM15']);
  });
});

describe('invoices', () => {
  it('mark paid / unmark paid round-trip with frontend guards', async () => {
    const { service, prisma } = makeService();
    prisma.invoice.findUnique.mockResolvedValue(invoice());
    expect(await service.markInvoicePaid(doctor, 'inv11', 'bitcoin')).toEqual({
      ok: false, error: 'Pick a payment method.',
    });
    const paid = await service.markInvoicePaid(doctor, 'inv11', 'gcash');
    expect(paid.ok).toBe(true);
    if (paid.ok) {
      expect(paid.invoice.status).toBe('PAID');
      expect(paid.invoice.method).toBe('GCASH');
      expect(paid.invoice.amount).toBe(1790);
      expect(paid.invoice.amountCentavos).toBe(179000);
    }

    prisma.invoice.findUnique.mockResolvedValue(
      invoice({ status: 'PAID', method: 'GCASH', paidAt: new Date() }),
    );
    expect(await service.markInvoicePaid(admin, 'inv11')).toEqual({
      ok: false, error: 'That invoice is already paid.',
    });
    const unpaid = await service.unmarkInvoicePaid(admin, 'inv11');
    expect(unpaid.status).toBe('UNPAID');
    expect(unpaid.method).toBeNull();
    expect(unpaid.paidAt).toBeNull();

    prisma.invoice.findUnique.mockResolvedValue(invoice());
    await expect(service.unmarkInvoicePaid(admin, 'inv11')).rejects.toThrow(
      'That invoice is not paid.',
    );
    prisma.invoice.findUnique.mockResolvedValue(null);
    await expect(service.getInvoice(admin, 'nope')).rejects.toThrow(
      'Unknown invoice nope',
    );
  });

  it('list sorts open by due date then paid newest; overdue derives at read', async () => {
    const { service, prisma } = makeService();
    prisma.invoice.findMany.mockResolvedValue([
      invoice({ id: 'paid-old', status: 'PAID', paidAt: new Date('2026-10-01T00:00:00Z'), method: 'CASH' }),
      invoice({ id: 'open-late', dueAt: new Date(Date.now() + 5 * 86400000) }),
      invoice({ id: 'open-overdue', dueAt: new Date(Date.now() - 86400000) }),
      invoice({ id: 'paid-new', status: 'PAID', paidAt: new Date('2026-10-16T00:00:00Z'), method: 'CARD' }),
    ]);
    const list = await service.listInvoices(doctor);
    expect(list.map((i) => i.id)).toEqual([
      'open-overdue', 'open-late', 'paid-new', 'paid-old',
    ]);
    expect(list[0].status).toBe('UNPAID');
    expect(list[0].effectiveStatus).toBe('OVERDUE');
    expect(list[0].isOverdue).toBe(true);
    expect(list[1].effectiveStatus).toBe('UNPAID');
  });

  it('summary derives outstanding/collected/payment split/refunds', async () => {
    const { service, prisma } = makeService();
    prisma.invoice.findMany.mockResolvedValue([
      invoice({ id: 'a', amount: 650, status: 'PAID', method: 'CASH' }),
      invoice({ id: 'b', amount: 1450, status: 'PAID', method: 'GCASH' }),
      invoice({ id: 'c', amount: 1790, status: 'UNPAID' }),
      invoice({ id: 'd', amount: 1450, status: 'OVERDUE' }),
    ]);
    prisma.refund.findMany.mockResolvedValue([
      { id: 'rf1', amountCentavos: 85000 },
    ]);
    const summary = await service.summary(admin);
    expect(summary.outstanding).toBe(3240);
    expect(summary.outstandingCentavos).toBe(324000);
    expect(summary.collected).toBe(2100);
    expect(summary.paymentSplit).toEqual({ cash: 650, card: 0, gcash: 1450 });
    expect(summary.refundsTotal).toBe(850);
    expect(summary.refundsTotalCentavos).toBe(85000);
    expect(summary.openInvoiceCount).toBe(2);
    expect(summary.dayClose).toBeNull();
  });
});

describe('day close', () => {
  it('close/reopen guards mirror the frontend { ok, error } contract', async () => {
    const { service, prisma } = makeService();
    expect(await service.reopenDay(admin)).toEqual({
      ok: false, error: 'The day is not closed.',
    });

    const closed = await service.closeDay(doctor);
    expect(closed.ok).toBe(true);
    if (closed.ok) {
      expect(closed.dayClose.by).toBe('Dr. Rafael Alvarez');
      expect(closed.summary).toBeDefined();
    }
    expect(prisma.$transaction).toHaveBeenCalled();

    prisma.dayClose.findUnique.mockResolvedValue({
      id: 'current', at: new Date(), by: 'Joanne',
    });
    expect(await service.closeDay(admin)).toEqual({
      ok: false, error: 'The day is already closed.',
    });
    expect(await service.reopenDay(admin)).toEqual({ ok: true });
    expect(prisma.dayClose.delete).toHaveBeenCalledWith({
      where: { id: 'current' },
    });
  });
});

describe('Slice B: lifetimeSpend maintenance', () => {
  it('marking paid adds the amount and stamps spendCountedAt; unmark subtracts', async () => {
    const { service, prisma } = makeService();
    prisma.invoice.findUnique.mockResolvedValue(invoice());
    const paid = await service.markInvoicePaid(doctor, 'inv11', 'cash');
    expect(paid.ok).toBe(true);
    expect(prisma.client.update).toHaveBeenCalledWith({
      where: { id: 'o6' },
      data: { lifetimeSpend: { increment: 1790 } },
    });
    if (paid.ok) expect(paid.invoice.spendCountedAt).toBeInstanceOf(Date);

    prisma.invoice.findUnique.mockResolvedValue(
      invoice({ status: 'PAID', method: 'CASH', paidAt: new Date(), spendCountedAt: new Date() }),
    );
    await service.unmarkInvoicePaid(doctor, 'inv11');
    expect(prisma.client.updateMany).toHaveBeenCalledWith({
      where: { id: 'o6', lifetimeSpend: { gte: 1790 } },
      data: { lifetimeSpend: { decrement: 1790 } },
    });
  });

  it('unmarking a pre-maintenance paid invoice never moves the counter', async () => {
    const { service, prisma } = makeService();
    prisma.invoice.findUnique.mockResolvedValue(
      invoice({ status: 'PAID', method: 'CASH', paidAt: new Date(), spendCountedAt: null }),
    );
    await service.unmarkInvoicePaid(admin, 'inv11');
    expect(prisma.client.updateMany).not.toHaveBeenCalled();
  });

  it('ownerless visit invoice resolves the client via the waiting entry', async () => {
    const { service, prisma } = makeService();
    prisma.invoice.findUnique.mockResolvedValue(invoice({ ownerId: null }));
    prisma.waitingEntry.findUnique.mockResolvedValue({
      id: 'we1', invoiceId: 'inv11',
      appointment: { pet: { ownerId: 'o9' } },
    });
    const paid = await service.markInvoicePaid(doctor, 'inv11', 'gcash');
    expect(paid.ok).toBe(true);
    expect(prisma.client.update).toHaveBeenCalledWith({
      where: { id: 'o9' },
      data: { lifetimeSpend: { increment: 1790 } },
    });
    if (paid.ok) expect(paid.invoice.ownerId).toBe('o9');
  });
});
