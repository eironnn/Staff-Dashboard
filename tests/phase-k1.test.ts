// tests/phase-k1.test.ts — Phase K1+K2: medical-note guards, reminder
// creation from vaccinations, recurring pause/resume + Undo.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  __store,
  demoUserForRole,
  getPet,
  getRecurringRules,
  getReminders,
  recurringOccurrences,
  setCurrentUserSeed,
  type Pet,
  type RecurringRule,
  type Reminder,
  type VisitNoteInput,
} from '@/lib/data';
import {
  addVisitNote,
  createReminder,
  deleteVisitNote,
  pauseRecurring,
  reopenReminder,
  resumeRecurring,
  sendReminder,
  updateVisitNote,
} from '@/lib/actions';

let petsSnap: Pet[];
let remindersSnap: Reminder[];
let rulesSnap: RecurringRule[];

const NOTE_INPUT: VisitNoteInput = {
  date: '2026-10-18',
  vet: 'Dr. Rafael Alvarez',
  subjective: 'Limping worse after the weekend.',
  objective: 'Short gait on the left forelimb.',
  assessment: 'Arthritis flare.',
  plan: 'Rest and recheck in two weeks.',
  dischargeInstructions: 'Leash walks only.',
  consentSigned: true,
};

beforeEach(() => {
  petsSnap = structuredClone(__store.pets);
  remindersSnap = structuredClone(__store.reminders);
  rulesSnap = structuredClone(__store.recurringRules);
  setCurrentUserSeed(demoUserForRole('admin'));
});

afterEach(() => {
  __store.pets.length = 0;
  __store.pets.push(...petsSnap);
  __store.reminders.length = 0;
  __store.reminders.push(...remindersSnap);
  __store.recurringRules.length = 0;
  __store.recurringRules.push(...rulesSnap);
  setCurrentUserSeed(demoUserForRole('admin'));
});

describe('K1: medical notes require vet/admin (plan §1.2 matrix)', () => {
  it('staffGroomer cannot add, update, or delete a medical note', async () => {
    setCurrentUserSeed(demoUserForRole('staffGroomer'));
    await expect(addVisitNote('p1', NOTE_INPUT)).rejects.toThrow(
      /vet or admin/,
    );
    // Seed note id exists regardless of guard:
    const seedNote = getPet('p1')!.visits[0];
    await expect(
      updateVisitNote('p1', seedNote.id, NOTE_INPUT),
    ).rejects.toThrow(/vet or admin/);
    await expect(deleteVisitNote('p1', seedNote.id)).rejects.toThrow(
      /vet or admin/,
    );
  });

  it('vet can add; validation returns {ok:false,error} instead of throwing', async () => {
    setCurrentUserSeed(demoUserForRole('vet'));
    const ok = await addVisitNote('p1', NOTE_INPUT);
    expect(ok.ok).toBe(true);
    if (!ok.ok) throw new Error(`expected success, got: ${ok.error}`);
    expect(getPet('p1')!.visits.some((v) => v.id === ok.note.id)).toBe(true);

    const bad = await addVisitNote('p1', { ...NOTE_INPUT, assessment: '' });
    expect(bad.ok).toBe(false);
    if (bad.ok) throw new Error('expected validation failure');
    expect(bad.error).toMatch(/assessment/i);
  });

  it('update + delete work for admin; delete is the Undo path of add', async () => {
    setCurrentUserSeed(demoUserForRole('admin'));
    const added = await addVisitNote('p1', NOTE_INPUT);
    if (!added.ok) throw new Error(`seed add failed: ${added.error}`);

    const upd = await updateVisitNote('p1', added.note.id, {
      ...NOTE_INPUT,
      plan: 'New plan: hydrotherapy.',
    });
    expect(upd.ok).toBe(true);
    if (!upd.ok) throw new Error(`expected success: ${upd.error}`);
    expect(upd.note.plan).toBe('New plan: hydrotherapy.');

    const del = await deleteVisitNote('p1', added.note.id);
    expect(del.ok).toBe(true);
    expect(getPet('p1')!.visits.some((v) => v.id === added.note.id)).toBe(false);
  });

  it('unknown pet returns {ok:false}', async () => {
    const r = await addVisitNote('nope', NOTE_INPUT);
    expect(r.ok).toBe(false);
  });
});

