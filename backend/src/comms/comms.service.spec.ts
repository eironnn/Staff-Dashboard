import { ForbiddenException } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { AnnouncementsService } from './announcements.service';
import { NotificationsService } from './notifications.service';
import { TemplatesService } from './templates.service';

const admin: AuthenticatedUser = {
  id: 'admin1', email: 'joanne@carepaws.test', name: 'Joanne',
  role: 'ADMIN', clinicalRole: null, status: 'ACTIVE',
};
const doctor: AuthenticatedUser = {
  id: 'doc1', email: 'rafael@carepaws.test', name: 'Dr. Rafael Alvarez',
  role: 'DOCTOR', clinicalRole: 'VET', status: 'ACTIVE',
};
const staff: AuthenticatedUser = {
  id: 'staff1', email: 'miguel@carepaws.test', name: 'Miguel Cruz',
  role: 'STAFF_GROOMER', clinicalRole: 'VET_ASSISTANT', status: 'ACTIVE',
};

const audit = () => ({ record: jest.fn().mockResolvedValue(undefined) });
const notifications = () => ({
  emit: jest.fn().mockResolvedValue(null),
  emitSafe: jest.fn().mockResolvedValue(undefined),
  retract: jest.fn().mockResolvedValue(0),
  retractSafe: jest.fn().mockResolvedValue(undefined),
  checkStockCrossing: jest.fn().mockResolvedValue(undefined),
  checkStockCrossingSafe: jest.fn().mockResolvedValue(undefined),
});

function announcement(over: Record<string, unknown> = {}) {
  return {
    id: 'an1', title: 'Holiday hours', body: 'Close early Friday.',
    audience: 'ALL', status: 'DRAFT', scheduledFor: null, sentAt: null,
    audienceCount: null, createdAt: new Date(), updatedAt: new Date(),
    ...over,
  };
}

describe('announcements lifecycle', () => {
  function make() {
    const prisma = {
      announcement: {
        findMany: jest.fn().mockResolvedValue([announcement()]),
        findUnique: jest.fn().mockResolvedValue(announcement()),
        create: jest.fn().mockImplementation(({ data }) =>
          Promise.resolve(announcement({ id: 'an-new', ...data }))),
        update: jest.fn().mockImplementation(({ where, data }) =>
          Promise.resolve(announcement({ id: where.id, ...data }))),
        delete: jest.fn().mockResolvedValue(announcement()),
      },
    };
    return {
      service: new AnnouncementsService(prisma as never, audit() as never, notifications() as never),
      prisma,
    };
  }

  it('all roles can draft (full composer)', async () => {
    const { service } = make();
    for (const actor of [admin, doctor, staff]) {
      const a = await service.saveDraft(actor, {
        title: 'Hi', body: 'Body', audience: 'all',
      });
      expect(a.status).toBe('draft');
      expect(a.audience).toBe('all');
    }
  });

  it('validates title/body and schedules with normalized time', async () => {
    const { service, prisma } = make();
    await expect(service.saveDraft(admin, {
      title: ' ', body: 'x', audience: 'all',
    })).rejects.toThrow('Give the announcement a title.');
    const scheduled = await service.schedule(
      staff, 'an1', '2026-12-24T08:00',
    );
    expect(scheduled.status).toBe('scheduled');
    expect(scheduled.scheduledFor).toBe('2026-12-24T08:00:00');
    await expect(service.schedule(admin, 'an1', 'tomorrow'))
      .rejects.toThrow('Pick a date and time to schedule.');
    expect(prisma.announcement.update).toHaveBeenCalled();
  });

  it('send sets audienceCount, undo-send returns to draft, sent cannot delete', async () => {
    const { service, prisma } = make();
    const sent = await service.send(doctor, 'an1');
    expect(sent.status).toBe('sent');
    expect(sent.audienceCount).toBe(1284);

    prisma.announcement.findUnique.mockResolvedValue(
      announcement({ status: 'SENT', sentAt: new Date() }),
    );
    const undone = await service.undoSend(doctor, 'an1');
    expect(undone.status).toBe('draft');
    await expect(service.delete(admin, 'an1'))
      .rejects.toThrow('Sent announcements stay in the record.');
    await expect(service.send(admin, 'an1'))
      .rejects.toThrow('already sent');
  });

  it('delete + restore round-trip, duplicate restore refused', async () => {
    const { service, prisma } = make();
    const deleted = await service.delete(staff, 'an1');
    expect(deleted.id).toBe('an1');
    prisma.announcement.findUnique.mockResolvedValue(null);
    const restored = await service.restore(staff, {
      id: 'an1', title: 'Holiday hours', body: 'Close early Friday.',
      audience: 'all', status: 'draft',
    });
    expect(restored.id).toBe('an1');
    prisma.announcement.findUnique.mockResolvedValue(announcement());
    await expect(service.restore(staff, {
      id: 'an1', title: 'x', body: 'y', audience: 'all', status: 'draft',
    })).rejects.toThrow('already back');
  });
});

