// tests/phase-k2.test.ts — Phase K3+K4: purchase-order stock movement +
// undo, batch expiry flagging, template preview + CRUD, and the restricted
// sign-off vet/admin guard (plan §1.2 matrix).
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  __store,
  addDaysISO,
  batchExpiryStatus,
  demoUserForRole,
  fillTemplateBody,
  getMessageTemplates,
  getProductBatches,
  SEED_TODAY,
  previewTemplate,
  setCurrentUserSeed,
  upsertIntoList,
  type MessageTemplate,
  type Product,
  type ProductBatch,
  type PurchaseOrder,
} from '@/lib/data';
import {
  addProduct,
  createPurchaseOrder,
  createTemplate,
  deleteTemplate,
  markPurchaseOrderReceived,
  restoreTemplate,
  sendPurchaseOrder,
  signOffProduct,
  unmarkPurchaseOrderReceived,
  updateTemplate,
} from '@/lib/actions';

let productsSnap: Product[];
let batchesSnap: ProductBatch[];
let posSnap: PurchaseOrder[];
let templatesSnap: MessageTemplate[];

beforeEach(() => {
  productsSnap = structuredClone(__store.products);
  batchesSnap = structuredClone(__store.productBatches);
  posSnap = structuredClone(__store.purchaseOrders);
  templatesSnap = structuredClone(__store.messageTemplates);
  setCurrentUserSeed(demoUserForRole('admin'));
});

afterEach(() => {
  __store.products.length = 0;
  __store.products.push(...productsSnap);
  __store.productBatches.length = 0;
  __store.productBatches.push(...batchesSnap);
  __store.purchaseOrders.length = 0;
  __store.purchaseOrders.push(...posSnap);
  __store.messageTemplates.length = 0;
  __store.messageTemplates.push(...templatesSnap);
  setCurrentUserSeed(demoUserForRole('admin'));
});

function stockOf(id: string): number {
  return __store.products.find((p) => p.id === id)!.stock;
}

describe('K3: purchase-order receive adds stock, undo restores', () => {
  it('mark received adds line qty; undo subtracts it and returns to sent', async () => {
    const before = stockOf('pr6'); // 9 in the seed
    const res = await markPurchaseOrderReceived('po2'); // 10 × pr6
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error(`expected success: ${res.error}`);
    expect(res.po.status).toBe('received');
    expect(stockOf('pr6')).toBe(before + 10);

    const undo = await unmarkPurchaseOrderReceived('po2');
    expect(undo.ok).toBe(true);
    if (!undo.ok) throw new Error(`expected success: ${undo.error}`);
    expect(undo.po.status).toBe('sent');
    expect(stockOf('pr6')).toBe(before);
  });

  it('draft POs cannot be marked received; received POs cannot be marked again', async () => {
    const draft = await markPurchaseOrderReceived('po1');
    expect(draft.ok).toBe(false);
    const again = await markPurchaseOrderReceived('po3'); // seed is received
    expect(again.ok).toBe(false);
    const unmarkDraft = await unmarkPurchaseOrderReceived('po1');
    expect(unmarkDraft.ok).toBe(false);
  });

  it('unknown PO returns {ok:false} without throwing', async () => {
    expect((await markPurchaseOrderReceived('nope')).ok).toBe(false);
    expect((await sendPurchaseOrder('nope')).ok).toBe(false);
  });

  it('composer path: create draft → send → receive → undo', async () => {
    const before = stockOf('pr3');
    const created = await createPurchaseOrder({
      supplierId: 'sp1',
      lines: [{ productId: 'pr3', qty: 5, unitPrice: 290 }],
    });
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error(`expected success: ${created.error}`);
    expect(created.po.status).toBe('draft');

    const sent = await sendPurchaseOrder(created.po.id);
    expect(sent.ok).toBe(true);
    if (!sent.ok) throw new Error(`expected success: ${sent.error}`);
    expect(sent.po.status).toBe('sent');

    const received = await markPurchaseOrderReceived(created.po.id);
    expect(received.ok).toBe(true);
    if (!received.ok) throw new Error(`expected success: ${received.error}`);
    expect(stockOf('pr3')).toBe(before + 5);

    const undo = await unmarkPurchaseOrderReceived(created.po.id);
    expect(undo.ok).toBe(true);
    if (!undo.ok) throw new Error(`expected success: ${undo.error}`);
    expect(stockOf('pr3')).toBe(before);
  });

  it('create validates supplier, lines, and quantities', async () => {
    expect((await createPurchaseOrder({ supplierId: 'nope', lines: [] })).ok).toBe(false);
    expect((await createPurchaseOrder({ supplierId: 'sp1', lines: [] })).ok).toBe(false);
    expect(
      (
        await createPurchaseOrder({
          supplierId: 'sp1',
          lines: [{ productId: 'pr1', qty: 0, unitPrice: 100 }],
        })
      ).ok,
    ).toBe(false);
  });

  it('addProduct creates a product; optional expiry creates a batch', async () => {
    const res = await addProduct({
      name: 'Test Kibble',
      need: 'Food',
      price: 500,
      stock: 12,
      expiry: addDaysISO(SEED_TODAY, 90),
    });
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error(`expected success: ${res.error}`);
    expect(__store.products.some((p) => p.id === res.product.id)).toBe(true);
    expect(res.batch).toBeDefined();
    expect(res.batch!.productId).toBe(res.product.id);
    expect(batchExpiryStatus(res.batch!.expiry)).toBe('ok');

    const plain = await addProduct({ name: 'No Expiry', need: 'Toys', price: 100, stock: 3 });
    expect(plain.ok).toBe(true);
    if (!plain.ok) throw new Error(`expected success: ${plain.error}`);
    expect(plain.batch).toBeUndefined();

    expect((await addProduct({ name: '  ', need: 'Food', price: 1, stock: 1 })).ok).toBe(false);
  });
});

