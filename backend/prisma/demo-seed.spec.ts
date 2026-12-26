/**
 * Demo seed tests with an in-memory fake Prisma: proves coverage of
 * every hydrated collection and idempotency (second run creates no
 * new rows) without a live database. A real-Postgres run is not
 * available in this environment (no postgres/docker; the schema's
 * scalar lists + Json also rule out SQLite), so upsert-shape here +
 * prisma validate is the local evidence; Render's migrate+seed on
 * deploy is the live proof.
 */
import {
  manilaToday,
  resolveDate,
  resolveDateTime,
  resolveText,
  seedDemoData,
} from './demo-seed';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

function makeFakePrisma() {
  const stores = new Map<string, Map<string, Row>>();
  const store = (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    return stores.get(name) as Map<string, Row>;
  };
  const delegate = (name: string) => ({
    upsert: async ({ where, update, create }: Row) => {
      const key = JSON.stringify(where);
      const existing = store(name).get(key);
      if (existing) {
        Object.assign(existing, update);
        return existing;
      }
      const { lines, ...rest } = create;
      const row = { ...rest };
      store(name).set(key, row);
      if (lines?.create) {
        for (const line of lines.create) {
          store(`${name}Line`).set(line.id, { ...line });
        }
      }
      return row;
    },
    findUnique: async ({ where }: Row) =>
      [...store(name).values()].find((r) => r.id === where.id) ?? null,
    findFirst: async ({ where }: Row) =>
      [...store(name).values()].find((r) =>
        Object.entries(where).every(([k, v]) => r[k] === v),
      ) ?? null,
    create: async ({ data }: Row) => {
      store(name).set(JSON.stringify({ id: data.id }), { ...data });
      return data;
    },
    update: async ({ where, data }: Row) => {
      const row = [...store(name).values()].find((r) => r.id === where.id);
      if (row) Object.assign(row, data);
      return row;
    },
  });
  const names = [
    'user', 'client', 'pet', 'visitNote', 'vaccination', 'labResult',
    'prescription', 'weightEntry', 'allergyFlag', 'timelineEntry',
    'appointment', 'waitingEntry', 'waitlistEntry', 'staffAvailability',
    'recurringRule', 'reminder', 'triageCase', 'thread', 'threadMessage',
    'product', 'productBatch', 'supplier', 'supplierProduct',
    'purchaseOrder', 'order', 'refund', 'invoice', 'clinicSettings',
    'announcement', 'clinicNotification', 'messageTemplate',
    'leaveRequest', 'feedback', 'branch', 'auditEntry',
  ];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const prisma: any = {};
  for (const name of names) prisma[name] = delegate(name);
  return { prisma, stores };
}

const users = {
  admin: { id: 'u-admin', email: 'joanne@carepaws.test', name: 'Joanne', role: 'ADMIN' },
  doctor: { id: 'u-doctor', email: 'rafael.alvarez@carepaws.test', name: 'Dr. Rafael Alvarez', role: 'DOCTOR' },
  staff: { id: 'u-staff', email: 'miguel.cruz@carepaws.test', name: 'Miguel Cruz', role: 'STAFF_GROOMER' },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
} as any;

describe('demo seed date tokens', () => {
  it('computes Manila today across the UTC boundary', () => {
    expect(manilaToday(new Date('2026-12-27T16:30:00Z'))).toBe('2026-12-28');
    expect(manilaToday(new Date('2026-12-27T02:00:00Z'))).toBe('2026-12-27');
  });
  it('resolves relative dates, datetimes and month prose', () => {
    expect(resolveDate('@D+3', '2026-12-27')).toBe('2026-12-30');
    expect(resolveDate('@D-2', '2026-12-27')).toBe('2026-12-25');
    expect(resolveDateTime('@D+0T09:30:00', '2026-12-27').toISOString())
      .toBe('2026-12-27T01:30:00.000Z');
    expect(resolveText('since @M-7.', '2026-12-27')).toBe('since May 2026.');
  });
});

