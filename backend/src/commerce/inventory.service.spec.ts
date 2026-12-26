import { ForbiddenException } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import {
  InventoryService,
  batchExpiryStatus,
  daysUntilExpiry,
  resolveProductCategory,
} from './inventory.service';
import { pesosToCentavos } from './money';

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

function product(overrides: Record<string, unknown> = {}) {
  return {
    id: 'pr6', name: 'Flea & Tick Spot-On (3 doses)', priceCentavos: 115000,
    stock: 9, restricted: true, need: 'Medicine', category: 'flea & tick',
    photoUrl: null, signoffById: null, signoffAt: null,
    createdAt: new Date(), updatedAt: new Date(), batches: [],
    ...overrides,
  };
}

function po(overrides: Record<string, unknown> = {}) {
  return {
    id: 'po2', supplierId: 'sp3', status: 'SENT',
    createdAt: new Date(), updatedAt: new Date(),
    supplier: { id: 'sp3', name: 'VetCare Pharma' },
    lines: [
      { id: 'l1', purchaseOrderId: 'po2', productId: 'pr6', qty: 10, unitPriceCentavos: 104000 },
    ],
    ...overrides,
  };
}

function makeService() {
  const prisma: Record<string, never> = {
    product: {
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockImplementation(({ data }) =>
        Promise.resolve(product({ id: 'pr-new-1', ...data }))),
      update: jest.fn().mockImplementation(({ where, data }) =>
        Promise.resolve(product({ id: where.id, ...data }))),
      delete: jest.fn().mockResolvedValue({}),
    },
    productBatch: {
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockImplementation(({ data }) =>
        Promise.resolve({ id: 'b-new-1', ...data })),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    supplier: {
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
    },
    supplierProduct: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    purchaseOrder: {
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockImplementation(({ data }) =>
        Promise.resolve(po({
          id: data.id ?? 'po-new-1', supplierId: data.supplierId,
          status: data.status,
          lines: data.lines.create.map(
            (l: Record<string, unknown>, i: number) => ({ id: `l${i}`, ...l }),
          ),
        }))),
      update: jest.fn().mockImplementation(({ where, data }) =>
        Promise.resolve(po({ id: where.id, ...data }))),
      delete: jest.fn().mockResolvedValue({}),
    },
    purchaseOrderLine: {
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      count: jest.fn().mockResolvedValue(0),
    },
    orderLine: { count: jest.fn().mockResolvedValue(0) },
    user: { findUnique: jest.fn() },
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
    service: new InventoryService(prisma as never, audit as never, notifications() as never),
    prisma: prisma as Record<string, Record<string, jest.Mock>>,
    audit,
  };
}

describe('money + expiry helpers', () => {
  it('pesosToCentavos is exact and rejects sub-centavo amounts', () => {
    expect(pesosToCentavos(1240)).toBe(124000);
    expect(pesosToCentavos(285.5)).toBe(28550);
    expect(pesosToCentavos(0.1 + 0.2)).toBe(30);
    expect(pesosToCentavos(10.005)).toBeNull();
    expect(pesosToCentavos(Number.NaN)).toBeNull();
  });

  it('expiry status mirrors the frontend 30-day window', () => {
    expect(daysUntilExpiry('2026-10-05', '2026-10-18')).toBe(-13);
    expect(batchExpiryStatus('2026-10-05', '2026-10-18')).toBe('expired');
    expect(batchExpiryStatus('2026-10-30', '2026-10-18')).toBe('expiring');
    expect(batchExpiryStatus('2027-03-15', '2026-10-18')).toBe('ok');
  });

  it('category resolution maps legacy need labels', () => {
    expect(resolveProductCategory({ need: 'Medicine' })).toBe('vaccines');
    expect(resolveProductCategory({ need: 'Food', category: 'toys' })).toBe('toys');
    expect(resolveProductCategory({ need: '???' })).toBe('food');
  });
});

describe('products', () => {
  it('addProduct stores centavos, creates first batch, validates like frontend', async () => {
    const { service, prisma, audit } = makeService();
    const result = await service.addProduct(staffGroomer, {
      name: 'New Chews', need: 'Food', price: 199.5, stock: 12,
      expiry: '2027-01-31',
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.product.priceCentavos).toBe(19950);
      expect(result.product.price).toBe(199.5);
      expect(result.product.category).toBe('food');
      expect(result.batch?.qty).toBe(12);
      expect(result.batch?.expiry).toBe('2027-01-31');
    }
    expect(prisma.$transaction).toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalled();

    expect(await service.addProduct(admin, {
      name: ' ', need: 'Food', price: 1, stock: 1,
    })).toEqual({ ok: false, error: 'Enter a product name.' });
    expect(await service.addProduct(admin, {
      name: 'X', need: 'Food', price: 10.005, stock: 1,
    })).toEqual({ ok: false, error: 'Enter a valid price.' });
    expect(await service.addProduct(admin, {
      name: 'X', need: 'Food', price: 10, stock: 1.5,
    })).toEqual({ ok: false, error: 'Enter a valid stock count.' });
    expect(await service.addProduct(admin, {
      name: 'X', need: 'Food', price: 10, stock: 1, expiry: '31/01/2027',
    })).toEqual({ ok: false, error: 'Enter a valid expiry date.' });
  });

  it('sign-off: Staff & Groomer denied, signer must be a vet, undo restores', async () => {
    const { service, prisma } = makeService();
    prisma.product.findUnique.mockResolvedValue(product());
    prisma.user.findUnique.mockResolvedValue({ id: 'doc1', name: 'Dr. Rafael Alvarez', clinicalRole: 'VET' });
    await expect(
      service.signOffProduct(staffGroomer, 'pr6', { staffId: 'doc1' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.undoSignOffProduct(staffGroomer, 'pr6'),
    ).rejects.toThrow('Only a vet or admin can sign off a restricted product.');

    prisma.user.findUnique.mockResolvedValue({ id: 'staff1', name: 'Miguel Cruz', clinicalRole: 'VET_ASSISTANT' });
    await expect(
      service.signOffProduct(admin, 'pr6', { staffId: 'staff1' }),
    ).rejects.toThrow('Sign-off must come from a vet.');

    prisma.user.findUnique.mockResolvedValue({ id: 'doc1', name: 'Dr. Rafael Alvarez', clinicalRole: 'VET' });
    const signed = await service.signOffProduct(admin, 'pr6', { staffId: 'doc1' });
    expect(signed.signoff?.by).toBe('doc1');

    prisma.product.findUnique.mockResolvedValue(
      product({ restricted: false, name: 'Treats' }),
    );
    await expect(
      service.signOffProduct(doctor, 'pr3', { staffId: 'doc1' }),
    ).rejects.toThrow('Treats is not restricted');

    prisma.product.findUnique.mockResolvedValue(product());
    expect(await service.undoSignOffProduct(doctor, 'pr6')).toEqual({
      ok: false,
      error: 'Flea & Tick Spot-On (3 doses) is not signed off.',
    });
    prisma.product.findUnique.mockResolvedValue(
      product({ signoffById: 'doc1', signoffAt: new Date() }),
    );
    const undone = await service.undoSignOffProduct(doctor, 'pr6');
    expect(undone.ok).toBe(true);
    if (undone.ok) expect(undone.product.signoff).toBeNull();
  });

  it('adjustStock floors at 0 and reports the applied delta', async () => {
    const { service, prisma } = makeService();
    prisma.product.findUnique.mockResolvedValue(product({ stock: 3 }));
    const result = await service.adjustStock(staffGroomer, 'pr6', { delta: -10 });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.product.stock).toBe(0);
      expect(result.appliedDelta).toBe(-3);
      expect(result.product.outOfStock).toBe(true);
    }
    expect(await service.adjustStock(admin, 'pr6', { delta: 1.5 })).toEqual({
      ok: false,
      error: 'Stock changes must be whole numbers.',
    });
  });

  it('deleteProduct refuses products referenced by orders', async () => {
    const { service, prisma } = makeService();
    prisma.product.findUnique.mockResolvedValue(product({ name: 'Treats' }));
    prisma.orderLine.count.mockResolvedValue(2);
    expect(await service.deleteProduct(admin, 'pr3')).toEqual({
      ok: false,
      error: 'Treats is on existing orders and cannot be deleted.',
    });
    expect(prisma.product.delete).not.toHaveBeenCalled();
  });

  it('listProducts derives low-stock from LOW_STOCK_AT', async () => {
    const { service, prisma } = makeService();
    prisma.product.findMany.mockResolvedValue([
      product({ id: 'a', stock: 6 }),
      product({ id: 'b', stock: 7 }),
      product({ id: 'c', stock: 0 }),
    ]);
    const list = await service.listProducts();
    expect(list.map((p) => p.lowStock)).toEqual([true, false, false]);
    expect(list.map((p) => p.outOfStock)).toEqual([false, false, true]);
  });
});

describe('purchase orders', () => {
  it('create validates supplier/lines and totals in centavos', async () => {
    const { service, prisma } = makeService();
    prisma.supplier.findUnique.mockResolvedValue(null);
    expect(await service.createPurchaseOrder(admin, {
      supplierId: 'nope', lines: [{ productId: 'pr1', qty: 1, unitPrice: 10 }],
    })).toEqual({ ok: false, error: 'Choose a supplier.' });

    prisma.supplier.findUnique.mockResolvedValue({ id: 'sp1', name: 'Manila Pet Supply Co.' });
    prisma.product.findUnique.mockResolvedValue(product({ id: 'pr1' }));
    expect(await service.createPurchaseOrder(admin, {
      supplierId: 'sp1', lines: [],
    })).toEqual({ ok: false, error: 'Add at least one line item.' });
    expect(await service.createPurchaseOrder(admin, {
      supplierId: 'sp1', lines: [{ productId: 'pr1', qty: 0, unitPrice: 10 }],
    })).toEqual({ ok: false, error: 'Line quantities must be at least 1.' });

    const created = await service.createPurchaseOrder(staffGroomer, {
      supplierId: 'sp1',
      lines: [{ productId: 'pr1', qty: 10, unitPrice: 1120 }],
    });
    expect(created.ok).toBe(true);
    if (created.ok) {
      expect(created.po.status).toBe('DRAFT');
      expect(created.po.totalCentavos).toBe(1120000);
      expect(created.po.total).toBe(11200);
      expect(created.po.lines[0].unitPriceCentavos).toBe(112000);
    }
  });

  it('send/unsend guards mirror the frontend messages', async () => {
    const { service, prisma } = makeService();
    prisma.purchaseOrder.findUnique.mockResolvedValue(po({ status: 'SENT' }));
    expect(await service.sendPurchaseOrder(admin, 'po2')).toEqual({
      ok: false, error: 'Only draft orders can be sent.',
    });
    prisma.purchaseOrder.findUnique.mockResolvedValue(po({ status: 'DRAFT' }));
    expect(await service.unsendPurchaseOrder(admin, 'po2')).toEqual({
      ok: false, error: 'That order is no longer sent.',
    });
    const sent = await service.sendPurchaseOrder(admin, 'po2');
    expect(sent.ok).toBe(true);
    if (sent.ok) expect(sent.po.status).toBe('SENT');
  });

  it('receive adds stock transactionally; unreceive subtracts floored at 0', async () => {
    const { service, prisma } = makeService();
    prisma.purchaseOrder.findUnique.mockResolvedValue(po());
    prisma.product.findMany.mockResolvedValue([product({ stock: 9 })]);
    const received = await service.markPurchaseOrderReceived(staffGroomer, 'po2');
    expect(received.ok).toBe(true);
    if (received.ok) {
      expect(received.po.status).toBe('RECEIVED');
      expect(received.products[0].stock).toBe(19);
    }
    expect(prisma.$transaction).toHaveBeenCalled();

    prisma.purchaseOrder.findUnique.mockResolvedValue(po({ status: 'RECEIVED' }));
    prisma.product.findMany.mockResolvedValue([product({ stock: 4 })]);
    const unreceived = await service.unmarkPurchaseOrderReceived(admin, 'po2');
    expect(unreceived.ok).toBe(true);
    if (unreceived.ok) {
      expect(unreceived.po.status).toBe('SENT');
      expect(unreceived.products[0].stock).toBe(0);
    }

    prisma.purchaseOrder.findUnique.mockResolvedValue(po({ status: 'DRAFT' }));
    expect(await service.markPurchaseOrderReceived(admin, 'po2')).toEqual({
      ok: false, error: 'Only sent orders can be marked received.',
    });
  });

  it('receive with an unknown product moves no stock', async () => {
    const { service, prisma } = makeService();
    prisma.purchaseOrder.findUnique.mockResolvedValue(po());
    prisma.product.findMany.mockResolvedValue([]);
    expect(await service.markPurchaseOrderReceived(admin, 'po2')).toEqual({
      ok: false, error: 'Unknown product pr6 on this order.',
    });
    expect(prisma.product.update).not.toHaveBeenCalled();
  });

  it('delete is draft-only and restore rejects duplicates', async () => {
    const { service, prisma } = makeService();
    prisma.purchaseOrder.findUnique.mockResolvedValue(po({ status: 'SENT' }));
    expect(await service.deletePurchaseOrder(admin, 'po2')).toEqual({
      ok: false,
      error: 'That order was already sent — unsend it before deleting.',
    });
    prisma.purchaseOrder.findUnique.mockResolvedValue(po({ status: 'RECEIVED' }));
    expect(await service.deletePurchaseOrder(admin, 'po2')).toEqual({
      ok: false,
      error: 'That order was already received — undo the receipt before deleting.',
    });
    prisma.purchaseOrder.findUnique.mockResolvedValue(po({ status: 'DRAFT' }));
    const deleted = await service.deletePurchaseOrder(admin, 'po2');
    expect(deleted.ok).toBe(true);

    prisma.purchaseOrder.findUnique.mockResolvedValue(po({ status: 'DRAFT' }));
    expect(await service.restorePurchaseOrder(admin, {
      id: 'po2', supplierId: 'sp3',
      lines: [{ productId: 'pr6', qty: 10, unitPrice: 1040 }],
    })).toEqual({ ok: false, error: 'That purchase order is already there.' });

    prisma.purchaseOrder.findUnique.mockResolvedValue(null);
    prisma.supplier.findUnique.mockResolvedValue({ id: 'sp3', name: 'VetCare Pharma' });
    prisma.product.findUnique.mockResolvedValue(product());
    const restored = await service.restorePurchaseOrder(admin, {
      id: 'po2', supplierId: 'sp3',
      lines: [{ productId: 'pr6', qty: 10, unitPriceCentavos: 104000 }],
    });
    expect(restored.ok).toBe(true);
    if (restored.ok) expect(restored.po.totalCentavos).toBe(1040000);
  });
});

describe('supplier admin CRUD (Slice C)', () => {
  function supplierRow(overrides: Record<string, unknown> = {}) {
    return {
      id: 'sp1', name: 'Manila Pet Supply Co.', contact: 'Rosa Lim',
      phone: '+63 917 555 0142', email: 'orders@mpetsupply.ph',
      active: true, products: [{ productId: 'pr1' }],
      createdAt: new Date(), updatedAt: new Date(), ...overrides,
    };
  }

  function wire() {
    const { service, prisma, audit } = makeService();
    const rows = [supplierRow()];
    (prisma as Record<string, unknown>).clinicSettings = {
      findUnique: jest.fn().mockResolvedValue(null),
    };
    prisma.supplier.findUnique.mockImplementation(({ where }: never) =>
      Promise.resolve(
        rows.find((r) => r.id === (where as { id: string }).id) ?? null,
      ));
    prisma.supplier.create = jest.fn().mockImplementation(({ data }: never) => {
      const created = supplierRow({ id: 'sp-new-1', products: [], ...(data as object) });
      rows.push(created);
      return Promise.resolve(created);
    });
    prisma.supplier.update = jest.fn().mockImplementation(
      ({ where, data }: never) => {
        const found = rows.find(
          (r) => r.id === (where as { id: string }).id,
        )!;
        Object.assign(found, data);
        return Promise.resolve(found);
      },
    );
    prisma.supplierProduct.create = jest.fn().mockImplementation(
      ({ data }: never) => {
        const link = data as { supplierId: string; productId: string };
        rows.find((r) => r.id === link.supplierId)?.products.push({
          productId: link.productId,
        });
        return Promise.resolve(link);
      },
    );
    prisma.supplierProduct.deleteMany = jest.fn().mockImplementation(
      ({ where }: never) => {
        const found = rows.find(
          (r) => r.id === (where as { supplierId: string }).supplierId,
        );
        if (found) found.products = [];
        return Promise.resolve({ count: 1 });
      },
    );
    prisma.product.findUnique.mockImplementation(({ where }: never) =>
      Promise.resolve(
        (where as { id: string }).id === 'pr1' ? { id: 'pr1' } : null,
      ));
    return { service, prisma, audit, rows };
  }

  const dto = {
    name: 'New Supplier Co.', contact: 'Ana Tan',
    phone: '+63 920 555 0100', email: 'hello@newsupplier.ph',
    productIds: ['pr1'],
  };

  it('admin creates with product links and audits; doctor/staff denied', async () => {
    const { service, audit } = wire();
    const created = await service.createSupplier(admin, dto);
    expect(created).toMatchObject({
      id: 'sp-new-1', name: 'New Supplier Co.', active: true,
      productIds: ['pr1'],
    });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'Created supplier' }),
      expect.anything(),
    );
    await expect(service.createSupplier(doctor, dto)).rejects.toThrow(
      /Only the admin/,
    );
    await expect(service.createSupplier(staffGroomer, dto)).rejects.toThrow(
      /Only the admin/,
    );
  });

  it('validates fields and product links', async () => {
    const { service } = wire();
    await expect(
      service.createSupplier(admin, { ...dto, email: 'nope' }),
    ).rejects.toThrow(/valid email/);
    await expect(
      service.createSupplier(admin, { ...dto, phone: '123' }),
    ).rejects.toThrow(/valid phone/);
    await expect(
      service.createSupplier(admin, { ...dto, productIds: ['nope'] }),
    ).rejects.toThrow(/Unknown product/);
  });

  it('edit replaces links; deactivate blocks new POs and is reversible', async () => {
    const { service, prisma } = wire();
    const edited = await service.updateSupplier(admin, 'sp1', {
      phone: '+63 917 555 9999', productIds: [],
    });
    expect(edited).toMatchObject({ phone: '+63 917 555 9999', productIds: [] });
    const off = await service.deactivateSupplier(admin, 'sp1');
    expect(off.active).toBe(false);
    await expect(
      service.deactivateSupplier(admin, 'nope'),
    ).rejects.toThrow(/Unknown supplier/);
    // New PO to a deactivated supplier is refused.
    prisma.supplier.findUnique.mockResolvedValue(
      supplierRow({ active: false }),
    );
    await expect(
      service.createPurchaseOrder(admin, {
        supplierId: 'sp1',
        lines: [{ productId: 'pr1', qty: 1, unitPrice: 10 }],
      }),
    ).resolves.toMatchObject({ ok: false, error: expect.stringContaining('deactivated') });
    await expect(
      service.updateSupplier(doctor, 'sp1', { active: true }),
    ).rejects.toThrow(/Only the admin/);
  });
});
