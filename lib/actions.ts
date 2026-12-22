'use server';

// Staff mutations against the seed store (lib/data.ts `__store`).
// Seed-stage only: the store resets on redeploy. When a backend exists,
// these bodies become API/DB calls with the same signatures.

import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import {
  __store,
  ANNOUNCEMENT_AUDIENCE_LABEL,
  availability,
  demoUserForRole,
  getCurrentUser,
  getInvoices,
  getOrder,
  getOwner,
  getOwners,
  getPet,
  getProductBatches,
  getProducts,
  getService,
  getThreadsAssignedTo,
  LEAVE_KIND_LABEL,
  NOTIFICATION_KINDS,
  nowManilaISO,
  petCode,
  QUEUE_STAGE_LABEL,
  REMINDER_TYPES,
  resolveProductCategory,
  ROLE_LABEL,
  settings,
  type Announcement,
  type Appointment,
  type Branch,
  type ChatAuthor,
  type ClinicalRole,
  type ClinicNotification,
  type DayClose,
  type DemoUser,
  type Invoice,
  type LeaveRequest,
  type MessageTemplate,
  type NotificationKind,
  type Order,
  type Owner,
  type PaymentMethod,
  type PermissionOverrides,
  type Pet,
  type Product,
  type ProductBatch,
  type PurchaseOrder,
  type PurchaseOrderLine,
  type QueueStage,
  type RecurringRule,
  type Refund,
  type Reminder,
  rowsToCsv,
  type ReminderType,
  type Species,
  type StaffRole,
  type Supplier,
  type TeamMember,
  type TemplateChannel,
  type Thread,
  type ThreadMessage,
  type TriageCase,
  type UserProfile,
  type Verdict,
  type VisitNote,
  type VisitNoteInput,
  type WaitingEntry,
  type WaitlistEntry,
} from './data';
import {
  ACCESS_ROLE_LABEL,
  CAPABILITY_LABEL,
  CRITICAL_CAPABILITIES,
  can,
  isAccessRole,
  isPermissionEditable,
  notificationVisible,
  PERMISSION_MATRIX,
  requireAdmin,
  visibleNotifications,
  type AccessRole,
  type Capability,
} from './access';
import { DEMO_ROLE_COOKIE } from './session';

function refresh(path: string): void {
  // revalidatePath throws outside a request scope (e.g. unit tests);
  // the store mutation is the source of truth either way.
  try {
    revalidatePath(path);
  } catch {
    /* not in a request scope */
  }
}

// ---------------------------------------------------------------------------
// Shell "Undo last change" descriptor (2026-12-22 small-gaps pass).
//
// The toast + shell control undo through client closures, which die on a
// hard refresh. So every forward mutation ALSO records a serializable
// descriptor of its inverse (reverse action name + JSON args) in the store;
// the shell layout seeds the control from it per request, and
// undoLastChange() dispatches it after a refresh. Per-item Bring-back
// buttons remain the third layer. A newer change replaces the descriptor;
// using undo (any layer) consumes it.
// ---------------------------------------------------------------------------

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
 * the undo of the recorded change — a toast/shell closure invoking the
 * reverse action directly — so consume the offer instead of recording a
 * redo. Pair actions (pause/resume, delete/restore, …) rely on this.
 */
