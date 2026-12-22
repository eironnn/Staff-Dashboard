// Shell "Undo last change" descriptor recording, shared by the seed
// actions (lib/actions.ts) and the API actions (lib/api-actions.ts).
// The descriptor lives in the store so the offer survives a hard refresh;
// undoLastChange() dispatches the named reverse action.

import { revalidatePath } from 'next/cache';
import { __store } from './data';

export function refresh(path: string): void {
  // revalidatePath throws outside a request scope (e.g. unit tests).
  try {
    revalidatePath(path);
  } catch {
    /* not in a request scope */
  }
}

/** Deep equality for plain JSON-shaped args (key order / undefined-safe). */
function plainEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => plainEqual(v, b[i]));
  }
  if (
    a !== null &&
    b !== null &&
    typeof a === 'object' &&
    typeof b === 'object' &&
    !Array.isArray(a) &&
    !Array.isArray(b)
  ) {
    const ao = a as Record<string, unknown>;
    const bo = b as Record<string, unknown>;
    const keys = new Set([...Object.keys(ao), ...Object.keys(bo)]);
    for (const k of keys) {
      if (!plainEqual(ao[k], bo[k])) return false;
    }
    return true;
  }
  return false;
}

/**
 * Record the inverse of the mutation that just succeeded. When the stored
 * descriptor already points at THIS call (same action + args), the call is
 * the undo of the recorded change, so consume the offer instead of
 * recording a redo. Pair actions (pause/resume, delete/restore, …) rely
 * on this.
 */
export function recordInverse(
  label: string,
  reverseAction: string,
  reverseArgs: unknown[],
  selfAction: string,
  selfArgs: unknown[],
): void {
  const slot = __store.lastChange;
  if (
    slot &&
    slot.descriptor.action === selfAction &&
    plainEqual(slot.descriptor.args, selfArgs)
  ) {
    slot.consumed = true;
    return;
  }
  __store.lastChange = {
    descriptor: { label, action: reverseAction, args: reverseArgs },
    consumed: false,
  };
}

export function consumeLastChange(): void {
  if (__store.lastChange) __store.lastChange.consumed = true;
}