function notification(over: Record<string, unknown> = {}) {
  return {
    id: 'n1', kind: 'BOOKING', title: 'Booking', body: 'Biscuit',
    at: new Date('2026-10-18T09:12:00Z'), read: false, href: '/bookings',
    urgent: null, reminderScope: null, createdAt: new Date(),
    ...over,
  };
}

describe('notifications scoping + prefs', () => {
  function make() {
    const rows = [
      notification(),
      notification({
        id: 'n2', kind: 'TRIAGE', urgent: true, href: '/triage',
        at: new Date('2026-10-18T09:40:00Z'),
      }),
      notification({
        id: 'n3', kind: 'TRIAGE', urgent: false, href: '/triage',
        at: new Date('2026-10-18T08:05:00Z'),
      }),
      notification({
        id: 'n5', kind: 'ORDER', href: '/orders', read: true,
        at: new Date('2026-10-17T16:20:00Z'),
      }),
      notification({
        id: 'n7', kind: 'REMINDER', reminderScope: 'CLINICAL',
        href: '/reminders', at: new Date('2026-10-17T09:00:00Z'),
      }),
      notification({
        id: 'n8', kind: 'REMINDER', reminderScope: 'GROOMING',
        href: '/reminders', read: true,
        at: new Date('2026-10-17T09:30:00Z'),
      }),
      notification({
        id: 'n10', kind: 'TEAM', href: '/admin/team',
        at: new Date('2026-10-16T10:00:00Z'),
      }),
    ];
    const prisma = {
      clinicNotification: {
        findMany: jest.fn().mockImplementation((args?: {
          where?: { id: { in: string[] } };
        }) => Promise.resolve(
          args?.where
            ? rows.filter((r) => args.where!.id.in.includes(r.id))
            : [...rows].sort((a, b) => b.at.getTime() - a.at.getTime()),
        )),
        findUnique: jest.fn().mockImplementation(({ where }) =>
          Promise.resolve(rows.find((r) => r.id === where.id) ?? null)),
        update: jest.fn().mockImplementation(({ where, data }) =>
          Promise.resolve({
            ...rows.find((r) => r.id === where.id), ...data,
          })),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      user: {
        findUnique: jest.fn().mockResolvedValue({ notificationPrefs: null }),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    return {
      service: new NotificationsService(prisma as never, audit() as never),
      prisma, rows,
    };
  }

  it('role scoping: doctor sees booking+urgent triage+clinical reminder', async () => {
    const { service } = make();
    const ids = (await service.list(doctor)).map((n) => n.id);
    expect(ids).toEqual(['n2', 'n1', 'n7']);
  });

  it('role scoping: staff sees order+grooming reminder, not team/triage', async () => {
    const { service } = make();
    const ids = (await service.list(staff)).map((n) => n.id);
    expect(ids).toEqual(['n5', 'n8']);
  });

  it('admin sees everything; unread count derives from visible list', async () => {
    const { service } = make();
    expect((await service.list(admin)).length).toBe(7);
    expect(await service.unreadCount(doctor)).toEqual({ count: 3 });
  });

  it('mark read denied for another role scope', async () => {
    const { service } = make();
    await expect(service.markRead(staff, 'n1'))
      .rejects.toBeInstanceOf(ForbiddenException);
    const read = await service.markRead(doctor, 'n1');
    expect(read.read).toBe(true);
  });

  it('prefs filter the list; update/reset/restore round-trip', async () => {
    const { service, prisma } = make();
    prisma.user.findUnique.mockResolvedValue({
      notificationPrefs: { booking: false },
    });
    expect((await service.list(doctor)).map((n) => n.id))
      .toEqual(['n2', 'n7']);

    prisma.user.findUnique.mockResolvedValue({ notificationPrefs: null });
    const updated = await service.updatePref(doctor, 'triage', false);
    expect(updated.triage).toBe(false);
    expect(prisma.user.update).toHaveBeenCalled();
    await expect(service.updatePref(doctor, 'nope', true))
      .rejects.toThrow('Unknown notification type');

    const reset = await service.resetPrefs(doctor);
    expect(Object.values(reset).every(Boolean)).toBe(true);
    await expect(service.restorePrefs(doctor, { booking: true }))
      .rejects.toThrow('Invalid preference for triage');
  });
});

describe('message templates', () => {
  function make() {
    const template = {
      id: 'mt1', name: 'Appointment reminder', channel: 'BOTH',
      category: 'Appointments',
      body: 'Hi {{ownerName}}! {{petName}} on {{date}}.',
      createdAt: new Date(), updatedAt: new Date(),
    };
    const prisma = {
      messageTemplate: {
        findMany: jest.fn().mockResolvedValue([template]),
        findUnique: jest.fn().mockResolvedValue(template),
        create: jest.fn().mockImplementation(({ data }) =>
          Promise.resolve({ ...template, id: data.id ?? 'mt-new', ...data })),
        update: jest.fn().mockImplementation(({ data }) =>
          Promise.resolve({ ...template, ...data })),
        delete: jest.fn().mockResolvedValue(template),
      },
    };
    return {
      service: new TemplatesService(prisma as never, audit() as never),
      prisma,
    };
  }

  it('create validates name/body/{{petName}}/channel with frontend messages', async () => {
    const { service } = make();
    await expect(service.create(staff, {
      name: ' ', channel: 'SMS', body: '{{petName}}',
    })).resolves.toEqual({ ok: false, error: 'Enter a template name.' });
    await expect(service.create(staff, {
      name: 'X', channel: 'SMS', body: 'no placeholder',
    })).resolves.toEqual({
      ok: false,
      error: 'Include the {{petName}} placeholder in the body.',
    });
    const created = await service.create(staff, {
      name: 'Recall', channel: 'Push', body: '{{petName}} is due.',
    });
    expect(created.ok).toBe(true);
    if (created.ok) expect(created.template.channel).toBe('Push');
  });

  it('update/delete/restore with duplicate guard', async () => {
    const { service, prisma } = make();
    const updated = await service.update(doctor, 'mt1', { category: '  ' });
    expect(updated.ok && updated.template.category).toBe('General');
    const deleted = await service.delete(doctor, 'mt1');
    expect(deleted.ok).toBe(true);
    await expect(service.restore(doctor, {
      id: 'mt1', name: 'Appointment reminder', channel: 'Both',
      body: '{{petName}}',
    })).resolves.toEqual({
      ok: false, error: 'That template is already there.',
    });
    prisma.messageTemplate.findUnique.mockResolvedValue(null);
    await expect(service.delete(doctor, 'mt1')).resolves.toEqual({
      ok: false, error: 'Unknown template mt1.',
    });
  });
});

describe('Slice C: announcement channel + awaiting-pickup audience', () => {
  function make() {
    const prisma = {
      announcement: {
        findMany: jest.fn().mockResolvedValue([]),
        findUnique: jest.fn(),
        create: jest.fn().mockImplementation(({ data }) =>
          Promise.resolve(announcement({ id: 'an-new', ...data }))),
        update: jest.fn().mockImplementation(async ({ where, data }) => {
          const found = await prisma.announcement.findUnique({
            where: { id: where.id },
          });
          return announcement({ ...found, id: where.id, ...data });
        }),
        delete: jest.fn().mockResolvedValue({}),
      },
      order: {
        findMany: jest.fn().mockResolvedValue([
          { clientId: 'o1' }, { clientId: 'o2' },
        ]),
      },
      appointment: { findMany: jest.fn().mockResolvedValue([]) },
      client: { count: jest.fn().mockResolvedValue(42) },
    };
    const auditSvc = audit();
    return {
      service: new AnnouncementsService(
        prisma as never, auditSvc as never, notifications() as never,
      ),
      prisma, audit: auditSvc,
    };
  }

  it('draft records channel + awaiting-pickup audience', async () => {
    const { service, prisma } = make();
    const a = await service.saveDraft(staff, {
      title: 'Pickup ready', body: 'Your order is ready.',
      audience: 'awaiting-pickup', channel: 'sms',
    });
    expect(a).toMatchObject({ audience: 'awaiting-pickup', channel: 'sms' });
    expect(prisma.announcement.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        audience: 'AWAITING_PICKUP', channel: 'SMS',
      }),
    });
    // Default channel is in-app.
    const b = await service.saveDraft(staff, {
      title: 'Hi', body: 'Body', audience: 'all',
    });
    expect(b.channel).toBe('in-app');
  });

  it('audienceCount resolves awaiting-pickup from ready orders', async () => {
    const { service, prisma } = make();
    await expect(service.audienceCount('awaiting-pickup')).resolves.toEqual({
      audience: 'awaiting-pickup', count: 2,
    });
    expect(prisma.order.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { status: 'READY_FOR_PICKUP', clientId: { not: null } },
        distinct: ['clientId'],
      }),
    );
    await expect(service.audienceCount('all')).resolves.toEqual({
      audience: 'all', count: 42,
    });
  });

  it('send stamps the resolved count and labels non-in-app honestly', async () => {
    const { service, prisma, audit } = make();
    prisma.announcement.findUnique.mockResolvedValue(announcement({
      audience: 'AWAITING_PICKUP', channel: 'SMS',
    }));
    const sent = await service.send(admin, 'an1');
    expect(sent).toMatchObject({
      status: 'sent', audience: 'awaiting-pickup', channel: 'sms',
      audienceCount: 2,
    });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'Sent announcement',
        detail: expect.stringContaining(
          'Recorded in-app; SMS delivery provider not connected.',
        ),
      }),
    );
  });
});
