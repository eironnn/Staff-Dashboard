// tests/creation-slice-a.test.ts — missing-creation-features Slice A:
// triage case creation, order creation + payment, leave request
// creation, medical-record writes (seed-store actions; the API mirrors
// these contracts and is covered by the backend Jest specs).
import { beforeEach, describe, expect, it } from 'vitest';
import {
  demoUserForRole,
  getPets,
  getTriageQueue,
  setCurrentUserSeed,
} from '@/lib/data';
import { createTriageCase, deleteTriageCase } from '@/lib/actions';

describe('createTriageCase', () => {
  beforeEach(() => setCurrentUserSeed(demoUserForRole('vet')));

  it('adds an unreviewed case with the default suggestion', async () => {
    const pet = getPets()[0];
    const r = await createTriageCase({
      petId: pet.id,
      summary: '  Limping since yesterday  ',
      urgency: 'high',
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.triageCase.summary).toBe('Limping since yesterday');
    expect(r.triageCase.route).toBe('book');
    expect(r.triageCase.recommendation).toContain('Book a visit');
    expect(r.triageCase.reviewStatus).toBe('new');
    expect(getTriageQueue().some((t) => t.id === r.triageCase.id)).toBe(true);
    // Undo of create deletes the unreviewed case.
    const del = await deleteTriageCase(r.triageCase.id);
    expect(del.ok).toBe(true);
    expect(getTriageQueue().some((t) => t.id === r.triageCase.id)).toBe(false);
  });

  it('keeps staff-entered suggestion fields', async () => {
    const pet = getPets()[0];
    const r = await createTriageCase({
      petId: pet.id,
      summary: 'Itchy ears',
      urgency: 'low',
      recommendation: 'AI said: monitor at home',
      route: 'chat',
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.triageCase.recommendation).toBe('AI said: monitor at home');
    expect(r.triageCase.route).toBe('chat');
    await deleteTriageCase(r.triageCase.id);
  });

  it('rejects unknown pets and empty symptoms', async () => {
    await expect(
      createTriageCase({ petId: 'nope', summary: 'x', urgency: 'low' }),
    ).resolves.toMatchObject({ ok: false });
    await expect(
      createTriageCase({
        petId: getPets()[0].id,
        summary: '   ',
        urgency: 'low',
      }),
    ).resolves.toMatchObject({ ok: false });
  });

  it('denies Staff & Groomer', async () => {
    setCurrentUserSeed(demoUserForRole('staffGroomer'));
    await expect(
      createTriageCase({
        petId: getPets()[0].id,
        summary: 'x',
        urgency: 'low',
      }),
    ).rejects.toThrow(/Not permitted/);
  });
});
