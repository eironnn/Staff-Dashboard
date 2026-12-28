import { ForbiddenException } from '@nestjs/common';
import { AdminService } from '../admin/admin.service';
import { AppointmentsService } from '../appointments/appointments.service';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { InventoryService } from '../commerce/inventory.service';
import { OrdersService } from '../commerce/orders.service';
import { InboxService } from '../inbox/inbox.service';
import { RemindersService } from '../reminders/reminders.service';
import { TriageService } from '../triage/triage.service';
import { AnnouncementsService } from './announcements.service';
import {
  frontendRole, notificationVisible, NotificationsService,
} from './notifications.service';

/**
 * Slice C: backend-generated notifications. A tiny in-memory fake of
 * the clinicNotification table (dedupeKey upsert, deleteMany retract)
 * backs the real NotificationsService, and the mutating services run
 * against it so wiring is asserted on actual generated rows.
 */

const admin: AuthenticatedUser = {
  id: 'admin1', email: 'joanne@carepaws.test', name: 'Joanne',
  role: 'ADMIN', clinicalRole: null, status: 'ACTIVE',
};
const superAdmin: AuthenticatedUser = {
  id: 'sa1', email: 'super@carepaws.test', name: 'Super Admin',
  role: 'SUPER_ADMIN', clinicalRole: null, status: 'ACTIVE',
};
const doctor: AuthenticatedUser = {
  id: 'doc1', email: 'rafael@carepaws.test', name: 'Dr. Rafael Alvarez',
  role: 'DOCTOR', clinicalRole: 'VET', status: 'ACTIVE',
};
const doctor2: AuthenticatedUser = {
  ...doctor, id: 'doc2', name: 'Dr. Second',
};
const staff: AuthenticatedUser = {
  id: 'staff1', email: 'miguel@carepaws.test', name: 'Miguel Cruz',
  role: 'STAFF_GROOMER', clinicalRole: 'GROOMER', status: 'ACTIVE',
};
const staff2: AuthenticatedUser = {
  ...staff, id: 'staff2', name: 'Ana Reyes', clinicalRole: 'VET_ASSISTANT',
};

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function makeDb() {
  const rows: Row[] = [];
  let seq = 0;
  const state = {
    settings: null as Row | null,
  };
  const matches = (r: Row, where: Row): boolean =>
    Object.entries(where).every(([k, v]) => {
      if (v && typeof v === 'object' && 'in' in v) return v.in.includes(r[k]);
      return r[k] === v;
    });
  const prisma: Row = {
    clinicNotification: {
      upsert: jest.fn(async ({ where, create }: Row) => {
        const existing = rows.find((r) => r.dedupeKey === where.dedupeKey);
        if (existing) return existing;
        const row = {
          id: `gen${++seq}`, at: new Date(), read: false,
          createdAt: new Date(), ...create,
        };
        rows.push(row);
        return row;
      }),
      create: jest.fn(async ({ data }: Row) => {
        const row = {
          id: `gen${++seq}`, at: new Date(), read: false,
          createdAt: new Date(), ...data,
        };
        rows.push(row);
        return row;
      }),
      deleteMany: jest.fn(async ({ where }: Row) => {
        const before = rows.length;
        for (let i = rows.length - 1; i >= 0; i--) {
          if (matches(rows[i], where)) rows.splice(i, 1);
        }
        return { count: before - rows.length };
      }),
      findMany: jest.fn(async (args?: Row) => {
        const out = args?.where
          ? rows.filter((r) => matches(r, args.where))
          : [...rows];
        return out.sort((a, b) => b.at.getTime() - a.at.getTime());
      }),
      findUnique: jest.fn(async ({ where }: Row) =>
        rows.find((r) => r.id === where.id) ?? null),
      update: jest.fn(async ({ where, data }: Row) => {
        const row = rows.find((r) => r.id === where.id);
        Object.assign(row as Row, data);
        return row;
      }),
      updateMany: jest.fn(async ({ where, data }: Row) => {
        let count = 0;
        for (const r of rows) {
          if (matches(r, where)) { Object.assign(r, data); count++; }
        }
        return { count };
      }),
    },
    clinicSettings: {
      findUnique: jest.fn(async () => state.settings),
    },
    user: {
      findUnique: jest.fn(async () => ({ notificationPrefs: null })),
      update: jest.fn(async () => ({})),
    },
  };
  prisma.$transaction = jest.fn(async (cb: (tx: Row) => unknown) => cb(prisma));
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  const notifications = new NotificationsService(
    prisma as never, audit as never,
  );
  return { prisma, rows, state, audit, notifications };
}

