import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { PetsService } from './pets.service';

const admin: AuthenticatedUser = {
  id: 'admin1', email: 'joanne@carepaws.test', name: 'Joanne',
  role: 'ADMIN', clinicalRole: null, status: 'ACTIVE',
};
const doctor: AuthenticatedUser = {
  id: 'doc1', email: 'rafael.alvarez@carepaws.test', name: 'Dr. Rafael Alvarez',
  role: 'DOCTOR', clinicalRole: 'VET', status: 'ACTIVE',
};
const groomer: AuthenticatedUser = {
  id: 'groom1', email: 'miguel.cruz@carepaws.test', name: 'Miguel Cruz',
  role: 'STAFF_GROOMER', clinicalRole: 'GROOMER', status: 'ACTIVE',
};

const noteInput = {
  date: '2026-12-22',
  subjective: 'Reduced appetite.',
  objective: 'Temp 38.6C.',
  assessment: 'Dietary indiscretion.',
  plan: 'Bland diet 3 days.',
  dischargeInstructions: 'Return if lethargic.',
  consentSigned: true,
};

function makeService() {
  const prisma = {
    pet: {
      findUnique: jest.fn().mockResolvedValue({ id: 'p1', name: 'Biscuit' }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    visitNote: {
      findUnique: jest.fn(),
      create: jest.fn().mockImplementation(({ data }) =>
        Promise.resolve({ id: 'vn1', ...data })),
      update: jest.fn().mockImplementation(({ where, data }) =>
        Promise.resolve({ id: where.id, petId: 'p1', ...data })),
      delete: jest.fn().mockResolvedValue({}),
    },
  };
  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  return {
    service: new PetsService(prisma as never, audit as never),
    prisma, audit,
  };
}

describe('visit notes', () => {
  it('doctor adds a note authored by the caller, vet defaults to author', async () => {
    const { service, prisma, audit } = makeService();
    const note = await service.addVisitNote(doctor, 'p1', noteInput);
    expect(note).toMatchObject({
      petId: 'p1', authorId: 'doc1', vet: 'Dr. Rafael Alvarez',
      assessment: 'Dietary indiscretion.', consentSigned: true,
    });
    expect(prisma.visitNote.create).toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalled();
  });

  it('admin may also edit medical notes', async () => {
    const { service } = makeService();
    await expect(
      service.addVisitNote(admin, 'p1', { ...noteInput, vet: 'Dr. Rafael Alvarez' }),
    ).resolves.toMatchObject({ authorId: 'admin1', vet: 'Dr. Rafael Alvarez' });
  });

  it('staff & groomer is denied add/update/delete (patientsMedicalEdit)', async () => {
    const { service, prisma } = makeService();
    await expect(service.addVisitNote(groomer, 'p1', noteInput)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.updateVisitNote(groomer, 'p1', 'vn1', noteInput)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.deleteVisitNote(groomer, 'p1', 'vn1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.visitNote.create).not.toHaveBeenCalled();
    expect(prisma.visitNote.update).not.toHaveBeenCalled();
    expect(prisma.visitNote.delete).not.toHaveBeenCalled();
  });

  it('mirrors frontend validation messages', async () => {
    const { service } = makeService();
    await expect(
      service.addVisitNote(doctor, 'p1', { ...noteInput, date: '22-12-2026' }),
    ).rejects.toThrow('Enter a valid visit date.');
    await expect(
      service.addVisitNote(doctor, 'p1', { ...noteInput, subjective: '  ' }),
    ).rejects.toThrow('Enter the subjective note.');
    await expect(
      service.addVisitNote(doctor, 'p1', { ...noteInput, assessment: '' }),
    ).rejects.toThrow('Enter the assessment.');
    await expect(
      service.addVisitNote(doctor, 'p1', { ...noteInput, plan: '' }),
    ).rejects.toThrow('Enter the plan.');
  });

  it('unknown pet and note-on-other-pet are not found', async () => {
    const { service, prisma } = makeService();
    prisma.pet.findUnique.mockResolvedValue(null);
    await expect(service.addVisitNote(doctor, 'nope', noteInput)).rejects.toBeInstanceOf(NotFoundException);
    prisma.pet.findUnique.mockResolvedValue({ id: 'p1', name: 'Biscuit' });
    prisma.visitNote.findUnique.mockResolvedValue({ id: 'vn9', petId: 'p2', date: '2026-12-01' });
    await expect(service.updateVisitNote(doctor, 'p1', 'vn9', noteInput)).rejects.toThrow('That visit note is gone.');
    await expect(service.deleteVisitNote(doctor, 'p1', 'vn9')).rejects.toThrow('That visit note is gone.');
  });

  it('update and delete round-trip with audit', async () => {
    const { service, prisma, audit } = makeService();
    prisma.visitNote.findUnique.mockResolvedValue({
      id: 'vn1', petId: 'p1', date: '2026-12-22',
    });
    const updated = await service.updateVisitNote(doctor, 'p1', 'vn1', {
      ...noteInput, plan: 'Bland diet 5 days.',
    });
    expect(updated.plan).toBe('Bland diet 5 days.');
    const removed = await service.deleteVisitNote(doctor, 'p1', 'vn1');
    expect(removed).toMatchObject({ ok: true, note: { id: 'vn1' } });
    expect(prisma.visitNote.delete).toHaveBeenCalledWith({ where: { id: 'vn1' } });
    expect(audit.record).toHaveBeenCalledTimes(2);
  });
});

describe('patient record aggregate', () => {
  it('returns pet + owner + all medical sub-records', async () => {
    const { service, prisma } = makeService();
    prisma.pet.findUnique.mockResolvedValue({
      id: 'p1', name: 'Biscuit', petCode: 'CP-0001',
      owner: { id: 'c1', name: 'Maria Santos' },
      visits: [{ id: 'vn1', date: '2026-12-10' }],
      vaccinations: [{ id: 'v1', name: 'Anti-rabies', dueDate: '2027-01-15' }],
      labResults: [{ id: 'l1', name: 'CBC', flag: 'NORMAL' }],
      prescriptions: [{ id: 'rx1', medication: 'Amoxicillin' }],
      weightHistory: [{ date: '2026-12-10', kg: 28.4 }],
      allergyFlags: [{ allergen: 'Chicken', severity: 'MODERATE' }],
      timeline: [{ id: 't1', title: 'Checkup' }],
      reminders: [{ id: 'r1', status: 'PENDING' }],
    });
    const record = await service.record('p1');
    expect(record.owner?.name).toBe('Maria Santos');
    expect(record.visits).toHaveLength(1);
    expect(record.vaccinations[0].name).toBe('Anti-rabies');
    expect(record.labResults[0].flag).toBe('NORMAL');
    expect(record.prescriptions).toHaveLength(1);
    expect(record.weightHistory[0].kg).toBe(28.4);
    expect(record.allergyFlags[0].severity).toBe('MODERATE');
    expect(record.timeline).toHaveLength(1);
    expect(record.reminders).toHaveLength(1);
    // Aggregate query includes every sub-record relation.
    const include = prisma.pet.findUnique.mock.calls[0][0].include;
    expect(Object.keys(include).sort()).toEqual([
      'allergyFlags', 'labResults', 'owner', 'prescriptions', 'reminders',
      'timeline', 'vaccinations', 'visits', 'weightHistory',
    ]);
  });

  it('unknown pet record is not found', async () => {
    const { service, prisma } = makeService();
    prisma.pet.findUnique.mockResolvedValue(null);
    await expect(service.record('nope')).rejects.toBeInstanceOf(NotFoundException);
  });
});
