// tests/po-undo-reminder-instant.test.ts — 2026-12-22 follow-ups:
// 1. purchase-order creation Undo really deletes the draft PO
//    (deletePurchaseOrder + restorePurchaseOrder + shell descriptor)
// 2. pet-profile "Set reminder" sends instantly, like the composer
//    (instant-send is global per Joanne; UI passes sendNow — pinned here
//    at the action level, copy checked in MedicalRecords by grep test)
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  __store,
  demoUserForRole,
  getLastChange,
  setCurrentUserSeed,
  type Product,
  type PurchaseOrder,
  type Reminder,
} from '@/lib/data';
import {
  createPurchaseOrder,
  createReminder,
  deletePurchaseOrder,
  markPurchaseOrderReceived,
  restorePurchaseOrder,
  sendPurchaseOrder,
  undoLastChange,
} from '@/lib/actions';

let posSnap: PurchaseOrder[];
let productsSnap: Product[];
let remindersSnap: Reminder[];

beforeEach(() => {
  posSnap = structuredClone(__store.purchaseOrders);
  productsSnap = structuredClone(__store.products);
  remindersSnap = structuredClone(__store.reminders);
  __store.lastChange = null;
  setCurrentUserSeed(demoUserForRole('admin'));
});

afterEach(() => {
  __store.purchaseOrders.length = 0;
  __store.purchaseOrders.push(...posSnap);
  __store.products.length = 0;
  __store.products.push(...productsSnap);
  __store.reminders.length = 0;
  __store.reminders.push(...remindersSnap);
  __store.lastChange = null;
  setCurrentUserSeed(demoUserForRole('admin'));
});

const NEW_PO = {
  supplierId: 'sp1',
  lines: [{ productId: 'pr1', qty: 5, unitPrice: 100 }],
};

describe('fix 1: purchase-order creation undo', () => {
  it('create then deletePurchaseOrder restores the exact prior state', async () => {
    const before = structuredClone(__store.purchaseOrders);
    const stockBefore = __store.products.find((p) => p.id === 'pr1')!.stock;

    const created = await createPurchaseOrder(NEW_PO);
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error(created.error);
    expect(created.po.status).toBe('draft');
    expect(__store.purchaseOrders).toHaveLength(before.length + 1);

    const del = await deletePurchaseOrder(created.po.id);
    expect(del.ok).toBe(true);
    expect(__store.purchaseOrders).toEqual(before);
    expect(__store.products.find((p) => p.id === 'pr1')!.stock).toBe(stockBefore);
  });

  it('creating a PO records a shell descriptor; undoLastChange deletes it', async () => {
    const created = await createPurchaseOrder(NEW_PO);
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error(created.error);

    const desc = getLastChange();
    expect(desc).not.toBeNull();
    expect(desc!.label).toMatch(/created/i);

    const undo = await undoLastChange();
    expect(undo.ok).toBe(true);
    expect(__store.purchaseOrders.some((p) => p.id === created.po.id)).toBe(false);
    // Offer consumed — a second undo has nothing to reverse.
    expect(getLastChange()).toBeNull();
  });

  it('deleting a PO records a restore descriptor; shell undo brings the draft back', async () => {
    const created = await createPurchaseOrder(NEW_PO);
    if (!created.ok) throw new Error(created.error);
    // Simulate the toast Undo path: direct delete consumes the create offer
    // and must not record a redo; a later standalone delete records restore.
    await deletePurchaseOrder(created.po.id);
    expect(getLastChange()).toBeNull();

    const del = await deletePurchaseOrder('po1'); // seeded draft
    expect(del.ok).toBe(true);
    expect(__store.purchaseOrders.some((p) => p.id === 'po1')).toBe(false);

    const undo = await undoLastChange();
    expect(undo.ok).toBe(true);
    const back = __store.purchaseOrders.find((p) => p.id === 'po1');
    expect(back).toBeDefined();
    expect(back!.status).toBe('draft');
    expect(back!.lines).toEqual(posSnap.find((p) => p.id === 'po1')!.lines);
  });

  it('stale/duplicate delete and duplicate restore fail gracefully', async () => {
    const missing = await deletePurchaseOrder('po-nope');
    expect(missing.ok).toBe(false);

    const created = await createPurchaseOrder(NEW_PO);
    if (!created.ok) throw new Error(created.error);
    const snapshot = structuredClone(created.po);
    const dup = await restorePurchaseOrder(snapshot);
    expect(dup.ok).toBe(false);

    await deletePurchaseOrder(created.po.id);
    const again = await deletePurchaseOrder(created.po.id);
    expect(again.ok).toBe(false);
  });

  it('a sent or received PO cannot be deleted — graceful error, state untouched', async () => {
    const created = await createPurchaseOrder(NEW_PO);
    if (!created.ok) throw new Error(created.error);
    await sendPurchaseOrder(created.po.id);

    const delSent = await deletePurchaseOrder(created.po.id);
    expect(delSent.ok).toBe(false);
    expect(__store.purchaseOrders.find((p) => p.id === created.po.id)!.status).toBe('sent');

    const stockBefore = __store.products.find((p) => p.id === 'pr1')!.stock;
    await markPurchaseOrderReceived(created.po.id);
    expect(__store.products.find((p) => p.id === 'pr1')!.stock).toBe(stockBefore + 5);

    const delReceived = await deletePurchaseOrder(created.po.id);
    expect(delReceived.ok).toBe(false);
    // Stock added by receipt is NOT silently clawed back by a delete attempt.
    expect(__store.products.find((p) => p.id === 'pr1')!.stock).toBe(stockBefore + 5);
    expect(__store.purchaseOrders.find((p) => p.id === created.po.id)!.status).toBe('received');
  });
});

describe('fix 2: pet-profile reminder sends instantly', () => {
  it('the vaccine-reminder creation the pet profile uses lands as sent', async () => {
    const r = await createReminder({
      petId: 'p1',
      type: 'vaccine',
      label: 'Rabies due',
      dueAt: '2027-03-02',
      source: 'Rabies',
      sendNow: true,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) throw new Error(r.error);
    expect(r.reminder.status).toBe('sent');
  });

  it('MedicalRecords passes sendNow and no longer claims pending/scheduled copy', () => {
    const src = readFileSync(
      join(process.cwd(), 'components/medical/MedicalRecords.tsx'),
      'utf8',
    );
    expect(src).toMatch(/createReminder\(\{[\s\S]{0,300}?sendNow:\s*true/);
    expect(src).not.toMatch(/Reminder set/);
    expect(src).not.toMatch(/label="Set reminder"/);
  });
});