const events = (rows: Row[]) => rows.map((r) => r.event);

describe('emit / retract / dedupe', () => {
  it('repeat emit with same dedupeKey is a no-op preserving read state', async () => {
    const { notifications, rows } = makeDb();
    const input = {
      kind: 'BOOKING' as const, title: 'Booking request needs a decision',
      body: 'Biscuit', href: '/bookings',
      dedupeKey: 'booking:needs-decision:a1',
      sourceRef: 'appointment:a1', event: 'booking-request',
    };
    const first = await notifications.emit(input);
    await notifications.markRead(admin, first!.id);
    const second = await notifications.emit({ ...input, body: 'changed' });
    expect(rows).toHaveLength(1);
    expect(second!.id).toBe(first!.id);
    expect(second!.body).toBe('Biscuit');
    expect(second!.read).toBe(true);
  });

  it('retract deletes so a re-do emits fresh and unread', async () => {
    const { notifications, rows } = makeDb();
    const input = {
      kind: 'ORDER' as const, title: 'Ready', body: 'x', href: '/orders',
      dedupeKey: 'order:o1:ready', sourceRef: 'order:o1',
      event: 'order-ready',
    };
    const first = await notifications.emit(input);
    await notifications.markRead(admin, first!.id);
    expect(await notifications.retract({ dedupeKey: 'order:o1:ready' }))
      .toBe(1);
    const again = await notifications.emit(input);
    expect(rows).toHaveLength(1);
    expect(again!.read).toBe(false);
    expect(again!.id).not.toBe(first!.id);
  });

  it('retract by sourceRef + events only removes those events', async () => {
    const { notifications, rows } = makeDb();
    for (const event of ['triage-verdict', 'triage-awaiting-review']) {
      await notifications.emit({
        kind: 'TRIAGE', title: event, body: 'x', href: '/triage',
        sourceRef: 'triage:tc1', event,
        dedupeKey: `triage:${event}:tc1`,
      });
    }
    await notifications.retract({
      sourceRef: 'triage:tc1', events: ['triage-verdict'],
    });
    expect(events(rows)).toEqual(['triage-awaiting-review']);
  });

  it('emitSafe swallows failures (non-transactional callers)', async () => {
    const { prisma, notifications } = makeDb();
    prisma.clinicNotification.create.mockRejectedValue(new Error('db down'));
    await expect(notifications.emitSafe({
      kind: 'ORDER', title: 'x', body: 'y', href: '/orders',
    })).resolves.toBeUndefined();
  });
});

describe('clinic toggle gating', () => {
  it('absent settings row defaults every toggle on', async () => {
    const { notifications, rows } = makeDb();
    await notifications.emit({
      kind: 'BOOKING', title: 'x', body: 'y', href: '/bookings',
      gate: 'bookingRequests', dedupeKey: 'k1',
    });
    expect(rows).toHaveLength(1);
  });

  it('each legacy toggle gates only its own generation', async () => {
    const { notifications, rows, state } = makeDb();
    state.settings = {
      notifBookingRequests: false,
      notifTriageAlerts: false,
      notifPickupReady: false,
      permissionOverrides: null,
    };
    const gated = [
      { kind: 'BOOKING' as const, gate: 'bookingRequests' as const },
      { kind: 'TRIAGE' as const, gate: 'triageAlerts' as const },
      { kind: 'ORDER' as const, gate: 'pickupReady' as const },
    ];
    for (const [i, g] of gated.entries()) {
      const out = await notifications.emit({
        ...g, title: 'x', body: 'y', href: '/', dedupeKey: `g${i}`,
      });
      expect(out).toBeNull();
    }
    expect(rows).toHaveLength(0);
    // Ungated rows still generate with toggles off.
    await notifications.emit({
      kind: 'ORDER', title: 'cancelled', body: 'y', href: '/orders',
      dedupeKey: 'g-ungated',
    });
    expect(rows).toHaveLength(1);
    state.settings.notifBookingRequests = true;
    await notifications.emit({
      kind: 'BOOKING', title: 'x', body: 'y', href: '/bookings',
      gate: 'bookingRequests', dedupeKey: 'g-on',
    });
    expect(rows).toHaveLength(2);
  });
});

