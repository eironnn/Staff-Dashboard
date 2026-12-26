import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { ClientsService } from './clients.service';

const staff: AuthenticatedUser = {
  id: 'groom1', email: 'miguel.cruz@carepaws.test', name: 'Miguel Cruz',
  role: 'STAFF_GROOMER', clinicalRole: 'GROOMER', status: 'ACTIVE',
};

function makeService() {
  const prisma: Record<string, unknown> = {
    client: {
      findUnique: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockImplementation(({ data }) =>
        Promise.resolve({ id: 'c1', unlinkedPets: [], visitCount: 0, lifetimeSpend: 0, noShows: 0, ...data })),
      delete: jest.fn().mockResolvedValue({}),
    },
    pet: {
      create: jest.fn().mockImplementation(({ data }) =>
        Promise.resolve({ id: 'p-new', ...data })),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    appointment: { count: jest.fn().mockResolvedValue(0) },
  };
  prisma.$transaction = jest.fn((fn: (tx: unknown) => unknown) => fn(prisma));
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  return {
    service: new ClientsService(prisma as never, audit as never),
    prisma: prisma as {
      client: Record<string, jest.Mock>;
      pet: Record<string, jest.Mock>;
      appointment: Record<string, jest.Mock>;
    },
    audit,
  };
}

describe('register client', () => {
  it('registers client + first pet with frontend defaults and audits', async () => {
    const { service, prisma, audit } = makeService();
    const result = await service.register(staff, {
      name: 'Ana Reyes', phone: '+63 917 555 0999', email: 'ana@test.com',
      firstPetName: 'Pepper', firstPetSpecies: 'dog',
    });
    expect(result.name).toBe('Ana Reyes');
    expect(result.pets).toHaveLength(1);
    expect(result.pets[0]).toMatchObject({
      name: 'Pepper', species: 'DOG', breed: 'Mixed', weightKg: 0,
      ownerId: 'c1', ownerName: 'Ana Reyes',
    });
    expect(result.pets[0].petCode).toMatch(/^CP-[0-9A-F]{6}$/);
    expect(prisma.client.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ phoneDigits: '639175550999' }),
    });
    expect(audit.record).toHaveBeenCalled();
  });

  it('registers without a first pet', async () => {
    const { service, prisma } = makeService();
    const result = await service.register(staff, {
      name: 'Ana Reyes', phone: '0917 555 0999',
    });
    expect(result.pets).toEqual([]);
    expect(prisma.pet.create).not.toHaveBeenCalled();
  });

  it('rejects duplicate phone regardless of formatting', async () => {
    const { service, prisma } = makeService();
    prisma.client.findUnique.mockResolvedValue({ id: 'c0', name: 'Maria Santos' });
    await expect(
      service.register(staff, { name: 'Ana Reyes', phone: '(+63) 917-555-0201' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.client.findUnique).toHaveBeenCalledWith({
      where: { phoneDigits: '639175550201' },
    });
    expect(prisma.client.create).not.toHaveBeenCalled();
  });

  it('mirrors frontend validation messages', async () => {
    const { service } = makeService();
    await expect(
      service.register(staff, { name: 'A', phone: '+63 917 555 0999' }),
    ).rejects.toThrow("Enter the client's full name.");
    await expect(
      service.register(staff, { name: 'Ana Reyes', phone: '123' }),
    ).rejects.toThrow('Enter a valid phone number.');
    await expect(
      service.register(staff, { name: 'Ana Reyes', phone: '+63 917 555 0999', email: 'nope' }),
    ).rejects.toThrow('Enter a valid email address.');
    await expect(
      service.register(staff, { name: 'Ana Reyes', phone: '+63 917 555 0999', firstPetName: 'Pepper' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('undo register', () => {
  it('removes client and its pets', async () => {
    const { service, prisma, audit } = makeService();
    prisma.client.findUnique.mockResolvedValue({
      id: 'c1', name: 'Ana Reyes', pets: [{ id: 'p-new', name: 'Pepper' }],
    });
    await expect(service.undoRegister(staff, 'c1')).resolves.toEqual({ ok: true });
    expect(prisma.pet.deleteMany).toHaveBeenCalledWith({
      where: { id: { in: ['p-new'] } },
    });
    expect(prisma.client.delete).toHaveBeenCalledWith({ where: { id: 'c1' } });
    expect(audit.record).toHaveBeenCalled();
  });

  it('refuses once the pet has appointments', async () => {
    const { service, prisma } = makeService();
    prisma.client.findUnique.mockResolvedValue({
      id: 'c1', name: 'Ana Reyes', pets: [{ id: 'p-new', name: 'Pepper' }],
    });
    prisma.appointment.count.mockResolvedValue(2);
    await expect(service.undoRegister(staff, 'c1')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(prisma.client.delete).not.toHaveBeenCalled();
  });

  it('throws for an unknown client', async () => {
    const { service } = makeService();
    await expect(service.undoRegister(staff, 'nope')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('Slice C: edit client', () => {
  const existing = {
    id: 'c1', name: 'Maria Santos', phone: '+63 917 555 0201',
    phoneDigits: '639175550201', email: 'maria@test.com',
    address: 'Old address', unlinkedPets: [], visitCount: 3,
    lifetimeSpend: 1000, noShows: 0,
  };

  function wire() {
    const { service, prisma, audit } = makeService();
    prisma.client.update = jest.fn().mockImplementation(({ where, data }) =>
      Promise.resolve({ ...existing, id: where.id, ...data, pets: [] }));
    prisma.pet.updateMany = jest.fn().mockResolvedValue({ count: 1 });
    return { service, prisma, audit };
  }

  it('updates fields, pet snapshots, and audits', async () => {
    const { service, prisma, audit } = wire();
    prisma.client.findUnique.mockResolvedValue(existing);
    const updated = await service.update(staff, 'c1', {
      name: 'Maria Clara Santos', phone: '+63 920 555 0100',
      email: '', address: 'New address',
    });
    expect(updated).toMatchObject({
      name: 'Maria Clara Santos', phoneDigits: '639205550100',
      email: null, address: 'New address',
    });
    expect(prisma.pet.updateMany).toHaveBeenCalledWith({
      where: { ownerId: 'c1' },
      data: expect.objectContaining({
        ownerName: 'Maria Clara Santos', ownerEmail: null,
      }),
    });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'Updated client' }),
      expect.anything(),
    );
  });

  it('rejects duplicate phone (digits), bad fields, unknown client', async () => {
    const { service, prisma } = wire();
    prisma.client.findUnique
      .mockResolvedValueOnce(existing)
      .mockResolvedValueOnce({ id: 'c2', name: 'Other' });
    await expect(
      service.update(staff, 'c1', { phone: '(+63) 918-555-0000' }),
    ).rejects.toBeInstanceOf(ConflictException);

    prisma.client.findUnique.mockResolvedValue(existing);
    await expect(
      service.update(staff, 'c1', { email: 'nope' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.update(staff, 'c1', { name: 'M' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    prisma.client.findUnique.mockResolvedValue(null);
    await expect(
      service.update(staff, 'nope', { name: 'Maria' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('keeping the same phone (reformatted) is not a duplicate', async () => {
    const { service, prisma } = wire();
    prisma.client.findUnique.mockResolvedValue(existing);
    const updated = await service.update(staff, 'c1', {
      phone: '63 917 555 0201',
    });
    expect(updated.phoneDigits).toBe('639175550201');
  });
});
