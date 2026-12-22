// tests/phase-d.test.ts — Phase D: graceful refund undo for the seed row.
// The seed refund rf1 points at order o1, whose status is `paid` (never
// `cancelled`): undoing it must return { ok: false, error } instead of
// throwing, so Billing can show the failure inline. No store mutation
// happens on this path, so no snapshot/restore is needed.
import { describe, it, expect } from 'vitest';
import { __store, getOrder } from '@/lib/data';
import { undoCancelOrder } from '@/lib/actions';

describe('seed refund undo fails gracefully (Phase D)', () => {
  it('undo of rf1 / o1 returns ok:false, does not throw, leaves data untouched', async () => {
    expect(getOrder('o1').status).toBe('paid');
    expect(__store.refunds.some((r) => r.id === 'rf1')).toBe(true);
    const refundsBefore = __store.refunds.length;
    const back = await undoCancelOrder('o1');
    expect(back).toEqual({ ok: false, error: 'This refund cannot be undone — the order is not cancelled.' });
    expect(getOrder('o1').status).toBe('paid');
    expect(__store.refunds.length).toBe(refundsBefore);
    expect(__store.refunds.some((r) => r.id === 'rf1')).toBe(true);
  });

  it('undo of an unknown order returns ok:false instead of throwing', async () => {
    const back = await undoCancelOrder('no-such-order');
    expect(back.ok).toBe(false);
  });
});