describe('visibility: recipient / role / actor', () => {
  async function seeded() {
    const db = makeDb();
    const { notifications } = db;
    await notifications.emit({
      kind: 'TEAM', title: 'Leave approved', body: 'x', href: '/team',
      actorId: admin.id, recipientUserId: staff.id,
      event: 'leave-decision', dedupeKey: 'leave1',
    });
    await notifications.emit({
      kind: 'BOOKING', title: 'Grooming request', body: 'x',
      href: '/bookings', actorId: doctor.id,
      recipientRole: 'STAFF_GROOMER',
      event: 'booking-request', dedupeKey: 'groom1',
    });
    await notifications.emit({
      kind: 'BOOKING', title: 'Clinical confirmed', body: 'x',
      href: '/bookings', actorId: doctor.id, recipientRole: 'DOCTOR',
      event: 'booking-confirmed', dedupeKey: 'conf1',
    });
    await notifications.emit({
      kind: 'INBOX', title: 'Assigned to you', body: 'x', href: '/inbox',
      actorId: staff.id, recipientUserId: staff.id,
      event: 'thread-assigned', dedupeKey: 'assign1',
    });
    return db;
  }

  it('recipientUserId narrows to that user + admin, beating kind table', async () => {
    const { notifications } = await seeded();
    const forStaff = (await notifications.list(staff)).map((n) => n.event);
    expect(forStaff).toContain('leave-decision'); // team kind, but addressed
    expect(forStaff).toContain('booking-request'); // recipientRole staff
    expect(forStaff).toContain('thread-assigned'); // self-assigned
    expect(forStaff).not.toContain('booking-confirmed');
    const forStaff2 = (await notifications.list(staff2)).map((n) => n.event);
    expect(forStaff2).not.toContain('leave-decision');
    expect(forStaff2).not.toContain('thread-assigned');
    expect(forStaff2).toContain('booking-request');
    const forAdmin = (await notifications.list(admin)).map((n) => n.event);
    expect(forAdmin).toHaveLength(4);
  });

  it('actor suppression hides own action from other role members only', async () => {
    const { notifications } = await seeded();
    // Doctor confirmed a clinical booking addressed to DOCTOR: the
    // acting doctor does not see the echo, another doctor does.
    expect((await notifications.list(doctor)).map((n) => n.event))
      .not.toContain('booking-confirmed');
    expect((await notifications.list(doctor2)).map((n) => n.event))
      .toContain('booking-confirmed');
    // Admin oversight: admin sees rows they acted on.
    expect((await notifications.list(admin)).map((n) => n.event))
      .toContain('leave-decision');
  });

  it('markRead is forbidden for a non-recipient', async () => {
    const { notifications, rows } = await seeded();
    const leave = rows.find((r) => r.event === 'leave-decision');
    await expect(notifications.markRead(staff2, leave!.id))
      .rejects.toBeInstanceOf(ForbiddenException);
    await expect(notifications.markRead(staff, leave!.id))
      .resolves.toMatchObject({ read: true, recipientUserId: staff.id });
  });

  it('pure function mirrors the same rules', () => {
    const base = {
      kind: 'TEAM' as const, urgent: null, reminderScope: null,
      actorId: 'admin1', recipientUserId: 'staff1', recipientRole: null,
    };
    expect(notificationVisible(staff, base)).toBe(true);
    expect(notificationVisible(staff2, base)).toBe(false);
    expect(notificationVisible(admin, base)).toBe(true);
    expect(notificationVisible(doctor, {
      ...base, kind: 'BOOKING', recipientUserId: null,
      recipientRole: 'STAFF_GROOMER', actorId: 'doc1',
    })).toBe(false);
  });

  it('super admin sees everything, incl. recipientRole ADMIN rows', () => {
    const teamForAdmin = {
      kind: 'TEAM' as const, urgent: null, reminderScope: null,
      actorId: 'doc1', recipientUserId: null,
      recipientRole: 'ADMIN' as const,
    };
    expect(notificationVisible(superAdmin, teamForAdmin)).toBe(true);
    expect(notificationVisible(admin, teamForAdmin)).toBe(true);
    expect(notificationVisible(doctor, teamForAdmin)).toBe(false);
    // Own actions and other users' addressed rows too (oversight).
    expect(notificationVisible(superAdmin, {
      ...teamForAdmin, actorId: 'sa1', recipientUserId: 'staff1',
      recipientRole: null,
    })).toBe(true);
    expect(frontendRole('SUPER_ADMIN')).toBe('superAdmin');
    expect(frontendRole('ADMIN')).toBe('admin');
  });
});

