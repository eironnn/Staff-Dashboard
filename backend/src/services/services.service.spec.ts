import { BadRequestException } from '@nestjs/common';
import {
  mapServiceRow,
  serviceKindForRole,
  wholePesosPrice,
} from './catalog';
import { ServicesService } from './services.service';

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 'sv1', name: 'Vet Consultation', durationMinutes: 30,
    priceCentavos: 85000, role: 'VET', active: true, sortOrder: 1,
    createdAt: new Date(), updatedAt: new Date(), ...overrides,
  };
}

describe('services catalog', () => {
  it('list returns active services in catalog order with peso + kind fields', async () => {
    const prisma = {
      service: {
        findMany: jest.fn().mockResolvedValue([
          row(),
          row({
            id: 'sv4', name: 'Full Grooming', durationMinutes: 120,
            priceCentavos: 145000, role: 'GROOMER', sortOrder: 4,
          }),
          row({
            id: 'sv2', name: 'Vaccination', durationMinutes: 20,
            priceCentavos: 70000, role: 'VET_ASSISTANT', sortOrder: 2,
          }),
        ]),
      },
    };
    const service = new ServicesService(prisma as never, { record: jest.fn() } as never);
    const result = await service.list();
    expect(prisma.service.findMany).toHaveBeenCalledWith({
      where: { active: true },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    });
    expect(result[0]).toMatchObject({
      id: 'sv1', priceCentavos: 85000, price: 850,
      role: 'VET', serviceKind: 'CLINICAL', active: true,
    });
    expect(result[1]).toMatchObject({ price: 1450, serviceKind: 'GROOMING' });
    expect(result[2]).toMatchObject({ price: 700, serviceKind: 'CLINICAL' });
  });

  it('serviceKindForRole: groomer is GROOMING, vet/assistant CLINICAL', () => {
    expect(serviceKindForRole('GROOMER')).toBe('GROOMING');
    expect(serviceKindForRole('VET')).toBe('CLINICAL');
    expect(serviceKindForRole('VET_ASSISTANT')).toBe('CLINICAL');
  });

  it('wholePesosPrice converts whole pesos and rejects centavo prices', () => {
    expect(wholePesosPrice(row() as never)).toBe(850);
    expect(() =>
      wholePesosPrice(row({ priceCentavos: 85050 }) as never),
    ).toThrow(BadRequestException);
    expect(() =>
      wholePesosPrice(row({ priceCentavos: -100 }) as never),
    ).toThrow(BadRequestException);
  });

  it('mapServiceRow carries both centavos and pesos', () => {
    expect(mapServiceRow(row() as never)).toMatchObject({
      priceCentavos: 85000, price: 850, durationMinutes: 30,
    });
  });
});