function recordInverse(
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

function consumeLastChange(): void {
  if (__store.lastChange) __store.lastChange.consumed = true;
}

/**
 * Drop the shell undo offer without reversing anything. The client calls
 * this when an in-session undo (toast or shell closure) runs, so a later
 * hard refresh cannot resurrect an already-used undo.
 */
export async function clearLastChange(): Promise<void> {
  consumeLastChange();
}

// ---------------------------------------------------------------------------
// Capability gates (2026-12-22 audit items 1-4).
//
// Every mutation action checks the capability matrix (lib/access.ts,
// roles-editor overrides included) before touching the store. Auth
// failure throws — the billing/medical precedent; validation and
// stale-state races keep their {ok:false,error} contract. Admin-only
// families keep assertAdmin (their cells are locked non-editable, so
// the two checks are equivalent); exports keep assertAdmin by design
// (bulk export is not a domain capability).
// ---------------------------------------------------------------------------

async function requireCapability(cap: Capability): Promise<DemoUser> {
  const u = await currentActor();
  if (!can(u.role, cap)) {
    throw new Error(
      `Not permitted: ${CAPABILITY_LABEL[cap]} is not available for the ${ACCESS_ROLE_LABEL[u.role]} role.`,
    );
  }
  return u;
}

async function requireAnyCapability(
  caps: readonly Capability[],
): Promise<DemoUser> {
  const u = await currentActor();
  if (!caps.some((cap) => can(u.role, cap))) {
    throw new Error(
      `Not permitted: ${caps.map((c) => CAPABILITY_LABEL[c]).join(' / ')} is not available for the ${ACCESS_ROLE_LABEL[u.role]} role.`,
    );
  }
  return u;
}

/** Booking decisions: capability + service-line rule. Staff & Groomer
 *  decide GROOMING bookings only (service role 'groomer'); clinical
 *  bookings (vet / vetAssistant services) are doctor/admin. */
async function requireBookingDecision(a: Appointment): Promise<DemoUser> {
  const u = await requireCapability('bookings');
  if (u.role === 'staffGroomer' && getService(a.serviceId).role !== 'groomer') {
    throw new Error(
      'Not permitted: Staff & Groomer can only decide grooming bookings; clinical bookings are for the doctor or admin.',
    );
  }
  return u;
}

/** Same service-line rule for recurring rules (keyed by serviceId). */
async function requireRecurringDecision(serviceId: string): Promise<DemoUser> {
  const u = await requireCapability('bookings');
  if (u.role === 'staffGroomer' && getService(serviceId).role !== 'groomer') {
    throw new Error(
      'Not permitted: Staff & Groomer can only manage grooming schedules; clinical schedules are for the doctor or admin.',
    );
  }
  return u;
}

/** Availability: own hours need availabilityOwn, anyone else's need
 *  availabilityOthers (admin-only). Admin has no staffId, so admin
 *  always takes the others branch. */
async function requireAvailabilityEdit(staffId: string): Promise<DemoUser> {
  const u = await currentActor();
  const cap: Capability =
    u.staffId === staffId ? 'availabilityOwn' : 'availabilityOthers';
  if (!can(u.role, cap)) {
    throw new Error(
      `Not permitted: ${CAPABILITY_LABEL[cap]} is not available for the ${ACCESS_ROLE_LABEL[u.role]} role.`,
    );
  }
  return u;
}

function findAppointment(id: string): Appointment {
  const a = __store.appointments.find((x) => x.id === id);
  if (!a) throw new Error(`Unknown appointment ${id}`);
  return a;
}

/** Confirm a booking request. Only requestPending appointments can be confirmed. */
export async function confirmBooking(id: string): Promise<void> {
  const a = findAppointment(id);
  await requireBookingDecision(a);
  if (a.status !== 'requestPending') {
    throw new Error(`Cannot confirm appointment ${id} with status ${a.status}`);
  }
  a.status = 'confirmed';
  recordInverse(
    `Booking for ${getPet(a.petId)?.name ?? 'pet'} confirmed.`,
    'undoBookingDecision',
    [id],
    'confirmBooking',
    [id],
  );
  refresh('/appointments');
}

/** Decline a booking request. Only requestPending appointments can be declined. */
export async function declineBooking(id: string, reason?: string): Promise<void> {
  const a = findAppointment(id);
  await requireBookingDecision(a);
  if (a.status !== 'requestPending') {
    throw new Error(`Cannot decline appointment ${id} with status ${a.status}`);
  }
  a.status = 'cancelled';
  if (reason) a.cancelNote = reason;
  recordInverse(
    `Booking for ${getPet(a.petId)?.name ?? 'pet'} declined.`,
    'undoBookingDecision',
    [id],
    'declineBooking',
    [id],
  );
  refresh('/appointments');
}

function findTriageCase(id: string): TriageCase {
  const t = __store.triageQueue.find((x) => x.id === id);
  if (!t) throw new Error(`Unknown triage case ${id}`);
  return t;
}

// Phase C: pre-verdict snapshot so undo restores urgency as well as status.
// In-memory only, like the rest of the seed store (resets on redeploy).
const triageVerdictSnap = new Map<string, { urgency: TriageCase['urgency'] }>();
function snapTriageVerdict(t: TriageCase): void {
  if (!triageVerdictSnap.has(t.id)) triageVerdictSnap.set(t.id, { urgency: t.urgency });
}

/**
 * Record a staff verdict on a triage case. A case can only be reviewed once —
 * reviewing an already-reviewed case throws.
 */
export async function recordVerdict(
  id: string,
  verdict: Verdict,
  note: string,
  staffId: string,
): Promise<void> {
  await requireCapability('triageConfirm');
  const t = findTriageCase(id);
  if (t.reviewStatus === 'reviewed') {
    throw new Error(`Triage case ${id} was already reviewed`);
  }
  snapTriageVerdict(t);
  t.reviewStatus = 'reviewed';
  t.verdict = verdict;
  t.verdictBy = staffId;
  t.verdictNote = note;
  t.verdictAt = new Date().toISOString();
  recordInverse(
    `Verdict recorded for ${getPet(t.petId)?.name ?? 'pet'}.`,
    'undoTriageVerdict',
    [id],
    'recordVerdict',
    [id],
  );
  refresh('/triage');
}

/** Append a staff reply to a thread and mark it read. Throws on unknown thread.
 * Returns the created message so the UI can offer Delete (the honest
 * reversal of a sent reply — a sent message cannot be unsent). */
export async function sendStaffReply(
  threadId: string,
  text: string,
  author: ChatAuthor,
): Promise<ThreadMessage> {
  await requireCapability('inbox');
  const t = __store.threads.find((x) => x.id === threadId);
  if (!t) throw new Error(`Unknown thread ${threadId}`);
  const msg: ThreadMessage = {
    id: `m${__store.threadMessages.length + 1}`,
    threadId,
    author,
    text,
    at: new Date().toISOString(),
    kind: 'text',
    sentByMe: false,
  };
  __store.threadMessages.push(msg);
  t.lastMessage = msg;
  t.unread = false;
  recordInverse('Reply sent.', 'deleteStaffReply', [threadId, msg.id], 'sendStaffReply', [threadId]);
  refresh(`/inbox/${threadId}`);
  refresh('/inbox');
  return msg;
}

/** Reschedule a booking request to a new start time (ISO local string). */
export async function rescheduleBooking(id: string, newStart: string): Promise<void> {
  const a = findAppointment(id);
  await requireBookingDecision(a);
  if (a.status !== 'requestPending') {
    throw new Error(`Cannot reschedule appointment ${id} with status ${a.status}`);
  }
  const prevStart = a.start;
  a.start = newStart;
  recordInverse(
    `Booking for ${getPet(a.petId)?.name ?? 'pet'} moved.`,
    'undoRescheduleBooking',
    [id, prevStart],
    'rescheduleBooking',
    [id, newStart],
  );
  refresh('/bookings');
  refresh('/appointments');
}

/**
 * Undo a reschedule: restore the ORIGINAL start time recorded by the caller
 * at reschedule time (rescheduling back is the revert mechanism — the store
 * keeps no time history). Only requestPending appointments can be restored.
 */
export async function undoRescheduleBooking(id: string, originalStart: string): Promise<void> {
  const a = findAppointment(id);
  await requireBookingDecision(a);
  if (a.status !== 'requestPending') {
    throw new Error(`Cannot restore the time for appointment ${id} with status ${a.status}`);
  }
  a.start = originalStart;
  refresh('/bookings');
  refresh('/appointments');
}

/** Undo a confirm/decline decision: back to requestPending. */
export async function undoBookingDecision(id: string): Promise<void> {
  const a = findAppointment(id);
  await requireBookingDecision(a);
  if (a.status !== 'confirmed' && a.status !== 'cancelled') {
    throw new Error(`Nothing to undo for appointment ${id}`);
  }
  a.status = 'requestPending';
  a.cancelNote = undefined;
  refresh('/bookings');
  refresh('/appointments');
}

/** Override a triage case's urgency and record an adjusted verdict. */
export async function overrideUrgency(
  id: string,
  urgency: TriageCase['urgency'],
  note: string,
  staffId: string,
): Promise<void> {
  await requireCapability('triageOverride');
  const t = findTriageCase(id);
  if (t.reviewStatus === 'reviewed') {
    throw new Error(`Triage case ${id} was already reviewed`);
  }
  if (!note.trim()) throw new Error('Add a note so the clinic team knows why.');
  snapTriageVerdict(t);
  t.urgency = urgency;
  t.reviewStatus = 'reviewed';
  t.verdict = 'adjusted';
  t.verdictBy = staffId;
  t.verdictNote = note.trim();
  t.verdictAt = new Date().toISOString();
  recordInverse(
    `Urgency adjusted for ${getPet(t.petId)?.name ?? 'pet'}.`,
    'undoTriageVerdict',
    [id],
    'overrideUrgency',
    [id],
  );
  refresh('/triage');
}

function tomorrowAtTen(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T10:00:00`;
}

/**
 * Escalate a triage case. 'booking' creates a booking request for the pet and
 * records an adjusted verdict; 'callback' records the verdict with a callback note.
 */
export async function escalateTriage(
  id: string,
  kind: 'booking' | 'callback',
  note: string,
  staffId: string,
): Promise<void> {
  await requireCapability('triageOverride');
  const t = findTriageCase(id);
  if (t.reviewStatus === 'reviewed') {
    throw new Error(`Triage case ${id} was already reviewed`);
  }
  snapTriageVerdict(t);
  if (kind === 'booking') {
    __store.appointments.push({
      id: `ap-esc-${id}`,
      petId: t.petId,
      serviceId: 'sv1',
      staffId: 's1',
      start: tomorrowAtTen(),
      durationMinutes: 30,
      status: 'requestPending',
      price: 850,
      sickPet: true,
      triageSummary: t.summary,
    });
  }
  t.reviewStatus = 'reviewed';
  t.verdict = 'adjusted';
  t.verdictBy = staffId;
  t.verdictNote =
    kind === 'booking'
      ? `Escalated to booking. ${note.trim()}`
      : `Callback requested. ${note.trim()}`;
  t.verdictAt = new Date().toISOString();
  recordInverse(
    kind === 'booking' ? 'Escalated to booking.' : 'Callback requested.',
    'undoTriageVerdict',
    [id],
    'escalateTriage',
    [id],
  );
  refresh('/triage');
  refresh('/bookings');
}

/** Undo a triage verdict: back to the unreviewed queue. Also removes the
 * appointment escalateTriage pushed for this case (and only that one), and
 * restores the pre-verdict urgency when one was snapshotted. Returns the
 * restored case so the caller can display the restored urgency (previously
 * void, so pages patched only reviewStatus/verdict fields and kept showing
 * the overridden urgency). Callers that ignore the value are unaffected. */
export async function undoTriageVerdict(id: string): Promise<TriageCase> {
  await requireAnyCapability(['triageConfirm', 'triageOverride']);
  const t = findTriageCase(id);
  if (t.reviewStatus !== 'reviewed') {
    throw new Error(`Nothing to undo for triage case ${id}`);
  }
  t.reviewStatus = 'new';
  t.verdict = undefined;
  t.verdictBy = undefined;
  t.verdictNote = undefined;
  t.verdictAt = undefined;
  const snap = triageVerdictSnap.get(id);
  if (snap) {
    t.urgency = snap.urgency;
    triageVerdictSnap.delete(id);
  }
  const esc = __store.appointments.findIndex((a) => a.id === `ap-esc-${id}`);
  if (esc >= 0) __store.appointments.splice(esc, 1);
  refresh('/triage');
  refresh('/bookings');
  refresh('/appointments');
  return t;
}

// ---------------------------------------------------------------- orders

const ORDER_FLOW = ['paid', 'preparing', 'readyForPickup', 'pickedUp'] as const;

export interface StockAdjustment {
  productId: string;
  name: string;
  qty: number;
}

// Phase C: in-memory snapshots for order reversals (same lifetime as the
// seed store). pickupPrev: status before pickup; cancelSnap: status before
// cancel + the refund record created, + whether stock was restocked.
const orderPickupPrev = new Map<string, string>();
const orderCancelSnap = new Map<
  string,
  { prevStatus: string; refundId: string; restocked: boolean }
>();

/**
 * Deduct one order's line quantities from product stock. Unknown products
 * are skipped (reported, never a crash) — a missing catalogue row must not
 * block a handoff. Stock never goes below 0.
 */
function deductOrderStock(orderId: string): {
  deducted: StockAdjustment[];
  skipped: string[];
} {
  const o = getOrder(orderId);
  const deducted: StockAdjustment[] = [];
  const skipped: string[] = [];
  for (const l of o.lines) {
    const p = __store.products.find((x) => x.id === l.productId);
    if (!p) {
      skipped.push(l.productId);
      continue;
    }
    p.stock = Math.max(0, p.stock - l.qty);
    deducted.push({ productId: p.id, name: p.name, qty: l.qty });
  }
  return { deducted, skipped };
}

/** Reverse of deductOrderStock: add the quantities back. */
function restockOrderLines(orderId: string): StockAdjustment[] {
  const o = getOrder(orderId);
  const restocked: StockAdjustment[] = [];
  for (const l of o.lines) {
    const p = __store.products.find((x) => x.id === l.productId);
    if (!p) continue;
    p.stock += l.qty;
    restocked.push({ productId: p.id, name: p.name, qty: l.qty });
  }
  return restocked;
}

/** Advance an order one step: paid → preparing → readyForPickup → pickedUp.
 * Reaching pickedUp deducts stock (same as verifyPickupCode). Returns the
 * deduction summary so the UI can name the stock update. */
export async function advanceOrder(id: string): Promise<{
  order: Order;
  deducted: StockAdjustment[];
  skipped: string[];
}> {
  await requireCapability('ordersAdvance');
  const o = getOrder(id);
  const i = (ORDER_FLOW as readonly string[]).indexOf(o.status);
  if (i < 0 || i >= ORDER_FLOW.length - 1) {
    throw new Error(`Order ${id} cannot advance from ${o.status}`);
  }
  const next = ORDER_FLOW[i + 1];
  let result: { deducted: StockAdjustment[]; skipped: string[] } = {
    deducted: [],
    skipped: [],
  };
  if (next === 'pickedUp') {
    orderPickupPrev.set(id, o.status);
    result = deductOrderStock(id);
  }
  o.status = next;
  recordInverse(
    next === 'pickedUp' ? 'Order picked up.' : 'Order advanced.',
    next === 'pickedUp' ? 'undoPickupOrder' : 'stepBackOrder',
    [id],
    'advanceOrder',
    [id],
  );
  refresh('/orders');
  refresh('/inventory');
  return { order: { ...o }, ...result };
}

/** Step an order back one advance step (preparing → paid, ready → preparing).
 * Picked-up orders use undoPickupOrder instead, so stock is restored. */
export async function stepBackOrder(id: string): Promise<{ order: Order }> {
  await requireCapability('ordersAdvance');
  const o = getOrder(id);
  const i = (ORDER_FLOW as readonly string[]).indexOf(o.status);
  if (i <= 0) {
    throw new Error(`Order ${id} cannot step back from ${o.status}`);
  }
  if (o.status === 'pickedUp') {
    throw new Error('Use undoPickupOrder for a picked-up order so stock is restored.');
  }
  o.status = ORDER_FLOW[i - 1];
  recordInverse('Order stepped back.', 'advanceOrder', [id], 'stepBackOrder', [id]);
  refresh('/orders');
  return { order: { ...o } };
}

/** Complete handoff when the customer reads back the right pickup code.
 * Deducts stock (see deductOrderStock) and returns the summary for the
 * confirmation message. */
export async function verifyPickupCode(
  id: string,
  code: string,
): Promise<{ order: Order; deducted: StockAdjustment[]; skipped: string[] }> {
  await requireCapability('ordersAdvance');
  const o = getOrder(id);
  if (o.status === 'pickedUp' || o.status === 'cancelled') {
    throw new Error(`Order ${id} is already ${o.status}`);
  }
  if (code.trim().toUpperCase() !== o.pickupCode.toUpperCase()) {
    throw new Error('That code does not match this order.');
  }
  orderPickupPrev.set(id, o.status);
  const result = deductOrderStock(id);
  o.status = 'pickedUp';
  recordInverse('Order picked up.', 'undoPickupOrder', [id], 'verifyPickupCode', [id]);
  refresh('/orders');
  refresh('/inventory');
  return { order: { ...o }, ...result };
}

/**
 * Undo a pickup: back to the pre-pickup status (readyForPickup unless the
 * order was verified from an earlier step) and the deducted stock is
 * restored. Returns the restored lines for the confirmation message.
 */
export async function undoPickupOrder(id: string): Promise<{
  order: Order;
  deducted: StockAdjustment[];
}> {
  await requireCapability('ordersAdvance');
  const o = getOrder(id);
  if (o.status !== 'pickedUp') {
    throw new Error(`Order ${id} is not picked up.`);
  }
  const restocked = restockOrderLines(id);
  o.status = (orderPickupPrev.get(id) as Order['status']) ?? 'readyForPickup';
  orderPickupPrev.delete(id);
  refresh('/orders');
  refresh('/inventory');
  return { order: { ...o }, deducted: restocked };
}

/**
 * Cancel (and refund) an order. The UI confirms first. A picked-up order
 * can be cancelled as a return: its items are restocked (they left the
 * shelf at pickup). A not-yet-picked-up order was never deducted, so no
 * restock happens — only the refund record. Either way a refund record is
 * posted to Billing's refund history for the order total, so Billing
 * totals move with the order.
 */
export async function cancelOrder(id: string): Promise<{ refund: Refund; order: Order }> {
  await requireCapability('ordersCancelRefund');
  const o = getOrder(id);
  if (o.status === 'cancelled') {
    throw new Error(`Order ${id} cannot be cancelled from ${o.status}`);
  }
  const me = await currentActor();
  const wasPickedUp = o.status === 'pickedUp';
  const restocked = wasPickedUp ? restockOrderLines(id).length > 0 : false;
  const prevStatus = o.status;
  o.status = 'cancelled';
  const refund: Refund = {
    id: `rf-${id}-${__store.refunds.length + 1}`,
    orderId: id,
    amount: o.lines.reduce((s, l) => s + l.qty * l.unitPrice, 0),
    reason: `Order ${id} cancelled and refunded`,
    at: nowManilaISO(),
    by: me.name,
  };
  __store.refunds.push(refund);
  orderCancelSnap.set(id, { prevStatus, refundId: refund.id, restocked });
  recordInverse('Order cancelled and refunded.', 'undoCancelOrder', [id], 'cancelOrder', [id]);
  refresh('/orders');
  refresh('/inventory');
  refresh('/billing');
  return { refund, order: { ...o } };
}

/**
 * Undo a cancel/refund: the order returns to its pre-cancel status, the
 * refund record is removed from Billing history, and any restock is
 * reversed (items deducted again). Same { ok, error } contract as
 * closeDay: a stale UI (e.g. Billing's seed refund, whose order was never
 * cancelled) gets a graceful failure, never a thrown server-action error
 * that production redacts into a minified error page.
 */
export async function undoCancelOrder(id: string): Promise<
  | { ok: true; status: string; order: Order; refundId?: string }
  | { ok: false; error: string }
> {
  await requireCapability('ordersCancelRefund');
  let o: Order;
  try {
    o = getOrder(id);
  } catch {
    return { ok: false, error: 'That order could not be found.' };
  }
  if (o.status !== 'cancelled') {
    return {
      ok: false,
      error: 'This refund cannot be undone — the order is not cancelled.',
    };
  }
  const snap = orderCancelSnap.get(id);
  const prevStatus = (snap?.prevStatus as Order['status']) ?? 'paid';
  if (snap?.restocked) deductOrderStock(id);
  if (snap) {
    const ri = __store.refunds.findIndex((r) => r.id === snap.refundId);
    if (ri >= 0) __store.refunds.splice(ri, 1);
    orderCancelSnap.delete(id);
  }
  o.status = prevStatus;
  refresh('/orders');
  refresh('/inventory');
  refresh('/billing');
  return { ok: true, status: prevStatus, order: { ...o }, refundId: snap?.refundId };
}

// ---------------------------------------------------------------- inbox

/** Assign a thread to a staff member. */
export async function assignThread(threadId: string, staffId: string): Promise<void> {
  await requireCapability('inbox');
  const t = __store.threads.find((x) => x.id === threadId);
  if (!t) throw new Error(`Unknown thread ${threadId}`);
  const prevAssignee = t.assigneeId ?? null;
  t.assigneeId = staffId;
  recordInverse(
    'Thread assigned.',
    'restoreThreadAssignment',
    [threadId, prevAssignee],
    'assignThread',
    [threadId, staffId],
  );
  refresh(`/inbox/${threadId}`);
  refresh('/inbox');
}

// ---------------------------------------------------------------- availability

/** Replace a staff member's weekly hours. */
export async function updateWeeklyHours(
  staffId: string,
  days: { day: number; enabled: boolean; blocks: { start: string; end: string }[] }[],
): Promise<void> {
  await requireAvailabilityEdit(staffId);
  const prevDays = applyWeeklyHours(staffId, days);
  recordInverse(
    'Availability updated.',
    'restoreWeeklyHours',
    [staffId, prevDays],
    'updateWeeklyHours',
    [staffId, days],
  );
}

/** Shared weekly-hours write; returns the previous days. The restore path
 * uses this directly so undoing never records a redo descriptor. */
function applyWeeklyHours(
  staffId: string,
  days: { day: number; enabled: boolean; blocks: { start: string; end: string }[] }[],
): { day: number; enabled: boolean; blocks: { start: string; end: string }[] }[] {
  const a = availability.find((x) => x.staffId === staffId);
  if (!a) throw new Error(`No availability for staff ${staffId}`);
  const prevDays = structuredClone(a.days);
  a.days = days;
  refresh('/availability');
  refresh('/team');
  return prevDays;
}

// ---------------------------------------------------------------- inventory

/**
 * Vet sign-off releasing a restricted product. Restricted to vet/admin per
 * the §1.2 matrix (inventorySignoff); the signer must be a vet staff member.
 * Returns the updated product so the client sets state from the return value.
 */
export async function signOffProduct(id: string, staffId: string): Promise<Product> {
  const actor = await currentActor();
  if (!can(actor.role, 'inventorySignoff'))
    throw new Error('Only a vet or admin can sign off a restricted product.');
  const signer = __store.staff.find((s) => s.id === staffId);
  if (!signer || signer.role !== 'vet')
    throw new Error('Sign-off must come from a vet.');
  const p = __store.products.find((x) => x.id === id);
  if (!p) throw new Error(`Unknown product ${id}`);
  if (!p.restricted) throw new Error(`${p.name} is not restricted`);
  p.signoff = { by: staffId, at: nowManilaISO() };
  recordInverse(
    `${p.name} released.`,
    'undoSignOffProduct',
    [id],
    'signOffProduct',
    [id, staffId],
  );
  refresh('/inventory');
  return p;
}

/**
 * Undo a vet sign-off: the restricted product goes back to unreleased.
 * Same role gate as signOffProduct (inventorySignoff); stale state (not
 * signed off / unknown product) returns { ok: false } instead of throwing,
 * per the result contract for actions reachable from a stale UI.
 * signOffProduct writes no audit entry, so neither does the reverse.
 */
export async function undoSignOffProduct(
  id: string,
): Promise<{ ok: true; product: Product } | { ok: false; error: string }> {
  const actor = await currentActor();
  if (!can(actor.role, 'inventorySignoff'))
    throw new Error('Only a vet or admin can sign off a restricted product.');
  const p = __store.products.find((x) => x.id === id);
  if (!p) return { ok: false, error: `Unknown product ${id}.` };
  if (!p.signoff) return { ok: false, error: `${p.name} is not signed off.` };
  p.signoff = undefined;
  refresh('/inventory');
  return { ok: true, product: p };
}

// ---------------------------------------------------------------- Phase K3: inventory expansions (expiry, suppliers, POs)

let productSeq = 0;
let batchSeq = 0;
let poSeq = 0;

function assertTemplateChannel(
  c: string,
): asserts c is TemplateChannel {
  if (c !== 'SMS' && c !== 'Push' && c !== 'Both')
    throw new Error('Pick a channel.');
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Add a product. All three roles manage inventory per the §1.2 matrix
 * (inventoryManage). An optional expiry date creates the first batch so the
 * product shows up in Expiry watch immediately. Returns the product and the
 * created batch (if any) so the client sets state from the return value.
 */
export async function addProduct(input: {
  name: string;
  need: string;
  /** Phase L category; when absent, mapped from the legacy need label. */
  category?: string;
  price: number;
  stock: number;
  expiry?: string;
}): Promise<
  | { ok: true; product: Product; batch?: ProductBatch }
  | { ok: false; error: string }
> {
  await requireCapability('inventoryManage');
  const name = input.name.trim();
  if (!name) return { ok: false, error: 'Enter a product name.' };
  const need = input.need.trim();
  if (!need) return { ok: false, error: 'Pick a category.' };
  if (!(input.price >= 0)) return { ok: false, error: 'Enter a valid price.' };
  if (!Number.isInteger(input.stock) || input.stock < 0)
    return { ok: false, error: 'Enter a valid stock count.' };
  if (input.expiry && !DATE_RE.test(input.expiry))
    return { ok: false, error: 'Enter a valid expiry date.' };
  const product: Product = {
    id: `pr-new-${++productSeq}`,
    name,
    price: input.price,
    stock: input.stock,
    restricted: false,
    need,
    category: resolveProductCategory(input),
  };
  __store.products.push(product);
  let batch: ProductBatch | undefined;
  if (input.expiry) {
    batch = {
      id: `b-new-${++batchSeq}`,
      productId: product.id,
      batchCode: `B-${input.expiry.replaceAll('-', '')}-${productSeq}`,
      expiry: input.expiry,
      qty: input.stock,
    };
    __store.productBatches.push(batch);
  }
  recordInverse(
    `Product “${product.name}” added.`,
    'deleteProduct',
    [product.id],
    'addProduct',
    [product.id],
  );
  refresh('/inventory');
  return batch ? { ok: true, product, batch } : { ok: true, product };
}

function findPurchaseOrder(id: string): PurchaseOrder | undefined {
  return __store.purchaseOrders.find((x) => x.id === id);
}

/**
 * Create a purchase order. Starts as a draft; `sendPurchaseOrder` sends it
 * to the supplier. All three roles can manage inventory (§1.2).
 */
export async function createPurchaseOrder(input: {
  supplierId: string;
  lines: { productId: string; qty: number; unitPrice: number }[];
}): Promise<{ ok: true; po: PurchaseOrder } | { ok: false; error: string }> {
  await requireCapability('inventoryManage');
  const supplier: Supplier | undefined = __store.suppliers.find(
    (s) => s.id === input.supplierId,
  );
  if (!supplier) return { ok: false, error: 'Choose a supplier.' };
  const lines: PurchaseOrderLine[] = [];
  for (const l of input.lines) {
    const product = __store.products.find((p) => p.id === l.productId);
    if (!product)
      return { ok: false, error: 'One of the lines has an unknown product.' };
    if (!Number.isInteger(l.qty) || l.qty <= 0)
      return { ok: false, error: 'Line quantities must be at least 1.' };
    if (!(l.unitPrice >= 0))
      return { ok: false, error: 'Enter a valid unit price.' };
    lines.push({ productId: l.productId, qty: l.qty, unitPrice: l.unitPrice });
  }
  if (lines.length === 0)
    return { ok: false, error: 'Add at least one line item.' };
  const po: PurchaseOrder = {
    id: `po-new-${++poSeq}`,
    supplierId: input.supplierId,
    lines,
    status: 'draft',
    createdAt: nowManilaISO(),
  };
  __store.purchaseOrders.push(po);
  recordInverse(
    `PO ${po.id} created as a draft.`,
    'deletePurchaseOrder',
    [po.id],
    'createPurchaseOrder',
    [po.id],
  );
  refresh('/inventory');
  return { ok: true, po };
}

/** Send a draft PO to the supplier. The UI's 5s Undo calls unsendPurchaseOrder. */
export async function sendPurchaseOrder(
  id: string,
): Promise<{ ok: true; po: PurchaseOrder } | { ok: false; error: string }> {
  await requireCapability('inventoryManage');
  const po = findPurchaseOrder(id);
  if (!po) return { ok: false, error: `Unknown purchase order ${id}.` };
  if (po.status !== 'draft')
    return { ok: false, error: 'Only draft orders can be sent.' };
  po.status = 'sent';
  recordInverse(`PO ${id} sent to supplier.`, 'unsendPurchaseOrder', [id], 'sendPurchaseOrder', [id]);
  refresh('/inventory');
  return { ok: true, po };
}

/** Return a sent PO to draft (Undo of sendPurchaseOrder). */
export async function unsendPurchaseOrder(
  id: string,
): Promise<{ ok: true; po: PurchaseOrder } | { ok: false; error: string }> {
  await requireCapability('inventoryManage');
  const po = findPurchaseOrder(id);
  if (!po) return { ok: false, error: `Unknown purchase order ${id}.` };
  if (po.status !== 'sent')
    return { ok: false, error: 'That order is no longer sent.' };
  po.status = 'draft';
  refresh('/inventory');
  return { ok: true, po };
}

/**
 * Mark a sent PO received: line quantities are added to product stock. The
 * UI offers 5s Undo via unmarkPurchaseOrderReceived. Returns the touched
 * products so the client sets state from the return value.
 */
export async function markPurchaseOrderReceived(
  id: string,
): Promise<
  | { ok: true; po: PurchaseOrder; products: Product[] }
  | { ok: false; error: string }
> {
  await requireCapability('inventoryManage');
  const po = findPurchaseOrder(id);
  if (!po) return { ok: false, error: `Unknown purchase order ${id}.` };
  if (po.status !== 'sent')
    return { ok: false, error: 'Only sent orders can be marked received.' };
  const touched: Product[] = [];
  for (const l of po.lines) {
    const p = __store.products.find((x) => x.id === l.productId);
    if (!p)
      return { ok: false, error: `Unknown product ${l.productId} on this order.` };
    p.stock += l.qty;
    touched.push(p);
  }
  po.status = 'received';
  recordInverse(
    `PO ${id} received — stock updated.`,
    'unmarkPurchaseOrderReceived',
    [id],
    'markPurchaseOrderReceived',
    [id],
  );
  refresh('/inventory');
  return { ok: true, po, products: touched };
}

/** Undo of mark received: subtracts the quantities, back to sent. */
export async function unmarkPurchaseOrderReceived(
  id: string,
): Promise<
  | { ok: true; po: PurchaseOrder; products: Product[] }
  | { ok: false; error: string }
> {
  await requireCapability('inventoryManage');
  const po = findPurchaseOrder(id);
  if (!po) return { ok: false, error: `Unknown purchase order ${id}.` };
  if (po.status !== 'received')
    return { ok: false, error: 'That order is not marked received.' };
  const touched: Product[] = [];
  for (const l of po.lines) {
    const p = __store.products.find((x) => x.id === l.productId);
    if (!p)
      return { ok: false, error: `Unknown product ${l.productId} on this order.` };
    p.stock = Math.max(0, p.stock - l.qty);
    touched.push(p);
  }
  po.status = 'sent';
  refresh('/inventory');
  return { ok: true, po, products: touched };
}

/**
 * Delete a draft PO (the Undo of createPurchaseOrder). Only drafts:
 * a sent PO must be unsent first and a received PO's receipt undone
 * first, so stock added by receipt is never silently clawed back —
 * each step keeps its own reverse. Records a restore descriptor so
 * the shell control can bring the draft back after a refresh. Same
 * access as createPurchaseOrder (all three roles, §1.2).
 */
export async function deletePurchaseOrder(
  id: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireCapability('inventoryManage');
  const i = __store.purchaseOrders.findIndex((x) => x.id === id);
  if (i < 0) return { ok: false, error: `Unknown purchase order ${id}.` };
  const po = __store.purchaseOrders[i];
  if (po.status === 'sent')
    return {
      ok: false,
      error: 'That order was already sent — unsend it before deleting.',
    };
  if (po.status === 'received')
    return {
      ok: false,
      error: 'That order was already received — undo the receipt before deleting.',
    };
  const [gone] = __store.purchaseOrders.splice(i, 1);
  recordInverse(
    `PO ${id} deleted.`,
    'restorePurchaseOrder',
    [{ ...gone, lines: gone.lines.map((l) => ({ ...l })) }],
    'deletePurchaseOrder',
    [id],
  );
  refresh('/inventory');
  return { ok: true };
}

/** Re-insert a deleted draft PO (Undo of deletePurchaseOrder). Same
 * pattern as restoreReminder: a duplicate restore fails gracefully. */
export async function restorePurchaseOrder(
  po: PurchaseOrder,
): Promise<{ ok: true; po: PurchaseOrder } | { ok: false; error: string }> {
  await requireCapability('inventoryManage');
  if (__store.purchaseOrders.some((x) => x.id === po.id))
    return { ok: false, error: 'That purchase order is already there.' };
  const restored: PurchaseOrder = {
    ...po,
    lines: po.lines.map((l) => ({ ...l })),
  };
  __store.purchaseOrders.push(restored);
  refresh('/inventory');
  return { ok: true, po: restored };
}

// ---------------------------------------------------------------- Phase K4: message templates

let templateSeq = 0;

function findTemplate(id: string): MessageTemplate | undefined {
  return __store.messageTemplates.find((x) => x.id === id);
}

function validateTemplateInput(input: {
  name?: string;
  channel?: string;
  body?: string;
}): { name?: string; channel?: TemplateChannel; body?: string } | string {
  if (input.name !== undefined && !input.name.trim())
    return 'Enter a template name.';
  if (input.body !== undefined && !input.body.trim())
    return 'Enter a message body.';
  if (input.body !== undefined && !input.body.includes('{{petName}}'))
    return 'Include the {{petName}} placeholder in the body.';
  let channel: TemplateChannel | undefined;
  if (input.channel !== undefined) {
    try {
      assertTemplateChannel(input.channel);
    } catch {
      return 'Pick a channel.';
    }
    channel = input.channel;
  }
  return {
    name: input.name?.trim(),
    channel,
    body: input.body,
  };
}

/**
 * Create a message template. All three roles manage reminders (§1.2).
 * Returns the template so the client sets state from the return value.
 */
export async function createTemplate(input: {
  name: string;
  channel: TemplateChannel;
  category: string;
  body: string;
}): Promise<
  | { ok: true; template: MessageTemplate }
  | { ok: false; error: string }
> {
  await requireCapability('reminders');
  const v = validateTemplateInput(input);
  if (typeof v === 'string') return { ok: false, error: v };
  const template: MessageTemplate = {
    id: `mt-new-${++templateSeq}`,
    name: v.name ?? input.name.trim(),
    channel: v.channel ?? input.channel,
    category: input.category.trim() || 'General',
    body: input.body,
  };
  __store.messageTemplates.push(template);
  recordInverse(
    `Template “${template.name}” created.`,
    'deleteTemplate',
    [template.id],
    'createTemplate',
    [template.id],
  );
  refresh('/reminders');
  return { ok: true, template };
}

/** Update a template (name / channel / category / body). */
export async function updateTemplate(
  id: string,
  patch: {
    name?: string;
    channel?: TemplateChannel;
    category?: string;
    body?: string;
  },
): Promise<
  | { ok: true; template: MessageTemplate }
  | { ok: false; error: string }
> {
  await requireCapability('reminders');
  const t = findTemplate(id);
  if (!t) return { ok: false, error: `Unknown template ${id}.` };
  const v = validateTemplateInput(patch);
  if (typeof v === 'string') return { ok: false, error: v };
  const prev = { name: t.name, channel: t.channel, category: t.category, body: t.body };
  if (v.name !== undefined) t.name = v.name;
  if (v.channel !== undefined) t.channel = v.channel;
  if (patch.category !== undefined) t.category = patch.category.trim() || 'General';
  if (v.body !== undefined) t.body = v.body;
  recordInverse('Template updated.', 'updateTemplate', [id, prev], 'updateTemplate', [id, patch]);
  refresh('/reminders');
  return { ok: true, template: t };
}

/** Delete a template. The UI's 5s Undo calls restoreTemplate. */
export async function deleteTemplate(
  id: string,
): Promise<
  | { ok: true; template: MessageTemplate }
  | { ok: false; error: string }
> {
  await requireCapability('reminders');
  const i = __store.messageTemplates.findIndex((x) => x.id === id);
  if (i < 0) return { ok: false, error: `Unknown template ${id}.` };
  const [t] = __store.messageTemplates.splice(i, 1);
  recordInverse(
    `Template “${t.name}” deleted.`,
    'restoreTemplate',
    [{ ...t }],
    'deleteTemplate',
    [id],
  );
  refresh('/reminders');
  return { ok: true, template: t };
}

/** Re-insert a deleted template (Undo of deleteTemplate). */
export async function restoreTemplate(
  template: MessageTemplate,
): Promise<
  | { ok: true; template: MessageTemplate }
  | { ok: false; error: string }
> {
  await requireCapability('reminders');
  if (findTemplate(template.id))
    return { ok: false, error: 'That template is already there.' };
  __store.messageTemplates.push(template);
  refresh('/reminders');
  return { ok: true, template };
}

// ---------------------------------------------------------------- settings

/** Toggle a notification preference. Legacy clinic-wide keys; the Settings
 * UI now uses the per-role `updateNotificationPref` below. Kept working
 * (covered by phase2-actions tests). Admin only. */
export async function updateNotification(
  key: 'bookingRequests' | 'triageAlerts' | 'pickupReady',
  value: boolean,
): Promise<void> {
  await assertAdmin();
  const prev = settings.notifications[key];
  settings.notifications[key] = value;
  recordInverse(
    'Notification setting changed.',
    'updateNotification',
    [key, prev],
    'updateNotification',
    [key, value],
  );
  refresh('/settings');
}

/** Update clinic profile fields. Admin only (plan §1.2: settingsClinic). */
export async function updateClinicProfile(
  patch: Partial<{ name: string; phone: string; address: string; hours: string }>,
): Promise<void> {
  await assertAdmin();
  const prev = Object.fromEntries(
    Object.keys(patch).map((k) => [k, settings.clinic[k as keyof typeof patch]]),
  );
  Object.assign(settings.clinic, patch);
  recordInverse('Clinic profile updated.', 'updateClinicProfile', [prev], 'updateClinicProfile', [patch]);
  refresh('/settings');
}

/** Update booking preferences. Admin only (plan §1.2: settingsClinic). */
export async function updateBookingPrefs(patch: Partial<{ slotMinutes: number; reminderLeadHours: number }>): Promise<void> {
  await assertAdmin();
  const prev = Object.fromEntries(
    Object.keys(patch).map((k) => [k, settings.booking[k as keyof typeof patch]]),
  );
  Object.assign(settings.booking, patch);
  recordInverse('Booking preferences updated.', 'updateBookingPrefs', [prev], 'updateBookingPrefs', [patch]);
  refresh('/settings');
}

// ---------------------------------------------------------------- Phase I: per-role settings

function assertNotificationKind(kind: unknown): asserts kind is NotificationKind {
  if (!(NOTIFICATION_KINDS as readonly unknown[]).includes(kind)) {
    throw new Error(`Unknown notification type ${String(kind)}`);
  }
}

/**
 * Flip one notification-type preference for the acting role's own record.
 * Returns the role's updated preference record so the client sets state
 * from the action result (no re-read of the store).
 */
export async function updateNotificationPref(
  kind: NotificationKind,
  value: boolean,
): Promise<Record<NotificationKind, boolean>> {
  await requireCapability('settingsSelf');
  const me = await currentActor();
  assertNotificationKind(kind);
  if (typeof value !== 'boolean') throw new Error('Invalid preference value.');
  const prev = __store.notificationPrefs[me.role][kind];
  __store.notificationPrefs[me.role][kind] = value;
  recordInverse(
    'Notification preference changed.',
    'updateNotificationPref',
    [kind, prev],
    'updateNotificationPref',
    [kind, value],
  );
  refresh('/settings');
  refresh('/notifications');
  return { ...__store.notificationPrefs[me.role] };
}

/**
 * Reset the acting role's notification preferences to all-on. The Undo
 * path is `restoreNotificationPrefs` with the snapshot the UI kept.
 * Returns the role's updated record for client state.
 */
export async function resetNotificationPrefs(): Promise<
  Record<NotificationKind, boolean>
> {
  await requireCapability('settingsSelf');
  const me = await currentActor();
  const next: Record<NotificationKind, boolean> = {
    booking: true,
    triage: true,
    inbox: true,
    order: true,
    inventory: true,
    reminder: true,
    announcement: true,
    team: true,
  };
  const prev = { ...__store.notificationPrefs[me.role] };
  __store.notificationPrefs[me.role] = next;
  recordInverse(
    'Notification preferences reset.',
    'restoreNotificationPrefs',
    [prev],
    'resetNotificationPrefs',
    [],
  );
  refresh('/settings');
  refresh('/notifications');
  return { ...next };
}

/**
 * Restore a snapshot of the acting role's preferences (the Undo of
 * resetNotificationPrefs). Every kind must be present and boolean —
 * unknown or partial payloads throw instead of silently merging.
 * Returns the role's updated record for client state.
 */
export async function restoreNotificationPrefs(
  prefs: Record<NotificationKind, boolean>,
): Promise<Record<NotificationKind, boolean>> {
  await requireCapability('settingsSelf');
  const me = await currentActor();
  const next: Record<NotificationKind, boolean> = {
    ...__store.notificationPrefs[me.role],
  };
  for (const kind of NOTIFICATION_KINDS) {
    const v = (prefs as Partial<Record<NotificationKind, boolean>>)[kind];
    if (typeof v !== 'boolean')
      throw new Error(`Invalid preference for ${kind}.`);
    next[kind] = v;
  }
  __store.notificationPrefs[me.role] = next;
  refresh('/settings');
  refresh('/notifications');
  return { ...next };
}

/**
 * Update the acting user's own profile (self-service only). There is no
 * target parameter, so this action can only ever touch the actor's own
 * role record — an admin cannot edit someone else's profile from Settings
 * (team management stays in /admin/team). Returns the updated profile so
 * the client sets state from the action result.
 */
export async function updateOwnProfile(patch: {
  name?: string;
  email?: string;
  phone?: string;
}): Promise<UserProfile> {
  await requireCapability('settingsSelf');
  const me = await currentActor();
  const p = __store.userProfiles[me.role];
  const name = patch.name === undefined ? p.name : patch.name.trim();
  const email = patch.email === undefined ? p.email : patch.email.trim();
  const phone = patch.phone === undefined ? p.phone : patch.phone.trim();
  if (!name) throw new Error('Enter your name.');
  if (!/^\S+@\S+\.\S+$/.test(email))
    throw new Error('Enter a valid email address.');
  if (!phone) throw new Error('Enter your phone number.');
  const prev = { name: p.name, email: p.email, phone: p.phone };
  Object.assign(p, { name, email, phone });
  recordInverse('Profile updated.', 'updateOwnProfile', [prev], 'updateOwnProfile', [patch]);
  logAdminAudit(
    me.name,
    'Updated own profile',
    ACCESS_ROLE_LABEL[me.role],
    'Name, email, or phone changed in Settings.',
  );
  refresh('/settings');
  return { ...p };
}

// ---------------------------------------------------------------- demo session (Phase F)

// Demo only — no real auth. The role survives navigation via the
// `cp-demo-role` cookie, which works after `npm run build` + `next start`.
// redirect() throws to navigate; it must stay outside any try/catch.

/** Demo sign-in from the /login account chooser: record the role, land on /. */
export async function signInAs(role: AccessRole): Promise<void> {
  if (!isAccessRole(role)) throw new Error(`Unknown role ${String(role)}`);
  // A different account must not inherit the previous one's undo offer.
  consumeLastChange();
  (await cookies()).set(DEMO_ROLE_COOKIE, role, {
    path: '/',
    maxAge: 60 * 60 * 24 * 30,
    sameSite: 'lax',
  });
  redirect('/');
}

/** Demo sign-out: clear the role cookie, back to the /login chooser. */
export async function signOut(): Promise<void> {
  consumeLastChange();
  (await cookies()).delete(DEMO_ROLE_COOKIE);
  redirect('/login');
}

// ---------------------------------------------------------------- admin workspace (Phase G)

// Every admin action re-checks the demo role and throws 'Admin only'
// otherwise. The single admin (Joanne) has no TeamMember row, so she can
// never appear in the roster or be deactivated — guardNotAdminTarget
// enforces the identity edge defensively.

/** Admin guard for all actions below. Resolves the acting user from the
 * demo session cookie (same as currentActor) and throws 'Admin only'
 * otherwise — so a forged or non-admin cookie can never pass in production. */
async function assertAdmin(): Promise<DemoUser> {
  const u = await currentActor();
  requireAdmin(u);
  return u;
}

/** The admin identity can never be a team-management target. */
function guardNotAdminTarget(me: DemoUser, m: TeamMember): void {
  if (me.role === 'admin' && (m.name === me.name || m.id === me.staffId)) {
    throw new Error('The single admin account cannot be changed here.');
  }
}

function findTeamMember(id: string): TeamMember {
  const m = __store.teamMembers.find((x) => x.id === id);
  if (!m) throw new Error(`Unknown team member ${id}`);
  return m;
}

/** Append-only audit write (admin + Phase H actions). Timestamps are Asia/Manila wall time. */
function logAdminAudit(
  actor: string,
  action: string,
  target: string,
  detail: string,
): void {
  __store.auditLog.push({
    id: `au-${__store.auditLog.length + 1}`,
    at: nowManilaISO(),
    actor,
    action,
    target,
    detail,
  });
}

function initialsFor(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .map((w) => w[0] ?? '')
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

let inviteSeq = 0;

/**
 * Invite a team member. `accessRole` is Doctor or Staff & Groomer only —
 * the admin role can never be granted. Returns the created member so the
 * UI can Undo (revokeInvite) without re-reading the store.
 */
export async function inviteStaffMember(input: {
  name: string;
  email: string;
  accessRole: ClinicalRole;
}): Promise<TeamMember> {
  const me = await assertAdmin();
  const name = input.name.trim();
  const email = input.email.trim();
  if (!name) throw new Error('Enter the team member\u2019s name.');
  if (!/^\S+@\S+\.\S+$/.test(email))
    throw new Error('Enter a valid email address.');
  if (input.accessRole !== 'vet' && input.accessRole !== 'staffGroomer')
    throw new Error(
      'Role must be Doctor or Staff & Groomer — the admin role cannot be granted.',
    );
  const member: TeamMember = {
    id: `s-inv-${++inviteSeq}`,
    name,
    role: input.accessRole === 'vet' ? 'vet' : 'vetAssistant',
    initials: initialsFor(name),
    focus:
      input.accessRole === 'vet' ? 'Veterinarian' : 'Clinic staff',
    years: 0,
    bio: '',
    contact: email,
    status: 'invited',
    invitedAt: nowManilaISO(),
    loginEmail: email,
  };
  __store.teamMembers.push(member);
  recordInverse(`${name} invited.`, 'revokeInvite', [member.id], 'inviteStaffMember', [member.id]);
  logAdminAudit(
    me.name,
    'Invited team member',
    name,
    `Invited as ${ACCESS_ROLE_LABEL[input.accessRole]} (${email}).`,
  );
  refresh('/admin/team');
  refresh('/team');
  return member;
}

/** Revoke a pending invite (the Undo of inviteStaffMember). */
export async function revokeInvite(id: string): Promise<void> {
  const me = await assertAdmin();
  const i = __store.teamMembers.findIndex((m) => m.id === id);
  if (i < 0) throw new Error(`Unknown team member ${id}`);
  const m = __store.teamMembers[i];
  if (m.status !== 'invited')
    throw new Error('Only pending invites can be revoked.');
  __store.teamMembers.splice(i, 1);
  logAdminAudit(
    me.name,
    'Revoked invite (undo)',
    m.name,
    `Invite to ${m.loginEmail ?? 'the new member'} revoked.`,
  );
  refresh('/admin/team');
  refresh('/team');
}

/**
 * Deactivate a team member. Blocked while inbox threads are assigned to
 * them — the UI prompts reassignment first; the action re-checks.
 */
export async function deactivateStaffMember(id: string): Promise<void> {
  const me = await assertAdmin();
  const m = findTeamMember(id);
  guardNotAdminTarget(me, m);
  if (m.status === 'deactivated')
    throw new Error(`${m.name} is already deactivated.`);
  const assigned = getThreadsAssignedTo(id);
  if (assigned.length > 0) {
    const titles = assigned.map((t) => t.title).join(', ');
    throw new Error(
      `Cannot deactivate ${m.name}: ${assigned.length} inbox thread(s) still assigned (${titles}). Reassign them first.`,
    );
  }
  m.status = 'deactivated';
  m.deactivatedAt = nowManilaISO();
  recordInverse(`${m.name} deactivated.`, 'reactivateStaffMember', [id], 'deactivateStaffMember', [id]);
  logAdminAudit(
    me.name,
    'Deactivated team member',
    m.name,
    'Access removed; hidden from inbox assignees and availability.',
  );
  refresh('/admin/team');
  refresh('/team');
  refresh('/inbox');
  refresh('/availability');
}

/** Reactivate a deactivated member (also the Undo of deactivateStaffMember). */
export async function reactivateStaffMember(id: string): Promise<void> {
  const me = await assertAdmin();
  const m = findTeamMember(id);
  guardNotAdminTarget(me, m);
  if (m.status !== 'deactivated')
    throw new Error(`${m.name} is not deactivated.`);
  m.status = 'active';
  m.deactivatedAt = undefined;
  recordInverse(`${m.name} reactivated.`, 'deactivateStaffMember', [id], 'reactivateStaffMember', [id]);
  logAdminAudit(me.name, 'Reactivated team member', m.name, 'Access restored.');
  refresh('/admin/team');
  refresh('/team');
  refresh('/inbox');
  refresh('/availability');
}

/** Change a member's clinical role (vet/vetAssistant/groomer — never admin). */
export async function updateStaffClinicalRole(
  id: string,
  role: StaffRole,
): Promise<void> {
  const { member, prev } = await applyStaffClinicalRole(id, role);
  recordInverse(
    `${member.name} role changed.`,
    'restoreStaffClinicalRole',
    [id, prev],
    'updateStaffClinicalRole',
    [id, role],
  );
}

/** Shared clinical-role write; returns the member + previous role. The
 * restore path uses this directly so undoing never records a redo. */
async function applyStaffClinicalRole(
  id: string,
  role: StaffRole,
): Promise<{ member: TeamMember; prev: StaffRole }> {
  const me = await assertAdmin();
  const m = findTeamMember(id);
  guardNotAdminTarget(me, m);
  if (role !== 'vet' && role !== 'vetAssistant' && role !== 'groomer')
    throw new Error(
      'Clinical role must be Veterinarian, Vet Assistant, or Groomer — never admin.',
    );
  const prev = m.role;
  m.role = role;
  logAdminAudit(
    me.name,
    'Updated clinical role',
    m.name,
    `${ROLE_LABEL[prev]} → ${ROLE_LABEL[role]}.`,
  );
  refresh('/admin/team');
  refresh('/team');
  return { member: m, prev };
}

const CLINICAL_ROLES: readonly ClinicalRole[] = ['vet', 'staffGroomer'];

/** Threads assigned to a staff member — read for the admin reassignment prompt. */
export async function getAssignedThreads(staffId: string): Promise<Thread[]> {
  await assertAdmin();
  return getThreadsAssignedTo(staffId);
}

/**
 * Save the roles-editor matrix. `input` carries the editable cells only;
 * locked cells (admin-only, clinical-authority) throw if tampered with.
 * Removing the last clinical holder of a critical permission throws —
 * the UI shows the same block before saving. Pass `{ undo: true }` for
 * the 5-second Undo path (restores the previous set).
 */
export async function savePermissions(
  input: Record<string, { vet?: boolean; staffGroomer?: boolean }>,
  opts?: { undo?: boolean },
): Promise<void> {
  const me = await assertAdmin();
  const next: PermissionOverrides = {};
  for (const [key, val] of Object.entries(input)) {
    if (!(key in PERMISSION_MATRIX))
      throw new Error(`Unknown capability ${key}`);
    const cap = key as Capability;
    const cell: Partial<Record<ClinicalRole, boolean>> = {};
    for (const role of CLINICAL_ROLES) {
      const v = val?.[role];
      if (v === undefined) continue;
      if (typeof v !== 'boolean')
        throw new Error(`Invalid value for ${key}/${role}`);
      if (!isPermissionEditable(cap, role))
        throw new Error(
          `${CAPABILITY_LABEL[cap]} is not editable for ${ACCESS_ROLE_LABEL[role]}.`,
        );
      cell[role] = v;
    }
    if (cell.vet !== undefined || cell.staffGroomer !== undefined)
      next[cap] = cell;
  }
  // Last-holder guard over clinical roles (the admin column is fixed and
  // always holds the critical permissions, so the editor must keep at
  // least one clinical role holding each of them).
  const proposed = (cap: Capability, role: ClinicalRole): boolean => {
    const o = next[cap]?.[role];
    return o !== undefined ? o : can(role, cap);
  };
  for (const cap of CRITICAL_CAPABILITIES) {
    const before = CLINICAL_ROLES.filter((r) => can(r, cap));
    const after = CLINICAL_ROLES.filter((r) => proposed(cap, r));
    if (before.length > 0 && after.length === 0) {
      throw new Error(
        `Cannot save: no role would keep \u201C${CAPABILITY_LABEL[cap]}\u201D. At least one of Doctor or Staff & Groomer must hold it.`,
      );
    }
  }
  const prevOverrides = structuredClone(__store.permissionOverrides);
  __store.permissionOverrides = next;
  recordInverse(
    'Permissions updated.',
    'savePermissions',
    [prevOverrides, { undo: true }],
    'savePermissions',
    [input, opts ?? null],
  );
  logAdminAudit(
    me.name,
    opts?.undo ? 'Undid permission change' : 'Updated role permissions',
    'Roles & permissions',
    opts?.undo
      ? 'Restored the previous permission set.'
      : 'Saved permission changes for Doctor and Staff & Groomer.',
  );
  refresh('/admin/roles');
  refresh('/');
}

// ---------------------------------------------------------------- announcements + notification center (Phase H)

// Demo actor for server actions: the cookie role when inside a request
// scope (the real demo sign-in), falling back to the seed user in unit
// tests, where setCurrentUserSeed drives the role. Shared by the admin
// guard (assertAdmin) and the Phase H actions.
async function currentActor(): Promise<DemoUser> {
  try {
    const raw = (await cookies()).get(DEMO_ROLE_COOKIE)?.value;
    if (isAccessRole(raw)) return demoUserForRole(raw);
  } catch {
    /* not in a request scope — unit tests use the seed */
  }
  return getCurrentUser();
}

function findAnnouncement(id: string): Announcement {
  const a = __store.announcements.find((x) => x.id === id);
  if (!a) throw new Error(`Unknown announcement ${id}`);
  return a;
}

let announcementSeq = 0;

/**
 * Save a new announcement draft. All three roles share the composer
 * (plan §1.2), so there is no admin guard — every action still writes an
 * audit entry.
 */
export async function saveAnnouncementDraft(input: {
  title: string;
  body: string;
  audience: Announcement['audience'];
}): Promise<Announcement> {
  await requireCapability('announcements');
  const me = await currentActor();
  const title = input.title.trim();
  const body = input.body.trim();
  if (!title) throw new Error('Give the announcement a title.');
  if (!body) throw new Error('Write the announcement body.');
  if (input.audience !== 'all' && input.audience !== 'app-users')
    throw new Error('Pick an audience.');
  const a: Announcement = {
    id: `an-new-${++announcementSeq}`,
    title,
    body,
    audience: input.audience,
    status: 'draft',
    createdAt: nowManilaISO(),
  };
  __store.announcements.push(a);
  recordInverse('Announcement draft saved.', 'deleteAnnouncement', [a.id], 'saveAnnouncementDraft', [a.id]);
  logAdminAudit(
    me.name,
    'Saved announcement draft',
    title,
    `Audience: ${ANNOUNCEMENT_AUDIENCE_LABEL[a.audience]}.`,
  );
  refresh('/announcements');
  return a;
}

/**
 * Schedule a draft for a Manila wall-time ISO string (from a
 * datetime-local input, 'YYYY-MM-DDTHH:MM'). Sending a scheduled item
 * still goes through sendAnnouncement.
 */
export async function scheduleAnnouncement(id: string, at: string): Promise<Announcement> {
  await requireCapability('announcements');
  const me = await currentActor();
  const a = findAnnouncement(id);
  if (a.status === 'sent')
    throw new Error('That announcement was already sent.');
  const norm = at.length === 16 ? `${at}:00` : at;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(norm))
    throw new Error('Pick a date and time to schedule.');
  a.status = 'scheduled';
  a.scheduledFor = norm;
  recordInverse('Announcement scheduled.', 'unscheduleAnnouncement', [id], 'scheduleAnnouncement', [id, at]);
  logAdminAudit(
    me.name,
    'Scheduled announcement',
    a.title,
    `Scheduled for ${norm.replace('T', ' ')}.`,
  );
  refresh('/announcements');
  return a;
}

/** Undo a schedule: scheduled → draft. Returns the updated announcement. */
export async function unscheduleAnnouncement(id: string): Promise<Announcement> {
  await requireCapability('announcements');
  const me = await currentActor();
  const a = findAnnouncement(id);
  if (a.status !== 'scheduled')
    throw new Error(`Announcement ${id} is not scheduled.`);
  a.status = 'draft';
  a.scheduledFor = undefined;
  logAdminAudit(me.name, 'Undid announcement schedule', a.title, 'Back to draft.');
  refresh('/announcements');
  return a;
}

/**
 * Send now (draft or scheduled → sent). Demo: the send is recorded, not
 * delivered — the page carries the "Demo" footnote.
 */
export async function sendAnnouncement(id: string): Promise<Announcement> {
  await requireCapability('announcements');
  const me = await currentActor();
  const a = findAnnouncement(id);
  if (a.status === 'sent')
    throw new Error('That announcement was already sent.');
  a.status = 'sent';
  a.sentAt = nowManilaISO();
  a.scheduledFor = undefined;
  a.audienceCount = a.audienceCount ?? 1284; // demo audience size
  recordInverse('Announcement sent.', 'undoSendAnnouncement', [id], 'sendAnnouncement', [id]);
  logAdminAudit(
    me.name,
    'Sent announcement',
    a.title,
    `Sent to ${ANNOUNCEMENT_AUDIENCE_LABEL[a.audience]}.`,
  );
  refresh('/announcements');
  return a;
}

/** Undo a send: sent → draft (the test-facing undo path). Returns the updated announcement. */
export async function undoSendAnnouncement(id: string): Promise<Announcement> {
  await requireCapability('announcements');
  const me = await currentActor();
  const a = findAnnouncement(id);
  if (a.status !== 'sent')
    throw new Error(`Announcement ${id} was not sent.`);
  a.status = 'draft';
  a.sentAt = undefined;
  logAdminAudit(me.name, 'Undid announcement send', a.title, 'Back to draft.');
  refresh('/announcements');
  return a;
}

/** Delete a draft or scheduled announcement (confirm + Undo in the UI).
 * Returns the removed announcement so the client can update its list. */
export async function deleteAnnouncement(id: string): Promise<Announcement> {
  await requireCapability('announcements');
  const me = await currentActor();
  const i = __store.announcements.findIndex((x) => x.id === id);
  if (i < 0) throw new Error(`Unknown announcement ${id}`);
  const a = __store.announcements[i];
  if (a.status === 'sent')
    throw new Error('Sent announcements stay in the record.');
  __store.announcements.splice(i, 1);
  recordInverse('Announcement deleted.', 'restoreAnnouncement', [{ ...a }], 'deleteAnnouncement', [id]);
  logAdminAudit(
    me.name,
    'Deleted announcement',
    a.title,
    `${a.status === 'scheduled' ? 'Scheduled' : 'Draft'} announcement removed.`,
  );
  refresh('/announcements');
  return a;
}

/** Restore a deleted announcement — the Undo of deleteAnnouncement.
 * Returns the restored announcement so the client can update its list. */
export async function restoreAnnouncement(
  snapshot: Announcement,
): Promise<Announcement> {
  await requireCapability('announcements');
  const me = await currentActor();
  if (__store.announcements.some((x) => x.id === snapshot.id))
    throw new Error('That announcement is already back.');
  const restored = { ...snapshot };
  __store.announcements.push(restored);
  logAdminAudit(me.name, 'Undid announcement delete', snapshot.title, 'Restored.');
  refresh('/announcements');
  return restored;
}

// ---------------------------------------------------------------- notification center (Phase H)

function findNotification(id: string): ClinicNotification {
  const n = __store.notifications.find((x) => x.id === id);
  if (!n) throw new Error(`Unknown notification ${id}`);
  return n;
}

/** Mark one notification read (guarded to the current role's scope).
 * Returns the updated notification so the client can set state from the
 * action result instead of re-reading its bundle-local copy. */
export async function markNotificationRead(id: string): Promise<ClinicNotification> {
  const me = await currentActor();
  const n = findNotification(id);
  if (!notificationVisible(me.role, n))
    throw new Error('That notification is not for your role.');
  const wasUnread = !n.read;
  n.read = true;
  if (wasUnread) {
    recordInverse('Notification marked read.', 'unmarkNotificationRead', [id], 'markNotificationRead', [id]);
  }
  refresh('/notifications');
  return n;
}

/** Mark every notification visible to the current role as read. Returns
 * the role's updated notification list (newest first) for client state. */
export async function markAllNotificationsRead(): Promise<ClinicNotification[]> {
  const me = await currentActor();
  const unreadIds = __store.notifications
    .filter((n) => notificationVisible(me.role, n) && !n.read)
    .map((n) => n.id);
  for (const n of __store.notifications) {
    if (notificationVisible(me.role, n)) n.read = true;
  }
  if (unreadIds.length > 0) {
    recordInverse(
      'All notifications marked read.',
      'restoreNotificationsUnread',
      [unreadIds],
      'markAllNotificationsRead',
      [],
    );
  }
  refresh('/notifications');
  return visibleNotifications(me.role);
}

// ---------------------------------------------------------------- Phase J: check-in & waiting (all roles)

const QUEUE_ORDER: readonly QueueStage[] = ['waiting', 'inRoom', 'done'];

function findWaitingEntry(id: string): WaitingEntry {
  const w = __store.waitingEntries.find((x) => x.id === id);
  if (!w) throw new Error(`Unknown waiting entry ${id}`);
  return w;
}

/**
 * Check in an appointment: it moves onto the waiting-room board with the
 * next queue number. Only confirmed/booked appointments check in, and an
 * appointment can only be checked in once. Validation failures return
 * { ok: false, error } (production redacts thrown Errors from server
 * actions), while truly exceptional cases still throw. Returns the entry
 * and the appointment so the client sets state from the action result.
 */
export async function checkInAppointment(
  id: string,
): Promise<
  | { ok: true; entry: WaitingEntry; appointment: Appointment }
  | { ok: false; error: string }
> {
  await requireCapability('checkin');
  const a = findAppointment(id);
  if (a.status !== 'confirmed' && a.status !== 'booked') {
    return {
      ok: false,
      error: `Only confirmed or booked appointments can be checked in (${id} is ${a.status}).`,
    };
  }
  if (__store.waitingEntries.some((w) => w.appointmentId === id)) {
    return { ok: false, error: 'That appointment is already checked in.' };
  }
  const queueNumber =
    __store.waitingEntries.reduce((m, w) => Math.max(m, w.queueNumber), 0) + 1;
  const entry: WaitingEntry = {
    id: `we-${__store.waitingEntries.length + 1}-${queueNumber}`,
    appointmentId: id,
    queueNumber,
    stage: 'waiting',
    checkedInAt: nowManilaISO(),
  };
  __store.waitingEntries.push(entry);
  recordInverse(
    `${getPet(a.petId)?.name ?? 'Pet'} checked in.`,
    'undoCheckIn',
    [id],
    'checkInAppointment',
    [id],
  );
  refresh('/checkin');
  return { ok: true, entry, appointment: a };
}

/** Undo a check-in: the appointment leaves the waiting-room board. */
export async function undoCheckIn(id: string): Promise<Appointment> {
  await requireCapability('checkin');
  const i = __store.waitingEntries.findIndex((w) => w.appointmentId === id);
  if (i < 0) throw new Error('That appointment is not checked in.');
  __store.waitingEntries.splice(i, 1);
  refresh('/checkin');
  return findAppointment(id);
}

/**
 * Advance a waiting entry one stage: Waiting → In room → Done.
 * Skipping or going backwards returns { ok: false, error }.
 *
 * Phase C: moving to Done auto-creates a Billing invoice for the visit.
 * PRICING RULE (no invented price table): the invoice amount is the
 * appointment's own `price` field (seeded from the service price — e.g.
 * sv1 Vet Consultation ₱850, sv4 Full Grooming ₱1450 in lib/data.ts
 * services), falling back to the service's price if the appointment price
 * is 0/absent. Description is the service name, owner is the pet's owner
 * (first owner whose petIds include the pet; seed owners o1–o6 cover
 * p1–p6). The invoice starts Unpaid, so Outstanding and the unpaid count
 * rise by derivation (outstandingTotal / getInvoices). The invoice id is
 * recorded on the waiting entry so completing the visit is undoable.
 */
export async function advanceQueue(
  entryId: string,
  stage: QueueStage,
): Promise<
  | { ok: true; entry: WaitingEntry; invoice?: Invoice }
  | { ok: false; error: string }
> {
  await requireCapability('checkin');
  const w = findWaitingEntry(entryId);
  const next = QUEUE_ORDER[QUEUE_ORDER.indexOf(w.stage) + 1];
  if (stage !== next) {
    return {
      ok: false,
      error: `Cannot move from ${QUEUE_STAGE_LABEL[w.stage]} to ${QUEUE_STAGE_LABEL[stage]}.`,
    };
  }
  let invoice: Invoice | undefined;
  if (stage === 'done') {
    const a = findAppointment(w.appointmentId);
    const pet = getPet(a.petId);
    const service = (() => {
      try {
        return getService(a.serviceId);
      } catch {
        return undefined;
      }
    })();
    const owner =
      __store.owners.find((o) => o.petIds.includes(a.petId)) ?? __store.owners[0];
    const visitDate = a.start.slice(0, 10);
    const due = new Date(`${visitDate}T00:00:00`);
    due.setDate(due.getDate() + 7);
    const dueStr = `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, '0')}-${String(due.getDate()).padStart(2, '0')}`;
    invoice = {
      id: `inv-auto-${entryId}`,
      ownerId: owner.id,
      petName: pet?.name ?? 'Pet',
      visitDate,
      description: service?.name ?? 'Visit',
      amount: a.price > 0 ? a.price : (service?.price ?? 0),
      status: 'unpaid',
      issuedAt: nowManilaISO(),
      dueAt: `${dueStr}T00:00:00`,
    };
    if (!__store.invoices.some((i) => i.id === invoice!.id)) {
      __store.invoices.push(invoice);
    }
    w.invoiceId = invoice.id;
  }
  w.stage = stage;
  recordInverse(
    stage === 'done' ? 'Visit completed.' : 'Visit called in.',
    'undoQueueAdvance',
    [entryId],
    'advanceQueue',
    [entryId, stage],
  );
  refresh('/checkin');
  refresh('/billing');
  return invoice ? { ok: true, entry: w, invoice } : { ok: true, entry: w };
}

/**
 * Undo a queue advance, one step back: Done → In room (removing exactly
 * the auto-created invoice for that visit — refused while the invoice is
 * paid, so a payment is never silently discarded; unmark it first) or
 * In room → Waiting. This is the reversal for both "Call in" and
 * "Mark done".
 */
export async function undoQueueAdvance(
  entryId: string,
): Promise<{ ok: true; entry: WaitingEntry } | { ok: false; error: string }> {
  await requireCapability('checkin');
  const w = findWaitingEntry(entryId);
  if (w.stage === 'waiting') {
    return { ok: false, error: 'That visit is already waiting.' };
  }
  if (w.stage === 'done' && w.invoiceId) {
    const inv = __store.invoices.find((i) => i.id === w.invoiceId);
    if (inv && inv.status === 'paid') {
      return {
        ok: false,
        error: 'That visit invoice is already paid — undo the payment first, then undo the visit.',
      };
    }
    if (inv) __store.invoices.splice(__store.invoices.indexOf(inv), 1);
    w.invoiceId = undefined;
  }
  w.stage = w.stage === 'done' ? 'inRoom' : 'waiting';
  refresh('/checkin');
  refresh('/billing');
  return { ok: true, entry: w };
}

/**
 * Join the waitlist for a fully booked day (pet + contact + optional note).
 * Validation failures return { ok: false, error }; success returns the
 * created entry for client state.
 */
export async function joinWaitlist(input: {
  petName: string;
  contact: string;
  note?: string;
}): Promise<{ ok: true; entry: WaitlistEntry } | { ok: false; error: string }> {
  await requireCapability('checkin');
  const petName = input.petName.trim();
  const contact = input.contact.trim();
  if (!petName) return { ok: false, error: "Enter the pet's name." };
  if (contact.replace(/\D/g, '').length < 7) {
    return { ok: false, error: 'Enter a contact number we can reach you at.' };
  }
  const e: WaitlistEntry = {
    id: `wl-${__store.waitlist.length + 1}`,
    petName,
    contact,
    note: input.note?.trim() || undefined,
    addedAt: nowManilaISO(),
    notified: false,
  };
  __store.waitlist.push(e);
  recordInverse(`${petName} added to the waitlist.`, 'removeWaitlistEntry', [e.id], 'joinWaitlist', [e.id]);
  refresh('/checkin');
  return { ok: true, entry: e };
}

/**
 * Mark a waitlist entry as notified. Demo: recorded only — no SMS is sent;
 * the page carries the demo label.
 */
export async function notifyWaitlist(id: string): Promise<WaitlistEntry> {
  await requireCapability('checkin');
  const w = __store.waitlist.find((x) => x.id === id);
  if (!w) throw new Error(`Unknown waitlist entry ${id}`);
  if (w.notified) throw new Error('That entry was already notified.');
  w.notified = true;
  recordInverse('Waitlist entry notified.', 'unnotifyWaitlist', [id], 'notifyWaitlist', [id]);
  refresh('/checkin');
  return w;
}

// ---------------------------------------------------------------- Phase J: clients (all roles)

let ownerSeq = 0;
let clientPetSeq = 0;

function digits(s: string): string {
  return s.replace(/\D/g, '');
}

function assertSpecies(v: unknown): asserts v is Species {
  if (v !== 'dog' && v !== 'cat') throw new Error('Pick dog or cat.');
}

/**
 * Register a client: creates the owner and, when a first pet is named, a
 * minimal patient record. Validates name/phone/email and rejects duplicate
 * phone numbers — validation failures return { ok: false, error } (server
 * action throws are redacted in production). Returns the created owner so
 * the client sets state from the action result (no re-read of the store).
 */
export async function registerClient(input: {
  name: string;
  phone: string;
  email?: string;
  address?: string;
  firstPetName?: string;
  firstPetSpecies?: Species;
}): Promise<{ ok: true; owner: Owner } | { ok: false; error: string }> {
  await requireCapability('clients');
  const name = input.name.trim();
  const phone = input.phone.trim();
  const email = (input.email ?? '').trim();
  const address = (input.address ?? '').trim();
  const firstPetName = (input.firstPetName ?? '').trim();
  if (name.length < 2) return { ok: false, error: "Enter the client's full name." };
  if (digits(phone).length < 7) return { ok: false, error: 'Enter a valid phone number.' };
  if (email && !/^\S+@\S+\.\S+$/.test(email)) {
    return { ok: false, error: 'Enter a valid email address.' };
  }
  if (__store.owners.some((o) => digits(o.phone) === digits(phone))) {
    return { ok: false, error: 'A client with this phone number is already registered.' };
  }
  const petIds: string[] = [];
  if (firstPetName) {
    assertSpecies(input.firstPetSpecies);
    const petId = `p-new-${++clientPetSeq}`;
    const pet: Pet = {
      id: petId,
      name: firstPetName,
      species: input.firstPetSpecies,
      breed: 'Mixed',
      sex: '—',
      birthDate: '2025-01-01',
      weightKg: 0,
      microchip: '',
      allergies: [],
      allergyFlags: [],
      chronicConditions: [],
      visits: [],
      vaccinations: [],
      labResults: [],
      prescriptions: [],
      weightHistory: [],
      vitals: [],
      timeline: [],
      docs: [],
      petCode: petCode(petId),
    };
    __store.pets.push(pet);
    petIds.push(petId);
  }
  const owner: Owner = {
    id: `o-new-${++ownerSeq}`,
    name,
    phone,
    email,
    address,
    petIds,
    unlinkedPets: [],
    joinedAt: nowManilaISO(),
    visitCount: 0,
    lifetimeSpend: 0,
    noShows: 0,
  };
  __store.owners.push(owner);
  recordInverse(`Client ${name} registered.`, 'undoRegisterClient', [owner.id], 'registerClient', [owner.id]);
  refresh('/clients');
  return { ok: true, owner };
}

/** Undo a registration: removes the owner and its first pet (if any). */
export async function undoRegisterClient(id: string): Promise<void> {
  await requireCapability('clients');
  const i = __store.owners.findIndex((o) => o.id === id);
  if (i < 0) throw new Error(`Unknown client ${id}`);
  const owner = __store.owners[i];
  for (const pid of owner.petIds) {
    const p = __store.pets.findIndex((p) => p.id === pid);
    if (p >= 0) __store.pets.splice(p, 1);
  }
  __store.owners.splice(i, 1);
  refresh('/clients');
}

// ---------------------------------------------------------------- Phase J: billing (admin + doctor)

const PAYMENT_METHODS: readonly PaymentMethod[] = ['cash', 'card', 'gcash'];

/** Billing guard for the actions below (plan §1.2: billing = admin + doctor). */
async function assertBilling(): Promise<DemoUser> {
  const u = await currentActor();
  if (!can(u.role, 'billing')) {
    throw new Error('Billing is for the admin and doctor roles.');
  }
  return u;
}

function findInvoice(id: string): Invoice {
  const i = __store.invoices.find((x) => x.id === id);
  if (!i) throw new Error(`Unknown invoice ${id}`);
  return i;
}

/**
 * Mark an invoice paid. Demo: recorded locally — no money moves.
 * Validation failures return { ok: false, error }; auth failures still
 * throw. Success returns the updated invoice for client state (the 5s
 * Undo calls unmarkInvoicePaid).
 */
export async function markInvoicePaid(
  id: string,
  method: PaymentMethod = 'cash',
): Promise<{ ok: true; invoice: Invoice } | { ok: false; error: string }> {
  await assertBilling();
  if (!PAYMENT_METHODS.includes(method)) {
    return { ok: false, error: 'Pick a payment method.' };
  }
  const i = findInvoice(id);
  if (i.status === 'paid') return { ok: false, error: 'That invoice is already paid.' };
  i.status = 'paid';
  i.paidAt = nowManilaISO();
  i.method = method;
  recordInverse('Invoice marked paid.', 'unmarkInvoicePaid', [id], 'markInvoicePaid', [id, method]);
  refresh('/billing');
  return { ok: true, invoice: { ...i } };
}

/** Undo a mark-paid: back to unpaid. Returns the updated invoice. */
export async function unmarkInvoicePaid(id: string): Promise<Invoice> {
  await assertBilling();
  const i = findInvoice(id);
  if (i.status !== 'paid') throw new Error('That invoice is not paid.');
  i.status = 'unpaid';
  i.paidAt = undefined;
  i.method = undefined;
  refresh('/billing');
  return { ...i };
}

/**
 * Close the day: marks the end-of-day reconciliation closed with a
 * timestamp. Demo: recorded locally, never synced to any register.
 * Validation failures return { ok: false, error }; auth failures still
 * throw. Success returns the new day-close record for client state (the
 * 5s Undo calls reopenDay).
 */
export async function closeDay(): Promise<
  { ok: true; dayClose: DayClose } | { ok: false; error: string }
> {
  const me = await assertBilling();
  if (__store.dayClose) return { ok: false, error: 'The day is already closed.' };
  __store.dayClose = { at: nowManilaISO(), by: me.name };
  recordInverse('Day closed.', 'reopenDay', [], 'closeDay', []);
  refresh('/billing');
  return { ok: true, dayClose: { ...__store.dayClose } };
}

/**
 * Reopen the day (the Undo of closeDay). Same { ok, error } contract as
 * closeDay so a stale UI can't hit a redacted minified error.
 */
export async function reopenDay(): Promise<{ ok: true } | { ok: false; error: string }> {
  await assertBilling();
  if (!__store.dayClose) return { ok: false, error: 'The day is not closed.' };
  __store.dayClose = null;
  refresh('/billing');
  return { ok: true };
}

// ---------------------------------------------------------------- Phase K1: pet medical records (vet + admin only)
//
// Guard failures (wrong role) throw like the admin guards; user-facing
// validation failures return { ok: false, error } — thrown Errors are
// redacted by production server actions. Success returns the record so
// clients set state from the action result (never re-read the store).

/** Clinical-edit guard (plan §1.2: patientsMedicalEdit = vet/admin only). */
async function assertPatientsMedicalEdit(): Promise<DemoUser> {
  const u = await currentActor();
  if (!can(u.role, 'patientsMedicalEdit')) {
    throw new Error('Only the vet or admin can edit medical notes.');
  }
  return u;
}

function findPetForMedical(petId: string): Pet | undefined {
  return __store.pets.find((x) => x.id === petId);
}

/** Validate a visit-note form payload; returns the error or null. */
function validateVisitNote(input: VisitNoteInput): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) return 'Enter a valid visit date.';
  if (!input.vet.trim()) return 'Enter the staff member for this visit.';
  if (!input.subjective.trim()) return 'Enter the subjective note.';
  if (!input.assessment.trim()) return 'Enter the assessment.';
  if (!input.plan.trim()) return 'Enter the plan.';
  return null;
}

let visitNoteSeq = 0;

/**
 * Add a SOAP visit note to a pet's medical record. Vet/admin only
 * (plan §1.2 matrix). Returns the created note for client state.
 */
export async function addVisitNote(
  petId: string,
  input: VisitNoteInput,
): Promise<{ ok: true; note: VisitNote } | { ok: false; error: string }> {
  await assertPatientsMedicalEdit();
  const pet = findPetForMedical(petId);
  if (!pet) return { ok: false, error: `Unknown pet ${petId}.` };
  const bad = validateVisitNote(input);
  if (bad) return { ok: false, error: bad };
  const note: VisitNote = {
    id: `vn-${petId}-new-${++visitNoteSeq}`,
    date: input.date,
    vet: input.vet.trim(),
    subjective: input.subjective.trim(),
    objective: input.objective.trim(),
    assessment: input.assessment.trim(),
    plan: input.plan.trim(),
    dischargeInstructions: input.dischargeInstructions.trim(),
    consentSigned: input.consentSigned === true,
  };
  pet.visits.unshift(note);
  recordInverse('Visit note saved.', 'deleteVisitNote', [petId, note.id], 'addVisitNote', [petId, note.id]);
  refresh(`/patients/${petId}`);
  return { ok: true, note };
}

/**
 * Edit an existing visit note. Vet/admin only. Same { ok, error } contract;
 * the UI keeps the previous note for the 5-second Undo.
 */
export async function updateVisitNote(
  petId: string,
  noteId: string,
  input: VisitNoteInput,
): Promise<{ ok: true; note: VisitNote } | { ok: false; error: string }> {
  await assertPatientsMedicalEdit();
  const pet = findPetForMedical(petId);
  if (!pet) return { ok: false, error: `Unknown pet ${petId}.` };
  const note = pet.visits.find((v) => v.id === noteId);
  if (!note) return { ok: false, error: 'That visit note is gone.' };
  const bad = validateVisitNote(input);
  if (bad) return { ok: false, error: bad };
  const prevInput: VisitNoteInput = {
    date: note.date,
    vet: note.vet,
    subjective: note.subjective,
    objective: note.objective,
    assessment: note.assessment,
    plan: note.plan,
    dischargeInstructions: note.dischargeInstructions,
    consentSigned: note.consentSigned,
  };
  Object.assign(note, {
    date: input.date,
    vet: input.vet.trim(),
    subjective: input.subjective.trim(),
    objective: input.objective.trim(),
    assessment: input.assessment.trim(),
    plan: input.plan.trim(),
    dischargeInstructions: input.dischargeInstructions.trim(),
    consentSigned: input.consentSigned === true,
  });
  recordInverse(
    'Visit note updated.',
    'updateVisitNote',
    [petId, noteId, prevInput],
    'updateVisitNote',
    [petId, noteId, input],
  );
  refresh(`/patients/${petId}`);
  return { ok: true, note };
}

/**
 * Delete a visit note — the Undo path of addVisitNote. Vet/admin only.
 */
export async function deleteVisitNote(
  petId: string,
  noteId: string,
): Promise<{ ok: true }> {
  await assertPatientsMedicalEdit();
  const pet = findPetForMedical(petId);
  if (!pet) throw new Error(`Unknown pet ${petId}`);
  const i = pet.visits.findIndex((v) => v.id === noteId);
  if (i < 0) throw new Error('That visit note is already gone.');
  pet.visits.splice(i, 1);
  refresh(`/patients/${petId}`);
  return { ok: true };
}

// ---------------------------------------------------------------- Phase K1: reminders (all roles have the reminders capability)

/** Vaccine-type guard for reminder input. */
function assertReminderType(t: unknown): asserts t is ReminderType {
  if (!(REMINDER_TYPES as readonly unknown[]).includes(t)) {
    throw new Error(`Unknown reminder type ${String(t)}`);
  }
}

let reminderSeq = 0;

/**
 * Create a real (demo-recorded) reminder, e.g. from a vaccination's
 * "Send reminder" button. Returns the reminder so the client can mark the
 * vaccination as reminded without re-reading the store.
 *
 * `sendNow` (Joanne 2026-12-22): instant-send is global — both the
 * reminders composer and the pet-profile vaccination button pass it, so
 * the reminder lands as sent with no pending second step. Omitting it
 * still creates a pending reminder (the seeded Pending list's shape).
 * Nothing external sends in this seed-backed stage; real SMS/push
 * delivery arrives with the backend.
 */
export async function createReminder(input: {
  petId: string;
  type: ReminderType;
  label: string;
  dueAt: string;
  source?: string;
  sendNow?: boolean;
}): Promise<{ ok: true; reminder: Reminder } | { ok: false; error: string }> {
  await requireCapability('reminders');
  const pet = __store.pets.find((p) => p.id === input.petId);
  if (!pet) return { ok: false, error: `Unknown pet ${input.petId}.` };
  try {
    assertReminderType(input.type);
  } catch {
    return { ok: false, error: 'Pick a reminder type.' };
  }
  const label = input.label.trim();
  if (!label) return { ok: false, error: 'Enter a reminder label.' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.dueAt))
    return { ok: false, error: 'Enter a valid due date.' };
  const reminder: Reminder = {
    id: `r-new-${++reminderSeq}`,
    petId: input.petId,
    type: input.type,
    label,
    dueAt: input.dueAt,
    createdAt: nowManilaISO(),
    status: input.sendNow ? 'sent' : 'pending',
    source: input.source?.trim() || undefined,
  };
  __store.reminders.push(reminder);
  recordInverse(
    input.sendNow
      ? `Reminder sent to ${pet.name}.`
      : `Reminder set for ${pet.name}.`,
    'deleteReminder',
    [reminder.id],
    'createReminder',
    [reminder.id],
  );
  refresh('/reminders');
  return { ok: true, reminder };
}

function findReminder(id: string): Reminder | undefined {
  return __store.reminders.find((x) => x.id === id);
}

/**
 * Send a reminder. Demo: recorded locally — nothing is actually sent; the
 * /reminders page carries the demo label.
 */
export async function sendReminder(
  id: string,
): Promise<{ ok: true; reminder: Reminder } | { ok: false; error: string }> {
  await requireCapability('reminders');
  const r = findReminder(id);
  if (!r) return { ok: false, error: `Unknown reminder ${id}.` };
  if (r.status === 'sent') return { ok: false, error: 'That reminder was already sent.' };
  r.status = 'sent';
  recordInverse('Reminder sent.', 'reopenReminder', [id], 'sendReminder', [id]);
  refresh('/reminders');
  return { ok: true, reminder: r };
}

/** Undo a send: sent → pending again. */
export async function reopenReminder(
  id: string,
): Promise<{ ok: true; reminder: Reminder } | { ok: false; error: string }> {
  await requireCapability('reminders');
  const r = findReminder(id);
  if (!r) return { ok: false, error: `Unknown reminder ${id}.` };
  if (r.status !== 'sent') return { ok: false, error: 'That reminder is not sent.' };
  r.status = 'pending';
  recordInverse('Reminder reopened.', 'sendReminder', [id], 'reopenReminder', [id]);
  refresh('/reminders');
  return { ok: true, reminder: r };
}

// ---------------------------------------------------------------- Phase K2: recurring appointments

function findRecurringRule(id: string): RecurringRule | undefined {
  return __store.recurringRules.find((x) => x.id === id);
}

/**
 * Pause a recurring rule: occurrences stop generating. The 5-second Undo
 * in the UI calls resumeRecurring.
 */
export async function pauseRecurring(
  id: string,
): Promise<{ ok: true; rule: RecurringRule } | { ok: false; error: string }> {
  const r = findRecurringRule(id);
  if (!r) return { ok: false, error: `Unknown recurring rule ${id}.` };
  await requireRecurringDecision(r.serviceId);
  if (r.status === 'paused') return { ok: false, error: 'That rule is already paused.' };
  r.status = 'paused';
  recordInverse(`${r.label} paused.`, 'resumeRecurring', [id], 'pauseRecurring', [id]);
  refresh('/appointments');
  return { ok: true, rule: r };
}

/**
 * Resume a paused rule (also the Undo of pauseRecurring).
 */
export async function resumeRecurring(
  id: string,
): Promise<{ ok: true; rule: RecurringRule } | { ok: false; error: string }> {
  const r = findRecurringRule(id);
  if (!r) return { ok: false, error: `Unknown recurring rule ${id}.` };
  await requireRecurringDecision(r.serviceId);
  if (r.status === 'active') return { ok: false, error: 'That rule is already active.' };
  r.status = 'active';
  recordInverse(`${r.label} resumed.`, 'pauseRecurring', [id], 'resumeRecurring', [id]);
  refresh('/appointments');
  return { ok: true, rule: r };
}

// ---------------------------------------------------------------- Phase K5/K6 admin expansions

function findLeaveRequest(id: string): LeaveRequest | undefined {
  return __store.leaveRequests.find((x) => x.id === id);
}

type LeaveDecision = { ok: true; request: LeaveRequest } | { ok: false; error: string };

/**
 * Approve or decline a leave / shift-swap request (admin only). Logged to the
 * audit trail. The 5-second Undo in the UI calls restoreLeaveRequest.
 */
export async function decideLeaveRequest(
  id: string,
  decision: 'approved' | 'declined',
): Promise<LeaveDecision> {
  const me = await assertAdmin();
  const r = findLeaveRequest(id);
  if (!r) return { ok: false, error: `Unknown request ${id}.` };
  if (r.status !== 'pending')
    return { ok: false, error: 'That request was already decided.' };
  if (decision !== 'approved' && decision !== 'declined')
    return { ok: false, error: 'The decision must be approved or declined.' };
  r.status = decision;
  r.decidedBy = me.name;
  r.decidedAt = nowManilaISO();
  recordInverse(
    `Leave request ${decision}.`,
    'restoreLeaveRequest',
    [id],
    'decideLeaveRequest',
    [id, decision],
  );
  const span = r.endDate === r.startDate ? r.startDate : `${r.startDate} to ${r.endDate}`;
  logAdminAudit(
    me.name,
    decision === 'approved' ? 'Leave request approved' : 'Leave request declined',
    r.memberName,
    `${LEAVE_KIND_LABEL[r.kind]} · ${span} · ${r.reason}`,
  );
  refresh('/admin/leave');
  return { ok: true, request: r };
}

/**
 * Revert a leave decision back to pending (admin only) — the Undo of
 * decideLeaveRequest. Also logged.
 */
export async function restoreLeaveRequest(id: string): Promise<LeaveDecision> {
  const me = await assertAdmin();
  const r = findLeaveRequest(id);
  if (!r) return { ok: false, error: `Unknown request ${id}.` };
  if (r.status === 'pending')
    return { ok: false, error: 'That request is already pending.' };
  r.status = 'pending';
  delete r.decidedBy;
  delete r.decidedAt;
  logAdminAudit(
    me.name,
    'Leave request reopened',
    r.memberName,
    `${LEAVE_KIND_LABEL[r.kind]} · ${r.startDate} — decision reverted to pending.`,
  );
  refresh('/admin/leave');
  return { ok: true, request: r };
}

// ---------------------------------------------------------------- CSV exports (admin only)

export interface CsvExport {
  ok: true;
  filename: string;
  csv: string;
}

/** Clients: name, phone, pets, visits, lifetime spend, no-shows. */
export async function exportClientsCsv(): Promise<CsvExport> {
  await assertAdmin();
  const rows = getOwners().map((o) => [
    o.name,
    o.phone,
    [...o.petIds.map((id) => getPet(id)?.name ?? id), ...o.unlinkedPets].join('; '),
    o.visitCount,
    o.lifetimeSpend,
    o.noShows,
  ]);
  return {
    ok: true,
    filename: 'carepaws-clients.csv',
    csv: rowsToCsv(
      ['Name', 'Phone', 'Pets', 'Visits', 'Lifetime spend (PHP)', 'No-shows'],
      rows,
    ),
  };
}

/**
 * Revenue: PAID invoices only (inv1–inv9 — the two unpaid invoices are never
 * in this export, matching the end-of-day total). The row amounts sum to
 * exactly 24850 in the seed.
 */
export async function exportRevenueCsv(): Promise<CsvExport> {
  await assertAdmin();
  const rows = getInvoices()
    .filter((i) => i.status === 'paid')
    .map((i) => [
      i.id,
      getOwner(i.ownerId).name,
      i.petName,
      i.visitDate,
      i.description,
      i.amount,
      i.paidAt ?? '',
    ]);
  return {
    ok: true,
    filename: 'carepaws-revenue.csv',
    csv: rowsToCsv(
      ['Invoice', 'Owner', 'Pet', 'Visit date', 'Description', 'Amount (PHP)', 'Paid at'],
      rows,
    ),
  };
}

/** Inventory: product, category, price, stock, plus one row per batch. */
export async function exportInventoryCsv(): Promise<CsvExport> {
  await assertAdmin();
  const rows: (string | number)[][] = [];
  for (const p of getProducts()) {
    const batches = getProductBatches().filter((b) => b.productId === p.id);
    if (batches.length === 0) {
      rows.push([p.name, p.need, p.price, p.stock, '', '', '']);
    } else {
      for (const b of batches) {
        rows.push([p.name, p.need, p.price, p.stock, b.batchCode, b.expiry, b.qty]);
      }
    }
  }
  return {
    ok: true,
    filename: 'carepaws-inventory.csv',
    csv: rowsToCsv(
      ['Product', 'Category', 'Price (PHP)', 'Stock', 'Batch', 'Expiry', 'Batch qty'],
      rows,
    ),
  };
}

// ---------------------------------------------------------------- Branches (admin only)

type BranchUpdate = { ok: true; branch: Branch } | { ok: false; error: string };

/**
 * Edit a branch's phone and hours (admin only). Low-stakes edit: logged to
 * the audit trail, no Undo (the previous value stays in the audit detail).
 */
export async function updateBranch(
  id: string,
  input: { phone: string; hours: string },
): Promise<BranchUpdate> {
  const me = await assertAdmin();
  const b = __store.branches.find((x) => x.id === id);
  if (!b) return { ok: false, error: `Unknown branch ${id}.` };
  const phone = input.phone.trim();
  const hours = input.hours.trim();
  if (!phone) return { ok: false, error: 'Enter the branch phone number.' };
  if (!hours) return { ok: false, error: 'Enter the branch hours.' };
  const before = `${b.phone} / ${b.hours}`;
  const prevPhone = b.phone;
  const prevHours = b.hours;
  b.phone = phone;
  b.hours = hours;
  recordInverse(
    `${b.name} updated.`,
    'restoreBranch',
    [id, prevPhone, prevHours],
    'updateBranch',
    [id, input],
  );
  logAdminAudit(me.name, 'Updated branch', b.name, `${before} → ${phone} / ${hours}`);
  refresh('/admin/branches');
  return { ok: true, branch: b };
}

// ---------------------------------------------------------------- Phase C: connected flows + undo everywhere
//
// Every reversal below is the dedicated reverse action for a mutation, so
// all three undo layers (toast, persistent shell control, per-item
// Bring-back button) call the same function. Snapshot-style reversals
// (availability, product edit, branch edit, reschedule, role change)
// take the previous values recorded by the caller at mutation time —
// the seed store keeps no history, so the caller is the snapshot holder.

/** Restore a staff member's weekly hours to a caller-supplied snapshot
 * (the Undo of updateWeeklyHours: presets, Clear week, day toggles,
 * copy-to-all-days, and time-block changes all save through it). */
export async function restoreWeeklyHours(
  staffId: string,
  days: { day: number; enabled: boolean; blocks: { start: string; end: string }[] }[],
): Promise<void> {
  await requireAvailabilityEdit(staffId);
  applyWeeklyHours(staffId, days);
  refresh('/availability');
}

/** Adjust a product's stock by delta (negative allowed); never below 0.
 * The Undo of a +/− stock change is the same call with the opposite delta.
 * Returns the updated product for client state. */
export async function adjustStock(
  productId: string,
  delta: number,
): Promise<{ ok: true; product: Product } | { ok: false; error: string }> {
  await requireCapability('inventoryManage');
  const p = __store.products.find((x) => x.id === productId);
  if (!p) return { ok: false, error: `Unknown product ${productId}.` };
  if (!Number.isInteger(delta)) return { ok: false, error: 'Stock changes must be whole numbers.' };
  const prevStock = p.stock;
  p.stock = Math.max(0, p.stock + delta);
  // Inverse uses the APPLIED delta so undoing a clamped change (stock
  // floored at 0) restores the exact previous count, not an overshoot.
  const applied = p.stock - prevStock;
  if (applied !== 0) {
    recordInverse(
      `${p.name} stock ${applied > 0 ? 'increased' : 'decreased'} to ${p.stock}.`,
      'adjustStock',
      [productId, -applied],
      'adjustStock',
      [productId, delta],
    );
  }
  refresh('/inventory');
  return { ok: true, product: p };
}

/** Delete a product (the Undo of addProduct) plus its batches. */
export async function deleteProduct(
  id: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireCapability('inventoryManage');
  const i = __store.products.findIndex((x) => x.id === id);
  if (i < 0) return { ok: false, error: `Unknown product ${id}.` };
  __store.products.splice(i, 1);
  __store.productBatches = __store.productBatches.filter((b) => b.productId !== id);
  refresh('/inventory');
  return { ok: true };
}

/** Edit a product. The Undo of an edit re-calls this with the previous
 * values snapshotted by the caller. Returns the updated product. */
export async function updateProduct(
  id: string,
  patch: { name?: string; price?: number; stock?: number; need?: string; category?: string },
): Promise<{ ok: true; product: Product } | { ok: false; error: string }> {
  await requireCapability('inventoryManage');
  const p = __store.products.find((x) => x.id === id);
  if (!p) return { ok: false, error: `Unknown product ${id}.` };
  if (patch.name !== undefined && !patch.name.trim())
    return { ok: false, error: 'Enter a product name.' };
  if (patch.price !== undefined && !(patch.price >= 0))
    return { ok: false, error: 'Enter a valid price.' };
  if (patch.stock !== undefined && (!Number.isInteger(patch.stock) || patch.stock < 0))
    return { ok: false, error: 'Enter a valid stock count.' };
  const prev = {
    name: p.name,
    price: p.price,
    stock: p.stock,
    need: p.need,
    category: p.category,
  };
  if (patch.name !== undefined) p.name = patch.name.trim();
  if (patch.price !== undefined) p.price = patch.price;
  if (patch.stock !== undefined) p.stock = patch.stock;
  if (patch.need !== undefined) p.need = patch.need;
  if (patch.category !== undefined) p.category = patch.category;
  recordInverse(
    `Product “${p.name}” updated.`,
    'updateProduct',
    [id, prev],
    'updateProduct',
    [id, patch],
  );
  refresh('/inventory');
  return { ok: true, product: p };
}

/** Revert a branch edit to caller-snapshotted phone/hours (admin only).
 * Logged like the edit itself. */
export async function restoreBranch(
  id: string,
  phone: string,
  hours: string,
): Promise<BranchUpdate> {
  const me = await assertAdmin();
  const b = __store.branches.find((x) => x.id === id);
  if (!b) return { ok: false, error: `Unknown branch ${id}.` };
  b.phone = phone;
  b.hours = hours;
  logAdminAudit(me.name, 'Branch edit reverted', b.name, `Restored ${phone} / ${hours}.`);
  refresh('/admin/branches');
  return { ok: true, branch: b };
}

/** Revert a team member's clinical role to its previous value (admin only;
 * never admin — the guard in updateStaffClinicalRole applies to callers). */
export async function restoreStaffClinicalRole(
  id: string,
  prevRole: StaffRole,
): Promise<void> {
  await applyStaffClinicalRole(id, prevRole);
}

/** Mark one notification unread again (role-guarded like mark read). */
export async function unmarkNotificationRead(id: string): Promise<ClinicNotification> {
  const me = await currentActor();
  const n = findNotification(id);
  if (!notificationVisible(me.role, n))
    throw new Error('That notification is not for your role.');
  n.read = false;
  refresh('/notifications');
  return n;
}

/** Mark the given notifications unread again — the Undo of
 * markAllNotificationsRead, called with the ids that were unread before
 * the mark-all (snapshotted by the caller). Returns the role's list. */
export async function restoreNotificationsUnread(ids: string[]): Promise<ClinicNotification[]> {
  const me = await currentActor();
  for (const id of ids) {
    const n = __store.notifications.find((x) => x.id === id);
    if (n && notificationVisible(me.role, n)) n.read = false;
  }
  refresh('/notifications');
  return visibleNotifications(me.role);
}

/**
 * Delete a staff reply (the honest reversal of sendStaffReply — a sent
 * message cannot be unsent, but its record can be removed). The thread's
 * last message falls back to the previous message; deleting a thread's
 * only message is refused (lastMessage is required by the data model).
 */
export async function deleteStaffReply(
  threadId: string,
  messageId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireCapability('inbox');
  const t = __store.threads.find((x) => x.id === threadId);
  if (!t) return { ok: false, error: `Unknown thread ${threadId}.` };
  const i = __store.threadMessages.findIndex(
    (m) => m.id === messageId && m.threadId === threadId,
  );
  if (i < 0) return { ok: false, error: 'That reply is already gone.' };
  const remaining = __store.threadMessages.filter(
    (m) => m.threadId === threadId && m.id !== messageId,
  );
  if (remaining.length === 0) {
    return { ok: false, error: 'Cannot delete the only message in a thread.' };
  }
  const [gone] = __store.threadMessages.splice(i, 1);
  remaining.sort((a, b) => a.at.localeCompare(b.at));
  t.lastMessage = remaining[remaining.length - 1];
  // Reversible (audit item 5): exact snapshot restores via toast/shell undo.
  recordInverse(
    'Reply deleted.',
    'restoreStaffReply',
    [{ ...gone }],
    'deleteStaffReply',
    [threadId, messageId],
  );
  refresh(`/inbox/${threadId}`);
  refresh('/inbox');
  return { ok: true };
}

/** Re-insert a deleted reply exactly as it was (Undo of deleteStaffReply).
 *  Duplicate restore fails gracefully, restoreReminder pattern. */
export async function restoreStaffReply(
  message: ThreadMessage,
): Promise<{ ok: true; message: ThreadMessage } | { ok: false; error: string }> {
  await requireCapability('inbox');
  if (__store.threadMessages.some((m) => m.id === message.id))
    return { ok: false, error: 'That reply is already there.' };
  const restored = { ...message };
  __store.threadMessages.push(restored);
  const t = __store.threads.find((x) => x.id === restored.threadId);
  if (t) {
    const msgs = __store.threadMessages
      .filter((m) => m.threadId === t.id)
      .sort((a, b) => a.at.localeCompare(b.at));
    t.lastMessage = msgs[msgs.length - 1];
  }
  refresh(`/inbox/${restored.threadId}`);
  refresh('/inbox');
  return { ok: true, message: restored };
}

/** Clear a thread's assignment (Undo of assignThread when there was none). */
export async function unassignThread(threadId: string): Promise<void> {
  await requireCapability('inbox');
  const t = __store.threads.find((x) => x.id === threadId);
  if (!t) throw new Error(`Unknown thread ${threadId}`);
  t.assigneeId = undefined;
  refresh(`/inbox/${threadId}`);
  refresh('/inbox');
}

/** Restore a thread's assignment to a caller-snapshotted assignee (or none). */
export async function restoreThreadAssignment(
  threadId: string,
  assigneeId: string | null,
): Promise<void> {
  await requireCapability('inbox');
  const t = __store.threads.find((x) => x.id === threadId);
  if (!t) throw new Error(`Unknown thread ${threadId}`);
  t.assigneeId = assigneeId ?? undefined;
  refresh(`/inbox/${threadId}`);
  refresh('/inbox');
}

/** Delete a reminder (the Undo of createReminder, incl. vaccine reminders
 * sent from a pet profile; also the per-row Delete on the
 * Reminders list). Sent reminders can also be deleted; reopenReminder
 * remains the Undo of a send. Records a restore descriptor so the shell
 * control can bring it back after a refresh. */
export async function deleteReminder(
  id: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireCapability('reminders');
  const i = __store.reminders.findIndex((r) => r.id === id);
  if (i < 0) return { ok: false, error: `Unknown reminder ${id}.` };
  const [gone] = __store.reminders.splice(i, 1);
  recordInverse('Reminder deleted.', 'restoreReminder', [{ ...gone }], 'deleteReminder', [id]);
  refresh('/reminders');
  return { ok: true };
}

/** Re-insert a deleted reminder (Undo of deleteReminder). Same pattern as
 * restoreTemplate: a duplicate restore fails gracefully. */
export async function restoreReminder(
  reminder: Reminder,
): Promise<{ ok: true; reminder: Reminder } | { ok: false; error: string }> {
  await requireCapability('reminders');
  if (__store.reminders.some((r) => r.id === reminder.id))
    return { ok: false, error: 'That reminder is already there.' };
  const restored = { ...reminder };
  __store.reminders.push(restored);
  refresh('/reminders');
  return { ok: true, reminder: restored };
}

/** Remove a waitlist entry (the Undo of joinWaitlist; also the direct
 *  Remove on the Check-in board — records an exact-restore descriptor
 *  so an accidental Remove is never final, audit item 5). */
export async function removeWaitlistEntry(
  id: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireCapability('checkin');
  const i = __store.waitlist.findIndex((w) => w.id === id);
  if (i < 0) return { ok: false, error: `Unknown waitlist entry ${id}.` };
  const [gone] = __store.waitlist.splice(i, 1);
  recordInverse(
    `${gone.petName} removed from the waitlist.`,
    'restoreWaitlistEntry',
    [{ ...gone }],
    'removeWaitlistEntry',
    [id],
  );
  refresh('/checkin');
  return { ok: true };
}

/** Re-insert a removed waitlist entry exactly (same id, notified flag,
 *  addedAt — Undo of removeWaitlistEntry). Duplicate restore fails
 *  gracefully, restoreReminder pattern. */
export async function restoreWaitlistEntry(
  entry: WaitlistEntry,
): Promise<{ ok: true; entry: WaitlistEntry } | { ok: false; error: string }> {
  await requireCapability('checkin');
  if (__store.waitlist.some((w) => w.id === entry.id))
    return { ok: false, error: 'That waitlist entry is already there.' };
  const restored = { ...entry };
  __store.waitlist.push(restored);
  refresh('/checkin');
  return { ok: true, entry: restored };
}

/** Mark a waitlist entry not-notified again (the Undo of notifyWaitlist). */
export async function unnotifyWaitlist(id: string): Promise<WaitlistEntry> {
  await requireCapability('checkin');
  const w = __store.waitlist.find((x) => x.id === id);
  if (!w) throw new Error(`Unknown waitlist entry ${id}`);
  w.notified = false;
  refresh('/checkin');
  return w;
}

// ---------------------------------------------------------------------------
// Shell undo dispatch (see recordInverse). The registry maps every recorded
// reverse-action name to its function; undoLastChange runs the stored
// descriptor — this is the path the top-bar control takes after a hard
// refresh, when no client closure exists anymore.
// ---------------------------------------------------------------------------

const LAST_CHANGE_REVERSES: Record<
  string,
  (...args: never[]) => Promise<unknown>
> = {
  undoBookingDecision,
  undoTriageVerdict,
  deleteStaffReply,
  undoRescheduleBooking,
  advanceOrder,
  stepBackOrder,
  undoPickupOrder,
  undoCancelOrder,
  restoreThreadAssignment,
  restoreWeeklyHours,
  undoSignOffProduct,
  deleteProduct,
  unsendPurchaseOrder,
  unmarkPurchaseOrderReceived,
  deletePurchaseOrder,
  restorePurchaseOrder,
  deleteTemplate,
  updateTemplate,
  restoreTemplate,
  updateNotification,
  updateClinicProfile,
  updateBookingPrefs,
  updateNotificationPref,
  restoreNotificationPrefs,
  updateOwnProfile,
  revokeInvite,
  deactivateStaffMember,
  reactivateStaffMember,
  restoreStaffClinicalRole,
  savePermissions,
  deleteAnnouncement,
  unscheduleAnnouncement,
  undoSendAnnouncement,
  restoreAnnouncement,
  unmarkNotificationRead,
  restoreNotificationsUnread,
  undoCheckIn,
  undoQueueAdvance,
  removeWaitlistEntry,
  restoreWaitlistEntry,
  restoreStaffReply,
  unnotifyWaitlist,
  undoRegisterClient,
  unmarkInvoicePaid,
  reopenDay,
  deleteVisitNote,
  updateVisitNote,
  deleteReminder,
  restoreReminder,
  reopenReminder,
  sendReminder,
  resumeRecurring,
  pauseRecurring,
  restoreLeaveRequest,
  restoreBranch,
  adjustStock,
  updateProduct,
};

/**
 * Undo the recorded last change. Result contract throughout: a stale
 * descriptor (item changed again, already reversed via Bring-back, wrong
 * role for the reverse) returns { ok: false, error } — never a throw that
 * production would redact into a minified error page. Using undo consumes
 * the offer whether it succeeds or fails stale, so it cannot loop.
 */
export async function undoLastChange(): Promise<
  { ok: true } | { ok: false; error: string }
> {
  const slot = __store.lastChange;
  if (!slot || slot.consumed) return { ok: false, error: 'Nothing to undo.' };
  const { descriptor } = slot;
  const fn = LAST_CHANGE_REVERSES[descriptor.action];
  try {
    if (!fn)
      return { ok: false, error: 'That change cannot be undone anymore.' };
    const result: unknown = await fn(...(descriptor.args as never[]));
    if (
      result !== null &&
      typeof result === 'object' &&
      'ok' in result &&
      (result as { ok: unknown }).ok === false
    ) {
      const error = (result as { error?: unknown }).error;
      return {
        ok: false,
        error:
          typeof error === 'string'
            ? error
            : 'That change cannot be undone anymore.',
      };
    }
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error:
        e instanceof Error
          ? e.message
          : 'That change cannot be undone anymore.',
    };
  } finally {
    // Consume only if the slot is still the one we dispatched — a newer
    // change recorded mid-dispatch keeps its own offer.
    if (__store.lastChange === slot) slot.consumed = true;
  }
}