describe('stock crossing', () => {
  it('emits only on level change; restock retracts; re-cross re-emits', async () => {
    const { notifications, rows } = makeDb();
    const check = (prev: number | null, next: number) =>
      notifications.checkStockCrossing({
        productId: 'pr1', productName: 'Spot-On', prev, next,
        actorId: staff.id,
      });
    await check(10, 8); // ok -> ok
    expect(rows).toHaveLength(0);
    await check(8, 6); // ok -> low
    expect(events(rows)).toEqual(['low-stock']);
    expect(rows[0].title).toBe('Low stock: Spot-On');
    await check(6, 3); // low -> low, no new row
    expect(rows).toHaveLength(1);
    await check(3, 0); // low -> out replaces
    expect(events(rows)).toEqual(['out-of-stock']);
    await check(0, 4); // out -> low (partial restock) replaces
    expect(events(rows)).toEqual(['low-stock']);
    await check(4, 20); // low -> ok retracts
    expect(rows).toHaveLength(0);
    await check(20, 2); // re-cross emits fresh
    expect(events(rows)).toEqual(['low-stock']);
    expect(rows[0].read).toBe(false);
  });

  it('new product with initial low/out stock notifies at once', async () => {
    const { notifications, rows } = makeDb();
    await notifications.checkStockCrossing({
      productId: 'pr2', productName: 'Shampoo', prev: null, next: 0,
    });
    await notifications.checkStockCrossing({
      productId: 'pr3', productName: 'Food', prev: null, next: 50,
    });
    expect(events(rows)).toEqual(['out-of-stock']);
  });
});

