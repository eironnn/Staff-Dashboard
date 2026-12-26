import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import * as bcrypt from 'bcryptjs';
import { AppointmentsController } from './appointments/appointments.controller';
import { AuthService, LOGIN_MAX_FAILURES } from './auth/auth.service';
import { CAPABILITY_KEY } from './auth/decorators/capability.decorator';
import { ClientsController } from './clients/clients.controller';
import {
  OrdersController,
  ProductsController,
  PurchaseOrdersController,
} from './commerce/commerce.controller';
import {
  AddProductDto,
  AdjustStockDto,
  CreatePurchaseOrderDto,
  RestorePurchaseOrderDto,
} from './commerce/dto';
import { InventoryService } from './commerce/inventory.service';
import { InboxController } from './inbox/inbox.controller';
import { PetsController } from './pets/pets.controller';
import { RemindersController } from './reminders/reminders.controller';

/**
 * Hacker-checklist regression tests (Lester's screenshot, 2026-12-27):
 * #1/#2 capability metadata on every controller (roles-editor denials
 * enforce server-side, not just hidden nav), #5 numeric bounds,
 * #9 account-level login lockout.
 */

describe('#1/#2 capability metadata covers all controllers', () => {
  const classCap = (cls: object) =>
    Reflect.getMetadata(CAPABILITY_KEY, cls) as string | undefined;

  it('class-level capabilities', () => {
    expect(classCap(ClientsController)).toBe('clients');
    expect(classCap(PetsController)).toBe('patients');
    expect(classCap(InboxController)).toBe('inbox');
    expect(classCap(RemindersController)).toBe('reminders');
    expect(classCap(ProductsController)).toBe('inventoryManage');
    expect(classCap(PurchaseOrdersController)).toBe('inventoryManage');
    expect(classCap(OrdersController)).toBe('ordersAdvance');
  });

  it('appointment routes map to schedule/bookings/checkin', () => {
    const proto = AppointmentsController.prototype as unknown as Record<
      string,
      object
    >;
    const cap = (m: string) =>
      Reflect.getMetadata(CAPABILITY_KEY, proto[m]) as string | undefined;
    expect(cap('list')).toBe('schedule');
    expect(cap('create')).toBe('bookings');
    expect(cap('confirm')).toBe('bookings');
    expect(cap('queue')).toBe('checkin');
    expect(cap('checkIn')).toBe('checkin');
  });
});

describe('#5 numeric DTO bounds', () => {
  const errors = async (cls: new () => object, payload: object) =>
    validate(plainToInstance(cls, payload));

  it('rejects negative price / stock on add product', async () => {
    expect(
      await errors(AddProductDto, {
        name: 'X', need: 'Food', price: -1, stock: 1,
      }),
    ).not.toHaveLength(0);
    expect(
      await errors(AddProductDto, {
        name: 'X', need: 'Food', price: 10, stock: -5,
      }),
    ).not.toHaveLength(0);
    expect(
      await errors(AddProductDto, {
        name: 'X', need: 'Food', price: 10, stock: 5,
      }),
    ).toHaveLength(0);
  });

  it('rejects -1 / zero / absurd PO quantities and negative unit price', async () => {
    const base = { supplierId: 'sp1' };
    expect(
      await errors(CreatePurchaseOrderDto, {
        ...base, lines: [{ productId: 'p1', qty: -1, unitPrice: 10 }],
      }),
    ).not.toHaveLength(0);
    expect(
      await errors(CreatePurchaseOrderDto, {
        ...base, lines: [{ productId: 'p1', qty: 0, unitPrice: 10 }],
      }),
    ).not.toHaveLength(0);
    expect(
      await errors(CreatePurchaseOrderDto, {
        ...base, lines: [{ productId: 'p1', qty: 999_999_999, unitPrice: 10 }],
      }),
    ).not.toHaveLength(0);
    expect(
      await errors(CreatePurchaseOrderDto, {
        ...base, lines: [{ productId: 'p1', qty: 2, unitPrice: -10 }],
      }),
    ).not.toHaveLength(0);
  });

  it('rejects restore-PO negative qty at DTO and service layers', async () => {
    expect(
      await errors(RestorePurchaseOrderDto, {
        id: 'po1', supplierId: 'sp1',
        lines: [{ productId: 'p1', qty: -3, unitPrice: 10 }],
      }),
    ).not.toHaveLength(0);

    const prisma = {
      purchaseOrder: { findUnique: jest.fn().mockResolvedValue(null) },
      supplier: { findUnique: jest.fn().mockResolvedValue({ id: 'sp1', name: 'S' }) },
      product: { findUnique: jest.fn().mockResolvedValue({ id: 'p1' }) },
    };
    const service = new InventoryService(
      prisma as never,
      { record: jest.fn() } as never,
      { emitSafe: jest.fn(), retractSafe: jest.fn() } as never,
    );
    const admin = {
      id: 'a1', email: 'joanne@carepaws.test', name: 'Joanne',
      role: 'ADMIN', clinicalRole: null, status: 'ACTIVE',
    } as never;
    const result = await service.restorePurchaseOrder(admin, {
      id: 'po1', supplierId: 'sp1',
      lines: [{ productId: 'p1', qty: -3, unitPrice: 10 }],
    });
    expect(result.ok).toBe(false);
  });

  it('bounds stock delta', async () => {
    expect(await errors(AdjustStockDto, { delta: -2_000_000 })).not.toHaveLength(0);
    expect(await errors(AdjustStockDto, { delta: -2 })).toHaveLength(0);
  });
});

describe('#9 account-level login lockout', () => {
  it('locks after repeated failures, even for the correct password', async () => {
    const user = {
      id: 'u1', email: 'joanne@carepaws.test',
      passwordHash: await bcrypt.hash('correct-password', 4),
      name: 'Joanne', role: 'ADMIN', clinicalRole: null,
      status: 'ACTIVE', initials: 'J', photoUrl: null,
    };
    const prisma = {
      user: { findUnique: jest.fn().mockResolvedValue(user) },
      refreshToken: { create: jest.fn().mockResolvedValue({}) },
    };
    const service = new AuthService(
      prisma as never,
      { signAsync: jest.fn().mockResolvedValue('t') } as never,
      { get: jest.fn().mockReturnValue('30') } as never,
      { record: jest.fn().mockResolvedValue(undefined) } as never,
      { retractSafe: jest.fn().mockResolvedValue(undefined) } as never,
    );
    for (let i = 0; i < LOGIN_MAX_FAILURES; i++) {
      await expect(
        service.login(user.email, 'wrong', undefined, '1.2.3.4'),
      ).rejects.toThrow('Email or password is incorrect.');
    }
    await expect(
      service.login(user.email, 'correct-password', undefined, '1.2.3.4'),
    ).rejects.toThrow('Email or password is incorrect.');
    // A different IP is not locked out by someone else's failures.
    const session = await service.login(
      user.email, 'correct-password', undefined, '5.6.7.8',
    );
    expect(session.accessToken).toBe('t');
  });
});