describe('K3: expiry watch flags', () => {
  it('one batch expired, two expiring soon, sorted by expiry', () => {
    const batches = getProductBatches();
    expect(batches.length).toBeGreaterThanOrEqual(6);
    const expired = batches.filter((b) => batchExpiryStatus(b.expiry) === 'expired');
    const expiring = batches.filter((b) => batchExpiryStatus(b.expiry) === 'expiring');
    expect(expired).toHaveLength(1);
    expect(expired[0].batchCode).toBe('SF-2407');
    expect(expiring).toHaveLength(2);
    // Sorted soonest first: the expired batch comes first.
    expect(batches[0].id).toBe(expired[0].id);
    expect(batches.map((b) => b.expiry)).toEqual(
      [...batches.map((b) => b.expiry)].sort(),
    );
  });

  it('status boundaries: past = expired, ≤30 days = expiring, else ok', () => {
    // Relative to SEED_TODAY (the current clinic day).
    expect(batchExpiryStatus(addDaysISO(SEED_TODAY, -1))).toBe('expired');
    expect(batchExpiryStatus(SEED_TODAY)).toBe('expiring');
    expect(batchExpiryStatus(addDaysISO(SEED_TODAY, 30))).toBe('expiring'); // +30d
    expect(batchExpiryStatus(addDaysISO(SEED_TODAY, 31))).toBe('ok'); // +31d
  });
});