describe('K1: vaccination reminder creates a reminder', () => {
  it('creates a pending reminder with the vaccination due date', async () => {
    const r = await createReminder({
      petId: 'p1',
      type: 'vaccine',
      label: 'Rabies due',
      dueAt: '2027-03-02',
      source: 'Rabies',
    });
    expect(r.ok).toBe(true);
    if (!r.ok) throw new Error(`expected success: ${r.error}`);
    expect(r.reminder.status).toBe('pending');
    expect(r.reminder.dueAt).toBe('2027-03-02');
    expect(getReminders().some((x) => x.id === r.reminder.id)).toBe(true);
  });

  it('bad input returns {ok:false} without throwing', async () => {
    const badPet = await createReminder({
      petId: 'nope',
      type: 'vaccine',
      label: 'Rabies due',
      dueAt: '2027-03-02',
    });
    expect(badPet.ok).toBe(false);
    if (badPet.ok) throw new Error('expected failure');
    const badType = await createReminder({
      petId: 'p1',
      type: 'nope' as 'vaccine',
      label: 'x',
      dueAt: '2027-03-02',
    });
    expect(badType.ok).toBe(false);
  });

  it('send marks sent; reopen is the Undo path', async () => {
    const sent = await sendReminder('r1');
    expect(sent.ok).toBe(true);
    if (!sent.ok) throw new Error(`expected success: ${sent.error}`);
    expect(sent.reminder.status).toBe('sent');

    const twice = await sendReminder('r1');
    expect(twice.ok).toBe(false);

    const back = await reopenReminder('r1');
    expect(back.ok).toBe(true);
    if (!back.ok) throw new Error(`expected success: ${back.error}`);
    expect(back.reminder.status).toBe('pending');
  });
});

describe('K2: recurring pause/resume + Undo', () => {
  it('pause then resume restores active', async () => {
    const paused = await pauseRecurring('rr1');
    expect(paused.ok).toBe(true);
    if (!paused.ok) throw new Error(`expected success: ${paused.error}`);
    expect(paused.rule.status).toBe('paused');
    expect(getRecurringRules().find((r) => r.id === 'rr1')!.status).toBe(
      'paused',
    );
    // Undo path: resume.
    const resumed = await resumeRecurring('rr1');
    expect(resumed.ok).toBe(true);
    if (!resumed.ok) throw new Error(`expected success: ${resumed.error}`);
    expect(resumed.rule.status).toBe('active');
  });

  it('double pause / double resume return {ok:false}', async () => {
    const twice = await pauseRecurring('rr3'); // seed is paused
    expect(twice.ok).toBe(false);
    if (twice.ok) throw new Error('expected failure');
    const again = await resumeRecurring('rr1'); // seed is active
    expect(again.ok).toBe(false);
  });

  it('unknown rule returns {ok:false}', async () => {
    const r = await pauseRecurring('nope');
    expect(r.ok).toBe(false);
  });

  it('occurrences generate for the next ~4 weeks, labeled with the rule', () => {
    const rule = getRecurringRules().find((r) => r.id === 'rr1')!;
    // Weekly on Wednesdays from Sun 2026-10-18: Oct 21, 28, Nov 4, 11.
    const occ = recurringOccurrences(
      rule,
      new Date('2026-10-18T00:00:00+08:00'),
      4,
    );
    expect(occ.map((o) => o.start)).toEqual([
      '2026-10-21T14:00:00',
      '2026-10-28T14:00:00',
      '2026-11-04T14:00:00',
      '2026-11-11T14:00:00',
    ]);
    expect(occ.every((o) => o.recurringRuleId === 'rr1')).toBe(true);
    expect(occ.every((o) => o.petId === 'p1' && o.serviceId === 'sv3')).toBe(
      true,
    );

    const bi = getRecurringRules().find((r) => r.id === 'rr2')!;
    const biOcc = recurringOccurrences(
      bi,
      new Date('2026-10-18T00:00:00+08:00'),
      4,
    );
    // Biweekly Saturdays: Oct 24, Nov 7.
    expect(biOcc.map((o) => o.start)).toEqual([
      '2026-10-24T10:00:00',
      '2026-11-07T10:00:00',
    ]);
  });
});
