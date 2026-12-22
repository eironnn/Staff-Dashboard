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
    const service = new ServicesService(prisma as never);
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