describe('booking wiring', () => {
  function makeAppointments() {
    const db = makeDb();
    const appt: Row = {
      id: 'a1', petId: 'p1', serviceId: 'sv1', serviceName: 'Vet Consultation',
      serviceKind: 'CLINICAL', staffId: 'doc1',
      start: new Date('2026-12-24T01:30:00Z'), durationMinutes: 30,
      status: 'REQUEST_PENDING', price: 850, sickPet: false,
      triageSummary: null, cancelNote: null, previousStart: null,
    };
    db.prisma.pet = {
      findUnique: jest.fn(async () => ({ id: 'p1', name: 'Biscuit' })),
    };
    db.prisma.service = {
      findUnique: jest.fn(async ({ where }: Row) =>
        where.id === 'sv4'
          ? {
              id: 'sv4', name: 'Full Grooming', durationMinutes: 120,
              priceCentavos: 145000, role: 'GROOMER', active: true,
            }
          : {
              id: 'sv1', name: 'Vet Consultation', durationMinutes: 30,
              priceCentavos: 85000, role: 'VET', active: true,
            }),
    };
    db.prisma.user.findUnique = jest.fn(async ({ where }: Row) => ({
      id: where.id, name: 'Assigned', status: 'ACTIVE',
      clinicalRole: where.id === 'staff1' ? 'GROOMER' : 'VET',
      notificationPrefs: null,
    }));
    db.prisma.appointment = {
      create: jest.fn(async ({ data }: Row) => ({
        ...appt, ...data, id: `a-new-${data.serviceId}`,
      })),
      findUnique: jest.fn(async () => ({ ...appt })),
      findMany: jest.fn(async () => []),
      update: jest.fn(async ({ data }: Row) => {
        Object.assign(appt, data);
        return { ...appt };
      }),
    };
    const service = new AppointmentsService(
      db.prisma as never, db.audit as never, db.notifications,
    );
    return { ...db, service, appt };
  }

  it('clinical create addresses DOCTOR, grooming addresses STAFF_GROOMER', async () => {
    const { service, rows } = makeAppointments();
    await service.create(admin, {
      petId: 'p1', serviceId: 'sv1', staffId: 'doc1',
      start: '2026-12-24T01:30:00Z',
    } as never);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: 'BOOKING', event: 'booking-request',
      recipientRole: 'DOCTOR', href: '/bookings',
      dedupeKey: 'booking:needs-decision:a-new-sv1',
    });
    await service.create(admin, {
      petId: 'p1', serviceId: 'sv4', staffId: 'staff1',
      start: '2026-12-24T03:00:00Z',
    } as never);
    expect(rows[1].recipientRole).toBe('STAFF_GROOMER');
  });

  it('confirm retracts needs-decision; undo retracts confirm + re-emits', async () => {
    const { service, rows, notifications } = makeAppointments();
    await notifications.emit({
      kind: 'BOOKING', title: 'needs', body: 'x', href: '/bookings',
      dedupeKey: 'booking:needs-decision:a1',
      sourceRef: 'appointment:a1', event: 'booking-request',
      recipientRole: 'DOCTOR',
    });
    await service.confirm(doctor, 'a1');
    expect(events(rows)).toEqual(['booking-confirmed']);
    expect(rows[0].actorId).toBe('doc1');
    await service.undoDecision(doctor, 'a1');
    expect(events(rows)).toEqual(['booking-request']);
    expect(rows[0].dedupeKey).toBe('booking:needs-decision:a1');
  });

  it('reschedule emits per target time; undo retracts that row', async () => {
    const { service, rows } = makeAppointments();
    await service.reschedule(doctor, 'a1', '2026-12-25T01:30:00Z');
    expect(events(rows)).toEqual(['booking-rescheduled']);
    await service.undoReschedule(doctor, 'a1');
    expect(rows).toHaveLength(0);
  });
});

