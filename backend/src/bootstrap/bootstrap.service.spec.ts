import { ForbiddenException } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { BootstrapService } from './bootstrap.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

function makeService() {
  const list = (rows: unknown[] = []) => jest.fn(async () => rows);
  const deps: Record<string, any> = {
    prisma: {
      clinicSettings: { findUnique: jest.fn(async () => null) },
    },
    staff: {
      list: list([
        { id: 'sa1', role: 'SUPER_ADMIN' },
        { id: 'admin1', role: 'ADMIN' },
        { id: 'doc1', role: 'DOCTOR' },
      ]),
      getWeeklyHours: jest.fn(async (id: string) => ({
        staffId: id,
        days: [],
      })),
    },
    pets: {
      list: list([{ id: 'pet1' }]),
      record: jest.fn(async (id: string) => ({ id, visits: [] })),
    },
    appointments: {
      list: list(),
      queue: list(),
      waitlist: list(),
      recurringRules: list(),
    },
    clients: { list: list() },
    reminders: { list: list() },
    triage: {
      list: jest.fn(async (actor: AuthenticatedUser) => {
        if (actor.role === 'STAFF_GROOMER')
          throw new ForbiddenException('no');
        return [{ id: 't1' }];
      }),
    },
    inbox: {
      list: list([{ id: 'th1' }]),
      get: jest.fn(async (id: string) => ({ id, messages: [] })),
    },
    inventory: {
      listProducts: list(),
      listBatches: list(),
      listSuppliers: list(),
      listPurchaseOrders: list(),
    },
    orders: { list: list() },
    billing: {
      listInvoices: jest.fn(async (actor: AuthenticatedUser) => {
        if (actor.role === 'STAFF_GROOMER')
          throw new ForbiddenException('no');
        return [{ id: 'inv1' }];
      }),
      listRefunds: list(),
      getDayClose: jest.fn(async () => null),
      listPromoCodes: list(),
    },
    announcements: { list: list() },
    notifications: {
      list: list(),
      getPrefs: jest.fn(async () => ({})),
    },
    templates: { list: list() },
    admin: {
      // Scoped leave: admin (seeAll) gets all, staff only their own.
      listLeaveFor: jest.fn(async (_actor: unknown, seeAll: boolean) =>
        seeAll ? [{ id: 'lv1' }] : [],
      ),
      listBranches: list(),
      listFeedback: jest.fn(async () => ({ feedback: [], summary: {} })),
      listAudit: jest.fn(async () => ({ entries: [] })),
      getPermissions: jest.fn(async () => ({ overrides: {} })),
    },
    settings: {
      get: jest.fn(async () => ({ clinic: {} })),
      getOwnProfile: jest.fn(async () => ({ name: 'X' })),
    },
    services: { list: list([{ id: 'sv1' }]) },
  };
  const svc = new BootstrapService(
    deps.prisma,
    deps.staff,
    deps.pets,
    deps.appointments,
    deps.clients,
    deps.reminders,
    deps.triage,
    deps.inbox,
    deps.inventory,
    deps.orders,
    deps.billing,
    deps.announcements,
    deps.notifications,
    deps.templates,
    deps.admin,
    deps.settings,
    deps.services,
  );
  return { svc, deps };
}

const actor = (role: AuthenticatedUser['role']): AuthenticatedUser => ({
  id: 'u1',
  email: 'u@carepaws.test',
  name: 'U',
  role,
  clinicalRole: null,
  status: 'ACTIVE',
});

describe('BootstrapService', () => {
  it('aggregates every collection plus former per-item fan-outs', async () => {
    const { svc } = makeService();
    const out = await svc.bootstrap(actor('ADMIN'));
    expect(out.staff).toHaveLength(3);
    expect(out.petRecords).toEqual([{ id: 'pet1', visits: [] }]);
    expect(out.threadDetails).toEqual([{ id: 'th1', messages: [] }]);
    // Availability only for clinical staff (admin + super admin excluded).
    expect(out.availability).toEqual([{ staffId: 'doc1', days: [] }]);
    expect(out.triage).toHaveLength(1);
    expect(out.invoices).toHaveLength(1);
    expect(out.leaveRequests).toHaveLength(1);
    expect(out.permissions).toEqual({ overrides: {} });
    expect(out.services).toHaveLength(1);
  });

  it('super admin gets every gated collection', async () => {
    const { svc, deps } = makeService();
    const out = await svc.bootstrap(actor('SUPER_ADMIN'));
    expect(out.availability).toEqual([{ staffId: 'doc1', days: [] }]);
    expect(out.triage).toHaveLength(1);
    expect(out.invoices).toHaveLength(1);
    expect(out.leaveRequests).toHaveLength(1);
    expect(out.feedback).toEqual({ feedback: [], summary: {} });
    expect(out.audit).toEqual({ entries: [] });
    expect(out.permissions).toEqual({ overrides: {} });
    expect(deps.admin.listLeaveFor).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'SUPER_ADMIN' }), true,
    );
  });

  it('staff role gets empty gated collections (403 parity)', async () => {
    const { svc, deps } = makeService();
    const out = await svc.bootstrap(actor('STAFF_GROOMER'));
    expect(out.triage).toEqual([]);
    expect(out.invoices).toEqual([]);
    expect(out.leaveRequests).toEqual([]);
    expect(out.feedback).toEqual([]);
    expect(out.audit).toEqual([]);
    expect(out.permissions).toBeNull();
    // Leave is scoped to the staff member's own requests, never all.
    expect(deps.admin.listLeaveFor).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'STAFF_GROOMER' }), false,
    );
    // Gated services are not even called for the staff role.
    expect(deps.admin.listAudit).not.toHaveBeenCalled();
  });
});
