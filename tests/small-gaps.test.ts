// tests/small-gaps.test.ts — 2026-12-22 small-gaps pass:
// 1. shell "Undo last change" descriptor persisted server-side (survives
//    hard refresh; dispatch reverses, clears, fails gracefully when stale)
// 2. product edit records its inverse (UI form saves via updateProduct)
// 3. vet sign-off reverse (undoSignOffProduct)
// 4. per-row reminder Delete + restoreReminder
// 5. light-mode brand gradient contrast ≥ 4.5:1 with white text
// 6. reminders send instantly from the composer (sendNow)
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  __store,
  demoUserForRole,
  getLastChange,
  setCurrentUserSeed,
  type Appointment,
  type MessageTemplate,
  type Product,
  type Reminder,
} from '@/lib/data';
import {
  adjustStock,
  clearLastChange,
  confirmBooking,
  createReminder,
  createTemplate,
  deleteReminder,
  deleteTemplate,
  restoreReminder,
  signOffProduct,
  undoBookingDecision,
  undoLastChange,
  undoSignOffProduct,
  updateProduct,
} from '@/lib/actions';

let appointmentsSnap: Appointment[];
let productsSnap: Product[];
let remindersSnap: Reminder[];
let templatesSnap: MessageTemplate[];

beforeEach(() => {
  appointmentsSnap = structuredClone(__store.appointments);
  productsSnap = structuredClone(__store.products);
  remindersSnap = structuredClone(__store.reminders);
  templatesSnap = structuredClone(__store.messageTemplates);
  __store.lastChange = null;
  setCurrentUserSeed(demoUserForRole('admin'));
});

afterEach(() => {
  __store.appointments.length = 0;
  __store.appointments.push(...appointmentsSnap);
  __store.products.length = 0;
  __store.products.push(...productsSnap);
  __store.reminders.length = 0;
  __store.reminders.push(...remindersSnap);
  __store.messageTemplates.length = 0;
  __store.messageTemplates.push(...templatesSnap);
  __store.lastChange = null;
  setCurrentUserSeed(demoUserForRole('admin'));
});

function appointment(id: string): Appointment {
  return __store.appointments.find((a) => a.id === id)!;
}
function product(id: string): Product {
  return __store.products.find((p) => p.id === id)!;
}

