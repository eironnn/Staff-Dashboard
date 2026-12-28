import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { InboxService } from './inbox.service';

const doctor: AuthenticatedUser = {
  id: 'doc1', email: 'rafael.alvarez@carepaws.test',
  name: 'Dr. Rafael Alvarez', role: 'DOCTOR', clinicalRole: 'VET',
  status: 'ACTIVE',
};
const admin: AuthenticatedUser = {
  id: 'admin1', email: 'joanne@carepaws.test', name: 'Joanne',
  role: 'ADMIN', clinicalRole: null, status: 'ACTIVE',
};
const superAdmin: AuthenticatedUser = {
  id: 'sa1', email: 'super@carepaws.test', name: 'Super Admin',
  role: 'SUPER_ADMIN', clinicalRole: null, status: 'ACTIVE',
};
const staff: AuthenticatedUser = {
  id: 'staff1', email: 'miguel.cruz@carepaws.test', name: 'Miguel Cruz',
  role: 'STAFF_GROOMER', clinicalRole: 'VET_ASSISTANT', status: 'ACTIVE',
};
const groomer: AuthenticatedUser = {
  id: 'groom1', email: 'ana.reyes@carepaws.test', name: 'Ana Reyes',
  role: 'STAFF_GROOMER', clinicalRole: 'GROOMER', status: 'ACTIVE',
};

function thread(overrides: Record<string, unknown> = {}) {
  return {
    id: 'th1', title: 'Clinic team', subtitle: 'Miguel, Ana and Dr. Alvarez',
    badge: 'Usually replies in ~10 min', unread: true, petId: null,
    assigneeId: null,
    createdAt: new Date('2026-12-20T00:00:00Z'),
    updatedAt: new Date('2026-12-20T00:00:00Z'),
    ...overrides,
  };
}

function message(overrides: Record<string, unknown> = {}) {
  return {
    id: 'm1', threadId: 'th1', author: 'VET_ASSISTANT', authorUserId: null,
    text: 'Hi, quick question', at: new Date('2026-12-20T01:00:00Z'),
    kind: 'TEXT', petId: null, sentByMe: true,
    createdAt: new Date('2026-12-20T01:00:00Z'),
    ...overrides,
  };
}

function makeService() {
  const prisma = {
    thread: {
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockImplementation(({ data }) =>
        Promise.resolve({ id: 'th-new', badge: null, createdAt: new Date(), ...data })),
      delete: jest.fn().mockResolvedValue({}),
      update: jest.fn().mockImplementation(({ where, data }) =>
        Promise.resolve({ ...thread(), id: where.id, ...data })),
    },
    threadMessage: {
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(2),
      create: jest.fn().mockImplementation(({ data }) =>
        Promise.resolve({ id: data.id ?? 'm-new', at: new Date(), ...data })),
      delete: jest.fn().mockResolvedValue({}),
    },
    user: { findUnique: jest.fn() },
    pet: { findUnique: jest.fn().mockResolvedValue({ id: 'p1', name: 'Biscuit', ownerId: 'o1' }) },
    client: {
      findUnique: jest.fn().mockResolvedValue({ id: 'o1', name: 'Maria Santos' }),
    },
  };
  const withTx = {
    ...prisma,
    $transaction: jest.fn(async (cb: (tx: unknown) => unknown) => cb(prisma)),
  };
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
    service: new InboxService(withTx as never, audit as never, notifications() as never),
    prisma, audit,
  };
}