describe('seedDemoData', () => {
  const now = new Date('2026-12-27T02:00:00Z'); // 10:00 Manila, Dec 27

  it('populates every hydrated collection', async () => {
    const { prisma, stores } = makeFakePrisma();
    // Pre-existing seed accounts (created by seed.ts in real runs).
    for (const u of [users.admin, users.doctor, users.staff]) {
      stores.set('user', stores.get('user') ?? new Map());
      stores.get('user')?.set(JSON.stringify({ email: u.email }), { ...u });
    }
    const counts = await seedDemoData(prisma, users, now);
    expect(counts).toMatchObject({
      clients: 6, pets: 6, appointments: 18, waitingEntries: 3,
      waitlist: 2, availability: 3, recurringRules: 3, reminders: 4,
      triageCases: 12, threads: 2, threadMessages: 5, products: 14,
      productBatches: 7, suppliers: 4, purchaseOrders: 3, orders: 7,
      refunds: 2, invoices: 12, announcements: 3, notifications: 10,
      messageTemplates: 5, leaveRequests: 4, feedback: 7, branches: 2,
      auditEntries: 20, clinicSettings: 1,
    });
    expect(counts.visitNotes).toBeGreaterThanOrEqual(13);
    expect(counts.vaccinations).toBeGreaterThanOrEqual(14);
    expect(counts.labResults).toBeGreaterThanOrEqual(7);
    expect(counts.prescriptions).toBe(6);
    expect(counts.weightEntries).toBeGreaterThanOrEqual(21);
    expect(counts.allergyFlags).toBe(2);
    expect(counts.timelineEntries).toBeGreaterThanOrEqual(13);

    const apptStatuses = new Set(
      [...(stores.get('appointment')?.values() ?? [])].map((a) => a.status),
    );
    expect(apptStatuses).toEqual(new Set([
      'CONFIRMED', 'REQUEST_PENDING', 'BOOKED', 'BEING_GROOMED',
      'READY_FOR_PICKUP', 'COMPLETED', 'CANCELLED',
    ]));
    const orderStatuses = new Set(
      [...(stores.get('order')?.values() ?? [])].map((o) => o.status),
    );
    expect(orderStatuses.size).toBe(6);

    // Ana the groomer exists but cannot sign in (INVITED).
    const ana = [...(stores.get('user')?.values() ?? [])]
      .find((u) => u.email === 'ana.reyes@carepaws.test');
    expect(ana).toMatchObject({ status: 'INVITED', clinicalRole: 'GROOMER' });

    // Today's confirmed appointment lands on Manila today.
    const todayAppt = [...(stores.get('appointment')?.values() ?? [])]
      .find((a) => a.id === 'seed-ap-conf-1');
    expect(manilaToday(todayAppt?.start as Date)).toBe('2026-12-27');
  });

  it('is idempotent: a second run creates no new rows', async () => {
    const { prisma, stores } = makeFakePrisma();
    for (const u of [users.admin, users.doctor, users.staff]) {
      stores.set('user', stores.get('user') ?? new Map());
      stores.get('user')?.set(JSON.stringify({ email: u.email }), { ...u });
    }
    const first = await seedDemoData(prisma, users, now);
    const sizesAfterFirst = Object.fromEntries(
      [...stores.entries()].map(([k, v]) => [k, v.size]),
    );
    const second = await seedDemoData(prisma, users, now);
    const sizesAfterSecond = Object.fromEntries(
      [...stores.entries()].map(([k, v]) => [k, v.size]),
    );
    expect(sizesAfterSecond).toEqual(sizesAfterFirst);
    expect(second).toEqual(first);
  });

  it('refreshes demo dates on re-seed without resetting status edits', async () => {
    const { prisma, stores } = makeFakePrisma();
    for (const u of [users.admin, users.doctor, users.staff]) {
      stores.set('user', stores.get('user') ?? new Map());
      stores.get('user')?.set(JSON.stringify({ email: u.email }), { ...u });
    }
    await seedDemoData(prisma, users, now);
    const appt = [...(stores.get('appointment')?.values() ?? [])]
      .find((a) => a.id === 'seed-ap-conf-1') as Row;
    appt.status = 'COMPLETED'; // simulate a user edit between deploys
    const later = new Date('2027-01-10T02:00:00Z');
    await seedDemoData(prisma, users, later);
    expect(appt.status).toBe('COMPLETED');
    expect(manilaToday(appt.start as Date)).toBe('2027-01-10');
  });
});