describe('gap 1: last-change descriptor survives refresh', () => {
  it('a mutation records a descriptor; undoLastChange reverses and clears it', async () => {
    await confirmBooking('ap-req-1');
    expect(appointment('ap-req-1').status).toBe('confirmed');
    const desc = getLastChange();
    expect(desc).not.toBeNull();
    expect(desc!.label).toMatch(/confirmed/i);

    const res = await undoLastChange();
    expect(res.ok).toBe(true);
    expect(appointment('ap-req-1').status).toBe('requestPending');
    expect(getLastChange()).toBeNull();

    // Using undo clears it: a second dispatch has nothing to do.
    const again = await undoLastChange();
    expect(again.ok).toBe(false);
  });

  it('a newer change replaces the stored descriptor', async () => {
    await confirmBooking('ap-req-1');
    await confirmBooking('ap-req-2');
    const res = await undoLastChange();
    expect(res.ok).toBe(true);
    // Only the newest change (ap-req-2) was reversed.
    expect(appointment('ap-req-2').status).toBe('requestPending');
    expect(appointment('ap-req-1').status).toBe('confirmed');
  });

  it('stale descriptor fails gracefully with {ok:false}, never throws', async () => {
    await confirmBooking('ap-req-1');
    // Item changed again through a per-item Bring-back (pure reverse).
    await undoBookingDecision('ap-req-1');
    const res = await undoLastChange();
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.length).toBeGreaterThan(0);
    expect(getLastChange()).toBeNull();
  });

  it('clearLastChange consumes the descriptor (in-session undo path)', async () => {
    await confirmBooking('ap-req-1');
    await clearLastChange();
    expect(getLastChange()).toBeNull();
    const res = await undoLastChange();
    expect(res.ok).toBe(false);
    // The change itself is untouched — clearing only drops the offer.
    expect(appointment('ap-req-1').status).toBe('confirmed');
  });

  it('undoing via the reverse action itself clears instead of recording a redo', async () => {
    const created = await createTemplate({
      name: 'Gap test',
      channel: 'SMS',
      category: 'Health',
      body: 'Hi {{petName}}',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error(created.error);
    expect(getLastChange()).not.toBeNull();
    // Toast Undo path: calls the reverse action directly.
    const del = await deleteTemplate(created.template.id);
    expect(del.ok).toBe(true);
    // Slot cleared — not replaced with a restore (redo) descriptor.
    expect(getLastChange()).toBeNull();
  });

  it('adjustStock inverse uses the applied delta when clamped at 0', async () => {
    const before = product('pr1').stock;
    const res = await adjustStock('pr1', -(before + 5));
    expect(res.ok).toBe(true);
    expect(product('pr1').stock).toBe(0);
    const undo = await undoLastChange();
    expect(undo.ok).toBe(true);
    expect(product('pr1').stock).toBe(before);
  });
});

describe('gap 2: product edit inverse', () => {
  it('updateProduct records an inverse that restores previous values', async () => {
    const prev = { ...product('pr1') };
    const res = await updateProduct('pr1', {
      name: 'Renamed product',
      price: prev.price + 10,
      stock: prev.stock + 3,
      need: prev.need,
      category: prev.category,
    });
    expect(res.ok).toBe(true);
    expect(product('pr1').name).toBe('Renamed product');

    const undo = await undoLastChange();
    expect(undo.ok).toBe(true);
    expect(product('pr1').name).toBe(prev.name);
    expect(product('pr1').price).toBe(prev.price);
    expect(product('pr1').stock).toBe(prev.stock);
  });
});

describe('gap 3: vet sign-off reverse', () => {
  it('undoSignOffProduct clears the sign-off', async () => {
    await signOffProduct('pr6', 's1');
    expect(product('pr6').signoff).toBeDefined();
    const res = await undoSignOffProduct('pr6');
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error(res.error);
    expect(res.product.signoff).toBeUndefined();
    expect(product('pr6').signoff).toBeUndefined();
  });

  it('stale reverse (not signed off) returns {ok:false}, never throws', async () => {
    const res = await undoSignOffProduct('pr6');
    expect(res.ok).toBe(false);
    const unknown = await undoSignOffProduct('nope');
    expect(unknown.ok).toBe(false);
  });

  it('only roles that can sign off can reverse it', async () => {
    await signOffProduct('pr6', 's1');
    setCurrentUserSeed(demoUserForRole('staffGroomer'));
    await expect(undoSignOffProduct('pr6')).rejects.toThrow(/vet or admin/);
    expect(product('pr6').signoff).toBeDefined();
  });

  it('sign-off records a shell-undo descriptor', async () => {
    await signOffProduct('pr6', 's1');
    expect(getLastChange()).not.toBeNull();
    const undo = await undoLastChange();
    expect(undo.ok).toBe(true);
    expect(product('pr6').signoff).toBeUndefined();
  });
});

describe('gap 4: reminder delete + restore', () => {
  it('restoreReminder re-inserts a deleted reminder; duplicate restore fails gracefully', async () => {
    const target = __store.reminders[0];
    const snapshot = { ...target };
    const del = await deleteReminder(target.id);
    expect(del.ok).toBe(true);
    expect(__store.reminders.some((r) => r.id === target.id)).toBe(false);

    const back = await restoreReminder(snapshot);
    expect(back.ok).toBe(true);
    expect(__store.reminders.some((r) => r.id === target.id)).toBe(true);

    const dup = await restoreReminder(snapshot);
    expect(dup.ok).toBe(false);
  });

  it('deleting a reminder records a shell-undo descriptor that restores it', async () => {
    const target = __store.reminders[0];
    await deleteReminder(target.id);
    expect(getLastChange()).not.toBeNull();
    const undo = await undoLastChange();
    expect(undo.ok).toBe(true);
    expect(__store.reminders.some((r) => r.id === target.id)).toBe(true);
  });
});

describe('gap 6: reminders send instantly', () => {
  it('createReminder with sendNow lands as sent', async () => {
    const r = await createReminder({
      petId: 'p1',
      type: 'vaccine',
      label: 'Rabies due',
      dueAt: '2027-03-02',
      source: 'Reminder composer',
      sendNow: true,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) throw new Error(r.error);
    expect(r.reminder.status).toBe('sent');
  });

  it('createReminder without sendNow stays pending (default; UI paths pass sendNow)', async () => {
    const r = await createReminder({
      petId: 'p1',
      type: 'vaccine',
      label: 'Rabies due',
      dueAt: '2027-03-02',
      source: 'Rabies',
    });
    expect(r.ok).toBe(true);
    if (!r.ok) throw new Error(r.error);
    expect(r.reminder.status).toBe('pending');
  });
});

describe('gap 5: primary button contrast (HTML design port)', () => {
  function luminance(hex: string): number {
    const h = hex.replace('#', '');
    const rgb = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
    const lin = rgb.map((c) =>
      c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4),
    );
    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
  }
  function ratio(a: string, b: string): number {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  }

  it('on-brand text on the brand gradient stops is ≥ 4.5:1', () => {
    const css = readFileSync(join(process.cwd(), 'app/globals.css'), 'utf8');
    // Light-mode :root tokens + gradient (first definitions in the file).
    const light = css.slice(0, css.indexOf(':root[data-theme="dark"] {'));
    const token = (name: string): string => {
      const m = light.match(new RegExp(`${name}:\\s*(#[0-9A-Fa-f]{3,6})\\b`));
      if (!m) throw new Error(`token ${name} not found`);
      return m[1].length === 4 ? '#' + [...m[1].slice(1)].map((c) => c + c).join('') : m[1];
    };
    // HTML design: --grad-btn runs --brand -> --brand-strong with
    // --on-brand (#fff) label; both stops must clear AA for the label.
    expect(ratio(token('--on-brand'), token('--brand'))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(token('--on-brand'), token('--brand-strong'))).toBeGreaterThanOrEqual(4.5);
  });
});