describe('triage wiring', () => {
  function makeTriage() {
    const db = makeDb();
    const tc: Row = {
      id: 'tc1', petId: 'p1', summary: 'Limping since yesterday',
      urgency: 'MODERATE', previousUrgency: null, route: 'BOOK',
      reviewStatus: 'NEW', verdict: null, escalationAppointmentId: null,
    };
    db.prisma.triageCase = {
      findUnique: jest.fn(async () => ({ ...tc })),
      update: jest.fn(async ({ data }: Row) => {
        Object.assign(tc, data);
        return { ...tc };
      }),
    };
    db.prisma.appointment = {
      create: jest.fn(async ({ data }: Row) => ({
        id: 'ap-esc-1', ...data,
      })),
      findUnique: jest.fn(async () => ({ id: 'ap-esc-1' })),
      delete: jest.fn(async () => ({})),
    };
    db.prisma.service = {
      findUnique: jest.fn(async () => ({
        id: 'sv1', name: 'Vet Consultation', durationMinutes: 30,
        priceCentavos: 85000, role: 'VET', active: true,
      })),
    };
    const service = new TriageService(
      db.prisma as never, db.audit as never, db.notifications,
    );
    return { ...db, service, tc };
  }

  it('override to HIGH emits urgent triage row; undo retracts + awaiting', async () => {
    const { service, rows } = makeTriage();
    await service.overrideUrgency(doctor, 'tc1', {
      urgency: 'HIGH', note: 'Worse than it looks',
    } as never);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: 'TRIAGE', event: 'triage-override', urgent: true,
      href: '/triage',
    });
    await service.undoVerdict(doctor, 'tc1');
    // Restored urgency is MODERATE, so no awaiting-review row.
    expect(rows).toHaveLength(0);
  });

  it('undo of an urgent case re-emits awaiting-review', async () => {
    const { service, rows, tc } = makeTriage();
    tc.urgency = 'URGENT';
    await service.recordVerdict(doctor, 'tc1', {
      verdict: 'CONFIRMED', note: '',
    } as never);
    expect(events(rows)).toEqual(['triage-verdict']);
    expect(rows[0].urgent).toBe(true);
    await service.undoVerdict(doctor, 'tc1');
    expect(events(rows)).toEqual(['triage-awaiting-review']);
    expect(rows[0].urgent).toBe(true);
  });

  it('escalate to booking also emits the booking needs-decision row', async () => {
    const { service, rows } = makeTriage();
    await service.escalate(doctor, 'tc1', {
      kind: 'booking', note: '',
    } as never);
    expect(events(rows).sort()).toEqual([
      'booking-request', 'triage-escalate-booking',
    ]);
    const booking = rows.find((r) => r.event === 'booking-request');
    expect(booking!.dedupeKey).toBe('booking:needs-decision:ap-esc-1');
    expect(booking!.recipientRole).toBe('DOCTOR');
    await service.undoVerdict(doctor, 'tc1');
    expect(rows).toHaveLength(0);
  });
});

describe('order wiring', () => {
  function makeOrders() {
    const db = makeDb();
    const order: Row = {
      id: 'o1', status: 'PREPARING', pickupCode: 'PC-9102',
      method: 'GCash', previousStatus: null,
      cancelPreviousStatus: null, cancelRestocked: false,
      cancelRefundId: null,
      lines: [{ id: 'l1', orderId: 'o1', productId: 'pr1', qty: 2, unitPriceCentavos: 10000 }],
    };
    const product: Row = { id: 'pr1', name: 'Dog Food', stock: 8 };
    db.prisma.order = {
      findUnique: jest.fn(async () => ({ ...order, lines: order.lines })),
      update: jest.fn(async ({ data }: Row) => {
        Object.assign(order, data);
        return { ...order, lines: order.lines };
      }),
    };
    db.prisma.product = {
      findUnique: jest.fn(async () => ({ ...product })),
      update: jest.fn(async ({ data }: Row) => {
        product.stock = data.stock;
        return { ...product };
      }),
    };
    db.prisma.refund = {
      create: jest.fn(async ({ data }: Row) => ({ id: 'rf1', ...data })),
      findUnique: jest.fn(async () => ({ id: 'rf1' })),
      delete: jest.fn(async () => ({})),
    };
    const service = new OrdersService(
      db.prisma as never, db.audit as never, db.notifications,
    );
    return { ...db, service, order, product };
  }

  it('advance to ready emits pickup-ready; stepBack retracts it', async () => {
    const { service, rows } = makeOrders();
    await service.advance(staff, 'o1');
    expect(events(rows)).toEqual(['order-ready']);
    expect(rows[0].title).toContain('PC-9102');
    await service.stepBack(staff, 'o1');
    expect(events(rows)).toEqual(['order-preparing']);
  });

  it('pickup deduct crossing emits low-stock in the same flow; undo retracts', async () => {
    const { service, rows, order } = makeOrders();
    order.status = 'READY_FOR_PICKUP';
    await service.advance(staff, 'o1'); // stock 8 -> 6 = low
    expect(events(rows).sort()).toEqual(['low-stock', 'order-picked-up']);
    await service.undoPickup(staff, 'o1'); // stock 6 -> 8 = ok, retract low
    expect(events(rows)).toEqual(['order-ready']);
  });

  it('cancel emits cancelled; undo-cancel retracts + emits restored', async () => {
    const { service, rows } = makeOrders();
    await service.cancel(admin, 'o1');
    expect(events(rows)).toEqual(['order-cancelled']);
    await service.undoCancel(admin, 'o1');
    expect(events(rows)).toEqual(['order-restored']);
  });

  it('pickup-ready toggle off suppresses only the ready row', async () => {
    const { service, rows, state } = makeOrders();
    state.settings = {
      notifBookingRequests: true, notifTriageAlerts: true,
      notifPickupReady: false, permissionOverrides: null,
    };
    await service.advance(staff, 'o1');
    expect(rows).toHaveLength(0);
  });
});

