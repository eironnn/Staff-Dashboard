// Phase A — "Do this next" selection for the Today page.
//
// Pure and client-safe: no Date, no store reads. The caller passes the
// already-sorted queues (getTriageQueue is urgency-ordered; bookings,
// orders, and threads keep their getter order) and this picks the single
// most urgent item. Priority, in order:
//   1. first unreviewed triage case
//   2. first pending booking request
//   3. first order awaiting pickup
//   4. first unread inbox thread
// Anything else returns null ("All caught up"). Display names (pet,
// client, pickup code) are resolved by the caller via getPet/getOwner,
// so this module stays free of store imports and unit-testable.

import type { Appointment, Order, Thread, TriageCase } from './data';

export type DoNextKind = 'triage' | 'booking' | 'order' | 'inbox';

export interface DoNextItem {
  kind: DoNextKind;
  /** Id of the underlying record (triage case / appointment / order / thread). */
  id: string;
  /** Page the card links to. */
  href: string;
  /** Why this item is next, in plain language. */
  reason: string;
  /** True when the item needs urgent attention (destructive styling). */
  urgent: boolean;
}

export function pickDoNext(input: {
  triage: TriageCase[];
  bookings: Appointment[];
  orders: Order[];
  threads: Thread[];
}): DoNextItem | null {
  const triage = input.triage.find((t) => t.reviewStatus === 'new');
  if (triage) {
    return {
      kind: 'triage',
      id: triage.id,
      href: '/triage',
      reason:
        triage.urgency === 'urgent' || triage.urgency === 'high'
          ? `Urgent triage case still needs a verdict — ${triage.urgency} urgency.`
          : 'Triage case still needs a verdict.',
      urgent: triage.urgency === 'urgent' || triage.urgency === 'high',
    };
  }
  const booking = input.bookings.find((a) => a.status === 'requestPending');
  if (booking) {
    return {
      kind: 'booking',
      id: booking.id,
      href: '/bookings',
      reason: 'Booking request waiting for a confirm or decline decision.',
      urgent: false,
    };
  }
  const order = input.orders[0];
  if (order) {
    return {
      kind: 'order',
      id: order.id,
      href: '/orders',
      reason:
        order.status === 'readyForPickup'
          ? 'Order is ready and waiting to be picked up.'
          : 'Order is waiting to move toward pickup.',
      urgent: false,
    };
  }
  const thread = input.threads.find((t) => t.unread);
  if (thread) {
    return {
      kind: 'inbox',
      id: thread.id,
      href: `/inbox/${thread.id}`,
      reason: 'Unread message waiting for a reply.',
      urgent: false,
    };
  }
  return null;
}
