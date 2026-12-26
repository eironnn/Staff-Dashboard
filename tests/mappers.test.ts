// tests/mappers.test.ts — Module 7 DTO -> frontend type mapping.
import { describe, it, expect } from 'vitest';
import {
  fromManilaWall,
  mapAppointment,
  mapInvoice,
  mapOwner,
  mapPermissionOverrides,
  mapPet,
  mapPromoCode,
  mapReminder,
  mapService,
  mapTriageCase,
  toManilaWall,
} from '@/lib/mappers';

describe('Manila wall time', () => {
  it('converts UTC ISO to Manila wall and back', () => {
    expect(toManilaWall('2026-12-23T01:00:00.000Z')).toBe('2026-12-23T09:00:00');
    expect(fromManilaWall('2026-12-23T09:00:00')).toBe('2026-12-23T09:00:00+08:00');
  });
  it('passes date-only strings through', () => {
    expect(toManilaWall('2026-12-23')).toBe('2026-12-23');
  });
});

describe('mapAppointment', () => {
  it('maps enums, nulls and nested partials', () => {
    const a = mapAppointment({
      id: 'a1', petId: 'p1', serviceId: 'sv1', staffId: 's1',
      start: '2026-12-23T01:00:00.000Z', end: '2026-12-23T01:30:00.000Z',
      status: 'REQUEST_PENDING', price: 850, note: null, declineReason: null,
      serviceName: 'Vet Consultation', serviceKind: 'CLINICAL',
      pet: { id: 'p1', name: 'Bantay', petCode: 'CP-000001' },
      staff: { id: 's1', name: 'Dr. Rafael Alvarez', role: 'DOCTOR' },
    });
    expect(a.status).toBe('requestPending');
    expect(a.start).toBe('2026-12-23T09:00:00');
    expect(a.cancelNote).toBeUndefined();
    expect(a.petName).toBe('Bantay');
    expect(a.serviceRole).toBe('vet');
  });
});

describe('mapPet / mapOwner', () => {
  it('null microchip becomes empty string, birthDate is date-only', () => {
    const p = mapPet({
      id: 'p1', name: 'Bantay', species: 'DOG', breed: 'Aspin', sex: 'MALE',
      birthDate: '2024-01-01T00:00:00.000Z', weightKg: 8, color: 'Brown',
      microchip: null, photoUrl: null, petCode: 'CP-000001', ownerId: 'o1',
      vitals: null, docs: null, vaccinations: [], labs: [],
      prescriptions: [], weightHistory: [], allergies: [], visits: [],
      timeline: [], reminders: [],
    });
    expect(p.species).toBe('dog');
    expect(p.microchip).toBe('');
    expect(p.birthDate).toBe('2024-01-01');
    expect(p.vitals).toEqual([]);
  });
  it('owner derives petIds and summaries, strips phoneDigits', () => {
    const o = mapOwner({
      id: 'o1', name: 'Ana', phone: '0917', phoneDigits: '0917',
      email: null, address: null, unlinkedPets: [], visitCount: 0,
      lifetimeSpend: 0, noShows: 0,
      pets: [{ id: 'p1', name: 'Bantay', species: 'DOG', breed: 'Aspin' }],
    });
    expect(o.petIds).toEqual(['p1']);
    expect(o.petSummaries?.[0].name).toBe('Bantay');
    expect(o.email ?? '').toBe('');
  });
});

describe('mapReminder / mapTriageCase / mapInvoice', () => {
  it('reminder type/status lowercase, dueAt verbatim', () => {
    const r = mapReminder({
      id: 'r1', petId: 'p1', type: 'VACCINE', label: 'Rabies',
      dueAt: '2027-01-01', status: 'PENDING', source: null,
      createdAt: '2026-12-23T01:00:00.000Z', sentAt: null,
      pet: { id: 'p1', name: 'Bantay' },
    });
    expect(r.type).toBe('vaccine');
    expect(r.dueAt).toBe('2027-01-01');
    expect(r.petName).toBe('Bantay');
  });
  it('triage route HOME_CARE -> homeCare', () => {
    const t = mapTriageCase({
      id: 't1', petId: 'p1', symptoms: 'x', urgency: 'HIGH',
      route: 'HOME_CARE', reviewStatus: 'PENDING', verdict: null,
      verdictNote: null, verdictById: null, verdictAt: null,
      createdAt: '2026-12-23T01:00:00.000Z',
      pet: { id: 'p1', name: 'Bantay', owner: { id: 'o1', name: 'Ana' } },
    });
    expect(t.route).toBe('homeCare');
    expect(t.verdict).toBeUndefined();
  });
  it('invoice effectiveStatus wins, null ownerId -> empty string', () => {
    const i = mapInvoice({
      id: 'inv1', ownerId: null, petName: 'Bantay', visitDate: '2026-12-20',
      description: 'Visit', amount: 850, status: 'UNPAID',
      effectiveStatus: 'OVERDUE', issuedAt: '2026-12-20T01:00:00.000Z',
      dueAt: '2026-12-27T00:00:00.000Z', paidAt: null, method: null,
    });
    expect(i.status).toBe('overdue');
    expect(i.ownerId).toBe('');
  });
});

describe('mapService / mapPromoCode', () => {
  it('service price comes from priceCentavos; roles map to frontend', () => {
    expect(
      mapService({
        id: 'sv1', name: 'Vet Consultation', durationMinutes: 30,
        priceCentavos: 85000, price: 850, role: 'VET',
        serviceKind: 'CLINICAL', active: true, sortOrder: 1,
      }),
    ).toEqual({
      id: 'sv1', name: 'Vet Consultation', durationMinutes: 30,
      price: 850, role: 'vet', active: true, sortOrder: 1,
    });
    expect(
      mapService({
        id: 'sv2', name: 'Vaccination', durationMinutes: 20,
        priceCentavos: 70000, role: 'VET_ASSISTANT',
      }).role,
    ).toBe('vetAssistant');
    expect(
      mapService({
        id: 'sv4', name: 'Full Grooming', durationMinutes: 120,
        priceCentavos: 145000, role: 'GROOMER',
      }),
    ).toMatchObject({ price: 1450, role: 'groomer' });
  });
  it('promo code carries discount terms for redemption', () => {
    expect(
      mapPromoCode({
        id: 'p1', code: 'PAWELCOME10', label: '10% off your first visit',
        detail: 'New clients only. One use per pet.',
        active: true, sortOrder: 1,
        discountType: 'PERCENT', discountValue: 10,
        serviceId: null, oncePerPet: true,
        usageLimit: null, remainingUses: null, expiresAt: null,
      }),
    ).toEqual({
      code: 'PAWELCOME10', label: '10% off your first visit',
      detail: 'New clients only. One use per pet.',
      discountType: 'percent', discountValue: 10,
      serviceId: undefined, oncePerPet: true, active: true,
      remainingUses: null, expiresAt: undefined,
    });
  });
});

describe('mapPermissionOverrides', () => {
  it('DOCTOR/STAFF_GROOMER keys become vet/staffGroomer', () => {
    expect(
      mapPermissionOverrides({
        overrides: { bookings: { DOCTOR: true, STAFF_GROOMER: false } },
      }),
    ).toEqual({ bookings: { vet: true, staffGroomer: false } });
  });
});