describe('inbox', () => {
  it('list derives lastMessage from the newest message, seed order kept', async () => {
    const { service, prisma } = makeService();
    prisma.thread.findMany.mockResolvedValue([
      { ...thread(), messages: [message({ id: 'm4' })] },
      { ...thread({ id: 'th2', title: 'CarePaws AI' }), messages: [] },
    ]);
    const result = (await service.list()) as Array<Record<string, unknown>>;
    expect(result.map((t) => t.id)).toEqual(['th1', 'th2']);
    expect((result[0].lastMessage as { id: string }).id).toBe('m4');
    expect(result[1].lastMessage).toBeNull();
    expect(result[0].messages).toBeUndefined();
  });

  it('detail returns messages oldest-first with lastMessage', async () => {
    const { service, prisma } = makeService();
    prisma.thread.findUnique.mockResolvedValue({
      ...thread(),
      messages: [message({ id: 'm1' }), message({ id: 'm2', sentByMe: false })],
    });
    const result = (await service.get('th1')) as Record<string, unknown>;
    expect((result.messages as Array<{ id: string }>).map((m) => m.id)).toEqual(['m1', 'm2']);
    expect((result.lastMessage as { id: string }).id).toBe('m2');
    prisma.thread.findUnique.mockResolvedValue(null);
    await expect(service.get('nope')).rejects.toThrow('Unknown thread nope');
  });

  it('sendReply derives author from clinical role and marks read', async () => {
    const { service, prisma, audit } = makeService();
    prisma.thread.findUnique.mockResolvedValue(thread());
    const byDoctor = await service.sendReply(doctor, 'th1', { text: '  On it.  ' });
    expect(byDoctor.author).toBe('VET');
    expect(byDoctor.authorUserId).toBe('doc1');
    expect(byDoctor.text).toBe('On it.');
    expect(byDoctor.sentByMe).toBe(false);
    expect(prisma.thread.update).toHaveBeenCalledWith({
      where: { id: 'th1' }, data: { unread: false },
    });
    expect(audit.record).toHaveBeenCalled();

    const byGroomer = await service.sendReply(groomer, 'th1', { text: 'Walk-ins welcome.' });
    expect(byGroomer.author).toBe('GROOMER');
    const byStaff = await service.sendReply(staff, 'th1', { text: 'Checking.' });
    expect(byStaff.author).toBe('VET_ASSISTANT');
    const byAdmin = await service.sendReply(admin, 'th1', { text: 'Team note.' });
    expect(byAdmin.author).toBe('VET_ASSISTANT');
    expect(byAdmin.authorUserId).toBe('admin1');
  });

  it('sendReply rejects blank text and unknown thread', async () => {
    const { service, prisma } = makeService();
    prisma.thread.findUnique.mockResolvedValue(thread());
    await expect(service.sendReply(staff, 'th1', { text: '   ' })).rejects.toThrow(
      'Enter a reply.',
    );
    prisma.thread.findUnique.mockResolvedValue(null);
    await expect(service.sendReply(staff, 'nope', { text: 'hi' })).rejects.toThrow(
      'Unknown thread nope',
    );
  });

  it('deleteReply returns snapshot; only-message and gone replies refused', async () => {
    const { service, prisma } = makeService();
    prisma.thread.findUnique.mockResolvedValue(thread());
    prisma.threadMessage.findUnique.mockResolvedValue(
      message({ id: 'm9', sentByMe: false }),
    );
    const removed = await service.deleteReply(staff, 'th1', 'm9');
    expect(removed.message.id).toBe('m9');
    expect(prisma.threadMessage.delete).toHaveBeenCalledWith({ where: { id: 'm9' } });

    prisma.threadMessage.count.mockResolvedValue(0);
    await expect(service.deleteReply(staff, 'th1', 'm9')).rejects.toThrow(
      'Cannot delete the only message in a thread.',
    );
    prisma.threadMessage.findUnique.mockResolvedValue(null);
    await expect(service.deleteReply(staff, 'th1', 'gone')).rejects.toThrow(
      'That reply is already gone.',
    );
  });

  it('restoreReply re-inserts exactly; duplicate refused', async () => {
    const { service, prisma } = makeService();
    prisma.thread.findUnique.mockResolvedValue(thread());
    prisma.threadMessage.findUnique.mockResolvedValue(null);
    const restored = await service.restoreReply(staff, 'th1', {
      id: 'm9', author: 'VET', text: 'Restored', at: '2026-12-20T02:00:00Z',
      kind: 'TEXT', sentByMe: false,
    });
    expect(restored.message.id).toBe('m9');
    expect(restored.message.at).toEqual(new Date('2026-12-20T02:00:00Z'));
    prisma.threadMessage.findUnique.mockResolvedValue(message({ id: 'm9' }));
    await expect(
      service.restoreReply(staff, 'th1', {
        id: 'm9', author: 'VET', text: 'x', at: '2026-12-20T02:00:00Z',
        kind: 'TEXT', sentByMe: false,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('assign validates active clinical assignee and returns previous', async () => {
    const { service, prisma } = makeService();
    prisma.thread.findUnique.mockResolvedValue(thread({ assigneeId: 'staff1' }));
    prisma.user.findUnique.mockResolvedValue({
      id: 'doc1', name: 'Dr. Rafael Alvarez', status: 'ACTIVE', clinicalRole: 'VET',
    });
    const result = await service.assign(staff, 'th1', { staffId: 'doc1' });
    expect(result.thread.assigneeId).toBe('doc1');
    expect(result.previousAssigneeId).toBe('staff1');

    prisma.user.findUnique.mockResolvedValue({
      id: 'admin1', name: 'Joanne', status: 'ACTIVE', clinicalRole: null,
    });
    await expect(service.assign(staff, 'th1', { staffId: 'admin1' })).rejects.toThrow(
      /not an active clinical staff member/,
    );
    prisma.user.findUnique.mockResolvedValue({
      id: 'old1', name: 'Former Staff', status: 'DEACTIVATED', clinicalRole: 'GROOMER',
    });
    await expect(service.assign(staff, 'th1', { staffId: 'old1' })).rejects.toThrow(
      /not an active clinical staff member/,
    );
    prisma.user.findUnique.mockResolvedValue(null);
    await expect(service.assign(staff, 'th1', { staffId: 'nope' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('unassign and restoreAssignment round-trip, including clearing', async () => {
    const { service, prisma } = makeService();
    prisma.thread.findUnique.mockResolvedValue(thread({ assigneeId: 'doc1' }));
    const cleared = await service.unassign(doctor, 'th1');
    expect(cleared.assigneeId).toBeNull();
    prisma.user.findUnique.mockResolvedValue({
      id: 'staff1', name: 'Miguel Cruz', status: 'ACTIVE', clinicalRole: 'VET_ASSISTANT',
    });
    const restored = await service.restoreAssignment(doctor, 'th1', {
      assigneeId: 'staff1',
    });
    expect(restored.assigneeId).toBe('staff1');
    const clearedAgain = await service.restoreAssignment(doctor, 'th1', {
      assigneeId: null,
    });
    expect(clearedAgain.assigneeId).toBeNull();
  });

  it('assignedTo is admin-only', async () => {
    const { service, prisma } = makeService();
    await expect(service.assignedTo(doctor, 'staff1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(service.assignedTo(staff, 'staff1')).rejects.toThrow('Admin only');
    prisma.thread.findMany.mockResolvedValue([
      { ...thread({ assigneeId: 'staff1' }), messages: [message()] },
    ]);
    const result = (await service.assignedTo(admin, 'staff1')) as Array<
      Record<string, unknown>
    >;
    expect(result).toHaveLength(1);
    // Super admin may read assigned threads too.
    await expect(service.assignedTo(superAdmin, 'staff1'))
      .resolves.toHaveLength(1);
    expect(prisma.thread.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { assigneeId: 'staff1' } }),
    );
  });
});

describe('Slice B: staff-started threads', () => {
  it('creates a thread to a client with opening staff message and assignee', async () => {
    const { service, prisma, audit } = makeService();
    prisma.thread.findUnique.mockResolvedValue({
      id: 'th-new', title: 'Lab results', subtitle: 'Maria Santos · Biscuit',
      badge: null, unread: false, petId: 'p1', clientId: 'o1', assigneeId: 'doc1',
      createdAt: new Date(), updatedAt: new Date(),
      messages: [message({ id: 'm-new', threadId: 'th-new', author: 'VET', authorUserId: 'doc1', sentByMe: false, text: 'Results are ready.' })],
    });
    const result = (await service.createThread(doctor, {
      clientId: 'o1', petId: 'p1',
      subject: ' Lab results ', message: ' Results are ready. ',
    })) as Record<string, unknown>;
    expect(prisma.thread.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        title: 'Lab results',
        subtitle: 'Maria Santos · Biscuit',
        clientId: 'o1',
        petId: 'p1',
        assigneeId: 'doc1',
        unread: false,
      }),
    });
    expect(prisma.threadMessage.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        author: 'VET', authorUserId: 'doc1', sentByMe: false,
        text: 'Results are ready.',
      }),
    });
    expect(result.id).toBe('th-new');
    expect(audit.record).toHaveBeenCalled();
  });

  it('admin-started thread has no assignee; pet must belong to the client', async () => {
    const { service, prisma } = makeService();
    prisma.thread.findUnique.mockResolvedValue({
      ...thread({ id: 'th-new' }), messages: [message({ sentByMe: false })],
    });
    await service.createThread(admin, {
      clientId: 'o1', subject: 'Hello', message: 'Hi there.',
    });
    expect(prisma.thread.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ assigneeId: null, petId: null }),
    });
    prisma.pet.findUnique.mockResolvedValue({ id: 'p9', name: 'Coco', ownerId: 'o3' });
    await expect(
      service.createThread(doctor, {
        clientId: 'o1', petId: 'p9', subject: 'X', message: 'Y',
      }),
    ).rejects.toThrow('does not belong to Maria Santos');
    prisma.client.findUnique.mockResolvedValue(null);
    await expect(
      service.createThread(doctor, {
        clientId: 'nope', subject: 'X', message: 'Y',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('delete is undo-of-create only: replies or customer messages refuse', async () => {
    const { service, prisma, audit } = makeService();
    prisma.thread.findUnique.mockResolvedValue(thread({ id: 'th-new' }));
    prisma.threadMessage.findMany.mockResolvedValue([
      { id: 'm1', sentByMe: false },
    ]);
    await expect(service.deleteThread(doctor, 'th-new')).resolves.toEqual({ ok: true });
    expect(prisma.thread.delete).toHaveBeenCalledWith({ where: { id: 'th-new' } });
    expect(audit.record).toHaveBeenCalled();

    prisma.threadMessage.findMany.mockResolvedValue([
      { id: 'm1', sentByMe: false },
      { id: 'm2', sentByMe: true },
    ]);
    await expect(service.deleteThread(doctor, 'th-new')).rejects.toBeInstanceOf(
      ConflictException,
    );
    prisma.threadMessage.findMany.mockResolvedValue([
      { id: 'm1', sentByMe: true },
    ]);
    await expect(service.deleteThread(doctor, 'th-new')).rejects.toBeInstanceOf(
      ConflictException,
    );
  });
});