describe('services catalog admin CRUD (Slice C)', () => {
  const admin = {
    id: 'admin1', email: 'joanne@carepaws.test', name: 'Joanne',
    role: 'ADMIN', clinicalRole: null, status: 'ACTIVE',
  } as never;
  const doctor = {
    id: 'doc1', email: 'rafael@carepaws.test', name: 'Dr. Rafael Alvarez',
    role: 'DOCTOR', clinicalRole: 'VET', status: 'ACTIVE',
  } as never;

  function makeService() {
    const rows = [row(), row({ id: 'sv4', name: 'Full Grooming', role: 'GROOMER', sortOrder: 4, active: false })];
    const prisma = {
      clinicSettings: { findUnique: jest.fn().mockResolvedValue(null) },
      service: {
        findMany: jest.fn().mockImplementation(({ where }) =>
          Promise.resolve(where?.active ? rows.filter((r) => r.active) : rows)),
        findUnique: jest.fn().mockImplementation(({ where }) =>
          Promise.resolve(rows.find((r) => r.id === where.id) ?? null)),
        findFirst: jest.fn().mockImplementation(({ where }) =>
          Promise.resolve(
            rows.find(
              (r) => r.name.toLowerCase() === where.name.equals.toLowerCase(),
            ) ?? null,
          )),
        aggregate: jest.fn().mockResolvedValue({ _max: { sortOrder: 7 } }),
        create: jest.fn().mockImplementation(({ data }) => {
          const created = row(data);
          rows.push(created);
          return Promise.resolve(created);
        }),
        update: jest.fn().mockImplementation(({ where, data }) => {
          const found = rows.find((r) => r.id === where.id)!;
          Object.assign(found, data);
          return Promise.resolve(found);
        }),
      },
    };
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    return {
      service: new ServicesService(prisma as never, audit as never),
      prisma, audit, rows,
    };
  }

  it('admin list includes inactive rows; doctor list is active-only', async () => {
    const { service } = makeService();
    expect((await service.list(admin)).map((s) => s.id)).toEqual(['sv1', 'sv4']);
    expect((await service.list(doctor)).map((s) => s.id)).toEqual(['sv1']);
  });

  it('create mints a non-seed id, defaults sortOrder after the max, audits', async () => {
    const { service, audit } = makeService();
    const created = await service.create(admin, {
      name: 'Dental Cleaning', durationMinutes: 45,
      priceCentavos: 250000, role: 'vet',
    } as never);
    expect(created.id).toMatch(/^sv-[0-9a-f]{8}$/);
    expect(created).toMatchObject({
      name: 'Dental Cleaning', price: 2500, priceCentavos: 250000,
      role: 'VET', sortOrder: 8, active: true,
    });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'Created service' }),
    );
  });

  it('create/update reject non-admin, duplicate names, bad bounds', async () => {
    const { service } = makeService();
    const dto = {
      name: 'Dental Cleaning', durationMinutes: 45,
      priceCentavos: 250000, role: 'VET',
    };
    await expect(service.create(doctor, dto as never)).rejects.toThrow(/Only the admin/);
    await expect(
      service.create(admin, { ...dto, name: 'vet consultation' } as never),
    ).rejects.toThrow(/already exists/);
    await expect(
      service.create(admin, { ...dto, priceCentavos: 250050 } as never),
    ).rejects.toThrow(/whole pesos/);
    await expect(
      service.create(admin, { ...dto, priceCentavos: -100 } as never),
    ).rejects.toThrow(/between/);
    await expect(
      service.create(admin, { ...dto, priceCentavos: 10_000_100 } as never),
    ).rejects.toThrow(/between/);
    await expect(
      service.create(admin, { ...dto, durationMinutes: 4 } as never),
    ).rejects.toThrow(/Duration/);
    await expect(
      service.create(admin, { ...dto, durationMinutes: 481 } as never),
    ).rejects.toThrow(/Duration/);
    await expect(
      service.update(doctor, 'sv1', { priceCentavos: 90000 } as never),
    ).rejects.toThrow(/Only the admin/);
    await expect(
      service.update(admin, 'nope', { priceCentavos: 90000 } as never),
    ).rejects.toThrow(/Unknown service/);
  });

  it('update edits price/duration/role; deactivate is soft and reversible', async () => {
    const { service, audit } = makeService();
    const updated = await service.update(admin, 'sv1', {
      priceCentavos: 90000, durationMinutes: 40,
    } as never);
    expect(updated).toMatchObject({ price: 900, durationMinutes: 40 });
    const off = await service.deactivate(admin, 'sv1');
    expect(off.active).toBe(false);
    // Idempotent deactivate; PATCH reactivates (undo path).
    expect((await service.deactivate(admin, 'sv1')).active).toBe(false);
    expect(
      (await service.update(admin, 'sv1', { active: true } as never)).active,
    ).toBe(true);
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'Deactivated service' }),
    );
    await expect(service.deactivate(doctor, 'sv1')).rejects.toThrow(
      /Only the admin/,
    );
  });
});