describe('inventory wiring', () => {
  it('adjustStock crossing emits; restock back up retracts', async () => {
    const db = makeDb();
    const product: Row = {
      id: 'pr1', name: 'Spot-On', stock: 10, priceCentavos: 50000,
      restricted: false, need: 'Medicine', category: 'vaccines',
      batches: [],
    };
    db.prisma.product = {
      findUnique: jest.fn(async () => ({ ...product })),
      update: jest.fn(async ({ data }: Row) => {
        Object.assign(product, data);
        return { ...product };
      }),
    };
    const service = new InventoryService(
      db.prisma as never, db.audit as never, db.notifications,
    );
    await service.adjustStock(staff, 'pr1', { delta: -5 } as never);
    expect(events(db.rows)).toEqual(['low-stock']);
    await service.adjustStock(staff, 'pr1', { delta: -2 } as never);
    expect(db.rows).toHaveLength(1); // still low, no duplicate
    await service.adjustStock(staff, 'pr1', { delta: 20 } as never);
    expect(db.rows).toHaveLength(0);
  });
});

describe('team / announcement / reminder / inbox wiring', () => {
  it('invite emits pending for admin; revoke retracts', async () => {
    const db = makeDb();
    const user: Row = {
      id: 'u-new', name: 'New Groomer', email: 'new@carepaws.test',
      role: 'STAFF_GROOMER', clinicalRole: 'GROOMER', status: 'INVITED',
      initials: 'NG', photoUrl: null, focus: 'Groomer', years: 0,
      bio: '', contact: 'new@carepaws.test', invitedAt: new Date(),
    };
    db.prisma.user.findUnique = jest.fn(async ({ where }: Row) =>
      where.email ? null : { ...user });
    db.prisma.user.create = jest.fn(async () => ({ ...user }));
    db.prisma.user.delete = jest.fn(async () => ({ ...user }));
    const service = new AdminService(
      db.prisma as never, db.audit as never, db.notifications,
    );
    await service.invite(admin, {
      name: 'New Groomer', email: 'new@carepaws.test',
      accessRole: 'groomer',
    } as never);
    expect(db.rows).toHaveLength(1);
    expect(db.rows[0]).toMatchObject({
      kind: 'TEAM', event: 'invite-pending', actorId: null,
      recipientRole: 'ADMIN', href: '/admin/team',
    });
    await service.revokeInvite(admin, 'u-new');
    expect(db.rows).toHaveLength(0);
  });

  it('leave decide addresses the requester; restore re-pends for admin', async () => {
    const db = makeDb();
    const leave: Row = {
      id: 'lr1', memberId: 'staff1', memberName: 'Miguel Cruz',
      kind: 'LEAVE', startDate: '2026-11-02', endDate: '2026-11-04',
      reason: 'Family trip', status: 'PENDING',
      decidedBy: null, decidedAt: null,
    };
    db.prisma.leaveRequest = {
      findUnique: jest.fn(async () => ({ ...leave })),
      update: jest.fn(async ({ data }: Row) => {
        Object.assign(leave, data);
        return { ...leave };
      }),
    };
    const service = new AdminService(
      db.prisma as never, db.audit as never, db.notifications,
    );
    await service.decideLeave(admin, 'lr1', 'approved');
    expect(db.rows[0]).toMatchObject({
      event: 'leave-decision', recipientUserId: 'staff1', href: '/team',
    });
    expect((await db.notifications.list(staff)).map((n) => n.event))
      .toContain('leave-decision');
    await service.restoreLeave(admin, 'lr1');
    expect(events(db.rows)).toEqual(['leave-pending']);
    expect(db.rows[0]).toMatchObject({
      recipientRole: 'ADMIN', href: '/admin/leave',
    });
  });

  it('announcement send emits to all kinds table; undo retracts', async () => {
    const db = makeDb();
    const a: Row = {
      id: 'an1', title: 'Holiday hours', body: 'Close early',
      audience: 'ALL', status: 'DRAFT', scheduledFor: null,
      sentAt: null, audienceCount: null, createdAt: new Date(),
    };
    db.prisma.announcement = {
      findUnique: jest.fn(async () => ({ ...a })),
      update: jest.fn(async ({ data }: Row) => {
        Object.assign(a, data);
        return { ...a };
      }),
    };
    const service = new AnnouncementsService(
      db.prisma as never, db.audit as never, db.notifications,
    );
    await service.send(doctor, 'an1');
    expect(events(db.rows)).toEqual(['announcement-sent']);
    // Sender suppressed, other roles + admin see it.
    expect((await db.notifications.list(doctor))).toHaveLength(0);
    expect((await db.notifications.list(staff))).toHaveLength(1);
    await service.undoSend(doctor, 'an1');
    expect(db.rows).toHaveLength(0);
  });

  it('reminder send scopes by type; reopen retracts', async () => {
    const db = makeDb();
    const reminder: Row = {
      id: 'r1', petId: 'p1', type: 'GROOMING', label: 'Full Groom follow-up',
      dueAt: '2026-12-27', status: 'PENDING', source: null, sentAt: null,
    };
    db.prisma.reminder = {
      findUnique: jest.fn(async () => ({ ...reminder })),
      update: jest.fn(async ({ data }: Row) => {
        Object.assign(reminder, data);
        return { ...reminder };
      }),
    };
    const service = new RemindersService(
      db.prisma as never, db.audit as never, db.notifications,
    );
    await service.send(staff, 'r1');
    expect(db.rows[0]).toMatchObject({
      kind: 'REMINDER', event: 'reminder-sent', reminderScope: 'GROOMING',
    });
    await service.reopen(staff, 'r1');
    expect(db.rows).toHaveLength(0);
  });

  it('inbox assign addresses assignee; unassign retracts; reply is silent', async () => {
    const db = makeDb();
    const thread: Row = {
      id: 't1', title: 'Grooming slots?', assigneeId: null, unread: true,
    };
    db.prisma.thread = {
      findUnique: jest.fn(async () => ({ ...thread })),
      update: jest.fn(async ({ data }: Row) => {
        Object.assign(thread, data);
        return { ...thread };
      }),
    };
    db.prisma.threadMessage = {
      create: jest.fn(async ({ data }: Row) => ({ id: 'm1', ...data })),
    };
    db.prisma.user.findUnique = jest.fn(async () => ({
      id: 'staff2', name: 'Ana Reyes', status: 'ACTIVE',
      clinicalRole: 'VET_ASSISTANT',
    }));
    const service = new InboxService(
      db.prisma as never, db.audit as never, db.notifications,
    );
    await service.assign(admin, 't1', { staffId: 'staff2' } as never);
    expect(db.rows[0]).toMatchObject({
      kind: 'INBOX', event: 'thread-assigned', recipientUserId: 'staff2',
    });
    await service.sendReply(staff2, 't1', { text: 'Yes!' } as never);
    expect(db.rows).toHaveLength(1); // outbound reply generates nothing
    await service.unassign(admin, 't1');
    expect(db.rows).toHaveLength(0);
  });
});