describe('K4: message templates', () => {
  it('fillTemplateBody is pure against the body (SSR/client agree even when the client store lacks the template)', () => {
    // A template created via server action exists only in the server store;
    // the client fills the body from props/state instead of looking it up.
    const body = 'Hi {{ownerName}}! {{petName}} visit on {{date}}.';
    const text = fillTemplateBody(body, 'p1');
    expect(text).not.toContain('{{');
    expect(text).toContain('Biscuit');
    expect(text).toContain('Maria Santos');
    // Seed template: pure fill matches the id-based lookup exactly.
    const seed = getMessageTemplates().find((t) => t.id === 'mt1');
    expect(seed).toBeDefined();
    expect(fillTemplateBody(seed!.body, 'p1')).toBe(previewTemplate('mt1', 'p1'));
  });

  it('upsertIntoList: replaces when present, appends when the id was deleted (Undo path)', () => {
    const a = { id: 'a', name: 'A' };
    const b = { id: 'b', name: 'B' };
    // Replace path (edit flow).
    const replaced = upsertIntoList([a, b], { id: 'a', name: 'A2' });
    expect(replaced).toHaveLength(2);
    expect(replaced[0].name).toBe('A2');
    // Append path (Undo of delete: id is missing after the filter-out).
    const afterDelete = [a, b].filter((x) => x.id !== 'b');
    const restored = upsertIntoList(afterDelete, { id: 'b', name: 'B' });
    expect(restored).toHaveLength(2);
    expect(restored.some((x) => x.id === 'b')).toBe(true);
    // No duplicate when already present.
    expect(upsertIntoList([a, b], { id: 'a', name: 'A3' })).toHaveLength(2);
  });

  it('create → update → delete → restore roundtrip', async () => {
    const created = await createTemplate({
      name: 'Checkup nudge',
      channel: 'SMS',
      category: 'Health',
      body: 'Hi {{ownerName}}! {{petName}} is due for a checkup on {{date}}.',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error(`expected success: ${created.error}`);
    expect(__store.messageTemplates.some((t) => t.id === created.template.id)).toBe(true);

    const updated = await updateTemplate(created.template.id, {
      name: 'Checkup nudge v2',
      channel: 'Both',
    });
    expect(updated.ok).toBe(true);
    if (!updated.ok) throw new Error(`expected success: ${updated.error}`);
    expect(updated.template.name).toBe('Checkup nudge v2');
    expect(updated.template.channel).toBe('Both');

    const deleted = await deleteTemplate(created.template.id);
    expect(deleted.ok).toBe(true);
    if (!deleted.ok) throw new Error(`expected success: ${deleted.error}`);
    expect(__store.messageTemplates.some((t) => t.id === created.template.id)).toBe(false);

    // Undo path: restore.
    const restored = await restoreTemplate(deleted.template);
    expect(restored.ok).toBe(true);
    expect(__store.messageTemplates.some((t) => t.id === created.template.id)).toBe(true);
  });

  it('validation returns {ok:false} without throwing', async () => {
    expect(
      (await createTemplate({ name: 'x', channel: 'SMS', category: 'Health', body: 'no placeholder' })).ok,
    ).toBe(false);
    expect(
      (await createTemplate({ name: '  ', channel: 'SMS', category: 'Health', body: 'Hi {{petName}}' })).ok,
    ).toBe(false);
    expect((await updateTemplate('nope', { name: 'x' })).ok).toBe(false);
    expect((await deleteTemplate('nope')).ok).toBe(false);
  });
});

describe('restricted sign-off stays vet/admin (plan §1.2 matrix)', () => {
  it('staffGroomer cannot sign off', async () => {
    setCurrentUserSeed(demoUserForRole('staffGroomer'));
    await expect(signOffProduct('pr6', 's1')).rejects.toThrow(/vet or admin/);
  });

  it('vet and admin can sign off; the signer must be a vet', async () => {
    setCurrentUserSeed(demoUserForRole('vet'));
    const viaVet = await signOffProduct('pr6', 's1');
    expect(viaVet.signoff!.by).toBe('s1');

    setCurrentUserSeed(demoUserForRole('admin'));
    await expect(signOffProduct('pr6', 's2')).rejects.toThrow(/vet/); // s2 is not a vet
  });

  it('unknown product and non-restricted product still throw', async () => {
    setCurrentUserSeed(demoUserForRole('admin'));
    await expect(signOffProduct('nope', 's1')).rejects.toThrow(/Unknown product/);
    await expect(signOffProduct('pr1', 's1')).rejects.toThrow(/not restricted/);
  });
});
