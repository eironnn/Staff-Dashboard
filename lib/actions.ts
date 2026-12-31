'use server';

// Staff mutations. Production (default): lib/api-actions.ts against the
// live NestJS API (Module 7). The seed_* bodies below run only under
// CAREPAWS_DATA_MODE=seed (Vitest), preserving the 277 seed-store tests;
// the exported wrappers at the bottom dispatch by mode.

import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import {
  __store,
  ANNOUNCEMENT_AUDIENCE_LABEL,
  availability,
  defaultTriageSuggestion,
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
  PAYMENT_METHOD_LABEL,
  nowManilaISO,
  orderTotal,
  petCode,
  QUEUE_STAGE_LABEL,
  REMINDER_TYPES,
  resolveProductCategory,
  ROLE_LABEL,
  settings,
  type Announcement,
  type AnnouncementChannel,
  type Appearance,
  type Appointment,
  type AppointmentInput,
  type Branch,
  type ChatAuthor,
  type ClinicalRole,
  type ClinicNotification,
  type DayClose,
  type DemoUser,
  type Invoice,
  type InviteResult,
  type LeaveRequest,
  type LeaveRequestInput,
  type MedicalRecordInputs,
  type MedicalRecordKind,
  type MedicalRecords,
  type MessageTemplate,
  type NotificationKind,
  type Order,
  type OrderInput,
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
  type RecurringRuleInput,
  type Refund,
  type Reminder,
  rowsToCsv,
  type ReminderType,
  type Service,
  type ServiceInput,
  type Species,
  type StaffRole,
  type Supplier,
  type SupplierInput,
  type TeamMember,
  type TemplateChannel,
  type Thread,
  type ThreadInput,
  type ThreadMessage,
  type TriageCase,
  type TriageCaseInput,
  type UserProfile,
  type Verdict,
  type VisitNote,
  type VisitNoteInput,
  type WaitingEntry,
  type WaitlistEntry,
} from './data';
import {
  ACCESS_ROLE_LABEL,
  canManageTeamMember,
  CAPABILITY_LABEL,
  CRITICAL_CAPABILITIES,
  can,
  isAccessRole,
  isPermissionEditable,
  notificationVisible,
  PERMISSION_MATRIX,
  requireAdmin,
  visibleNotifications,
  type Capability,
} from './access';
import { DEMO_ROLE_COOKIE } from './session';
import { consumeLastChange, recordInverse, refresh } from './undo';
import {
  apiAcceptInvite,
  apiLogin,
  apiLogout,
  apiPost,
  clearTokenCookies,
  seedMode,
} from './api';
import { backendFlag } from './supabase-read';
import {
  clearSupabaseSessionCookies,
  supabaseAcceptInvite,
  supabaseAcceptInviteSession,
  supabaseChangePassword,
  supabaseSignIn,
  supabaseSignOut,
  type SupabaseInviteType,
} from './supabase-auth';
import {
  friendlyChangePasswordError,
  friendlyInviteError,
  friendlyLoginError,
  type AuthActionResult,
} from './auth-errors';
import * as apiActions from './api-actions';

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
async function seed_confirmBooking(id: string): Promise<void> {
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
async function seed_declineBooking(id: string, reason?: string): Promise<void> {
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

let appointmentSeq = 0;

/** Assignee must be active staff matching the service line (backend
 *  assertAssignableStaff mirror). Returns the error or null. */
function assignableStaffError(serviceId: string, staffId: string): string | null {
  let service;
  try {
    service = getService(serviceId);
  } catch {
    return `Unknown or inactive service: ${serviceId}.`;
  }
  const member = __store.teamMembers.find((m) => m.id === staffId);
  const staff = __store.staff.find((m) => m.id === staffId);
  if (!staff) return 'Staff member not found.';
  if (member && member.status !== 'active') {
    return `${staff.name} is not an active staff member.`;
  }
  if (service.role === 'groomer' && staff.role !== 'groomer') {
    return 'Grooming bookings must be assigned to a groomer.';
  }
  if (service.role !== 'groomer' && staff.role === 'groomer') {
    return 'Clinical bookings must be assigned to a vet or vet assistant.';
  }
  return null;
}

// ---------------------------------------------------------------- promo (Slice C)

interface SeedPromoClaim {
  code: string;
  discountCentavos: number;
}

/**
 * Seed-mode mirror of backend claimPromo (services/promo.ts): validate
 * + claim one use. Discount computed from the stored total in
 * centavos; booking discounts floor to whole pesos. The caller pushes
 * the redemption record once the booking/order id exists.
 */
function claimSeedPromo(input: {
  code?: string;
  totalCentavos: number;
  wholePesos?: boolean;
  serviceId?: string;
  petId?: string;
}): { ok: true; claim: SeedPromoClaim | null } | { ok: false; error: string } {
  const code = (input.code ?? '').trim().toUpperCase();
  if (!code) return { ok: true, claim: null };
  const promo = __store.promoCodes.find((x) => x.code === code);
  if (!promo || promo.active === false) {
    return { ok: false, error: "That promo code isn't valid." };
  }
  if (promo.expiresAt && promo.expiresAt <= nowManilaISO()) {
    return { ok: false, error: 'That promo code has expired.' };
  }
  const value = promo.discountValue ?? 0;
  const sane =
    promo.discountType === 'fixed'
      ? value > 0
      : value >= 1 && value <= 100;
  if (!sane) return { ok: false, error: "That promo code isn't valid." };
  if (promo.serviceId && promo.serviceId !== input.serviceId) {
    let scopedName = 'a specific service';
    try {
      scopedName = getService(promo.serviceId).name;
    } catch { /* historical service id */ }
    return {
      ok: false,
      error: `${code} only applies to ${scopedName} bookings.`,
    };
  }
  if (promo.oncePerPet) {
    if (!input.petId) {
      return {
        ok: false,
        error: `${code} is one use per pet — apply it on a booking for that pet.`,
      };
    }
    if (
      __store.promoRedemptions.some(
        (r) => r.code === code && r.petId === input.petId,
      )
    ) {
      return {
        ok: false,
        error: 'That promo code was already used for this pet.',
      };
    }
  }
  let discountCentavos =
    promo.discountType === 'fixed'
      ? Math.min(Math.round(value * 100), input.totalCentavos)
      : Math.floor((input.totalCentavos * value) / 100);
  discountCentavos = Math.max(
    0, Math.min(discountCentavos, input.totalCentavos),
  );
  if (input.wholePesos) {
    discountCentavos = Math.floor(discountCentavos / 100) * 100;
  }
  if (discountCentavos <= 0) {
    return {
      ok: false,
      error: "That promo code doesn't discount this total.",
    };
  }
  if (typeof promo.remainingUses === 'number') {
    if (promo.remainingUses <= 0) {
      return { ok: false, error: 'That promo code has been used up.' };
    }
    promo.remainingUses -= 1;
  }
  return { ok: true, claim: { code, discountCentavos } };
}

/** Undo-of-create release: drop the redemption, give the use back. */
function releaseSeedPromo(link: { appointmentId?: string; orderId?: string }): void {
  const i = __store.promoRedemptions.findIndex((r) =>
    link.appointmentId
      ? r.appointmentId === link.appointmentId
      : r.orderId === link.orderId,
  );
  if (i < 0) return;
  const [redemption] = __store.promoRedemptions.splice(i, 1);
  const promo = __store.promoCodes.find((x) => x.code === redemption.code);
  if (promo && typeof promo.remainingUses === 'number') {
    promo.remainingUses += 1;
  }
}

/**
 * Create a booking request (staff form, Slice B). Starts requestPending
 * exactly like a customer request — confirm/decline is where clinical
 * vs grooming rights bite, so any bookings-capability role may create.
 * Price/duration derive from the catalog service; overlapping
 * non-cancelled appointments for the assignee are refused.
 */
async function seed_createAppointment(
  input: AppointmentInput,
): Promise<
  { ok: true; appointment: Appointment } | { ok: false; error: string }
> {
  await requireCapability('bookings');
  const pet = getPet(input.petId);
  if (!pet) return { ok: false, error: 'Pet not found.' };
  let service;
  try {
    service = getService(input.serviceId);
  } catch {
    return { ok: false, error: `Unknown or inactive service: ${input.serviceId}.` };
  }
  if (service.active === false) {
    return { ok: false, error: `Unknown or inactive service: ${input.serviceId}.` };
  }
  const staffError = assignableStaffError(input.serviceId, input.staffId);
  if (staffError) return { ok: false, error: staffError };
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(input.start)) {
    return { ok: false, error: 'Pick a date and time.' };
  }
  const startMs = new Date(input.start).getTime();
  const endMs = startMs + service.durationMinutes * 60_000;
  const clash = __store.appointments.find(
    (a) =>
      a.staffId === input.staffId &&
      a.status !== 'cancelled' &&
      new Date(a.start).getTime() < endMs &&
      new Date(a.start).getTime() + a.durationMinutes * 60_000 > startMs,
  );
  if (clash) {
    return {
      ok: false,
      error: `That time overlaps an existing ${getService(clash.serviceId).name} appointment (${clash.id}) for the assigned staff member.`,
    };
  }
  const promo = claimSeedPromo({
    code: input.promoCode,
    totalCentavos: Math.round(service.price * 100),
    wholePesos: true,
    serviceId: service.id,
    petId: pet.id,
  });
  if (!promo.ok) return promo;
  const discount = promo.claim ? promo.claim.discountCentavos / 100 : 0;
  const appointment: Appointment = {
    id: `ap-new-${++appointmentSeq}`,
    petId: pet.id,
    serviceId: service.id,
    staffId: input.staffId,
    start: input.start.length === 16 ? `${input.start}:00` : input.start,
    durationMinutes: service.durationMinutes,
    status: 'requestPending',
    price: service.price - discount,
    promoCode: promo.claim?.code,
    discount: discount || undefined,
    sickPet: input.sickPet ?? false,
    notes: input.notes?.trim() || undefined,
  };
  __store.appointments.push(appointment);
  if (promo.claim) {
    __store.promoRedemptions.push({
      code: promo.claim.code,
      petId: pet.id,
      appointmentId: appointment.id,
    });
  }
  recordInverse(
    `Booking request created for ${pet.name}.`,
    'deleteAppointment',
    [appointment.id],
    'createAppointment',
    [appointment.id],
  );
  refresh('/appointments');
  refresh('/bookings');
  return { ok: true, appointment };
}

/** Delete a still-pending request — Undo of staff create. Decision
 *  rights apply (groomer: own grooming only). */
async function seed_deleteAppointment(
  id: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const a = findAppointment(id);
  await requireBookingDecision(a);
  if (a.status !== 'requestPending') {
    return {
      ok: false,
      error: `Only a pending booking request can be deleted (${id} is ${a.status}).`,
    };
  }
  releaseSeedPromo({ appointmentId: id });
  __store.appointments.splice(__store.appointments.indexOf(a), 1);
  refresh('/appointments');
  refresh('/bookings');
  return { ok: true };
}

/** Owner of a pet in the seed store, when linked. */
function ownerOfPet(petId: string): Owner | undefined {
  return __store.owners.find((o) => o.petIds.includes(petId));
}

/**
 * Mark a confirmed/booked visit a no-show (Slice B counters): due,
 * not checked in, not already marked. Increments the client's
 * noShows; status unchanged.
 */
async function seed_markNoShow(
  id: string,
): Promise<
  { ok: true; appointment: Appointment } | { ok: false; error: string }
> {
  await requireCapability('checkin');
  const a = findAppointment(id);
  if (a.status !== 'confirmed' && a.status !== 'booked') {
    return {
      ok: false,
      error: `Only confirmed or booked appointments can be marked no-show (${id} is ${a.status}).`,
    };
  }
  if (a.noShowAt) {
    return { ok: false, error: 'That appointment is already marked no-show.' };
  }
  if (a.start > nowManilaISO()) {
    return {
      ok: false,
      error: 'That appointment has not started yet — it cannot be a no-show.',
    };
  }
  if (__store.waitingEntries.some((w) => w.appointmentId === id)) {
    return {
      ok: false,
      error: 'That appointment was checked in — it is not a no-show.',
    };
  }
  a.noShowAt = nowManilaISO();
  const owner = ownerOfPet(a.petId);
  if (owner) owner.noShows += 1;
  recordInverse(
    'Marked no-show.',
    'undoNoShow',
    [id],
    'markNoShow',
    [id],
  );
  refresh('/appointments');
  refresh('/clients');
  return { ok: true, appointment: a };
}

/** Undo a no-show mark: clears the marker and the counter increment. */
async function seed_undoNoShow(
  id: string,
): Promise<
  { ok: true; appointment: Appointment } | { ok: false; error: string }
> {
  await requireCapability('checkin');
  const a = findAppointment(id);
  if (!a.noShowAt) {
    return { ok: false, error: 'That appointment is not marked no-show.' };
  }
  a.noShowAt = undefined;
  const owner = ownerOfPet(a.petId);
  if (owner) owner.noShows = Math.max(0, owner.noShows - 1);
  refresh('/appointments');
  refresh('/clients');
  return { ok: true, appointment: a };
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
async function seed_recordVerdict(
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
async function seed_sendStaffReply(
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
async function seed_rescheduleBooking(id: string, newStart: string): Promise<void> {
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
async function seed_undoRescheduleBooking(id: string, originalStart: string): Promise<void> {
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
async function seed_undoBookingDecision(id: string): Promise<void> {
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
async function seed_overrideUrgency(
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
async function seed_escalateTriage(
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
async function seed_undoTriageVerdict(id: string): Promise<TriageCase> {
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

let triageCaseSeq = 0;

/**
 * Create a triage case from a staff-entered report. Admin/Doctor only
 * (triageConfirm). Suggestion fields default by urgency; the case
 * starts unreviewed. Undo deletes it (deleteTriageCase).
 */
async function seed_createTriageCase(
  input: TriageCaseInput,
): Promise<
  { ok: true; triageCase: TriageCase } | { ok: false; error: string }
> {
  await requireCapability('triageConfirm');
  const pet = getPet(input.petId);
  if (!pet) return { ok: false, error: `Unknown pet ${input.petId}.` };
  const summary = input.summary.trim();
  if (!summary) return { ok: false, error: 'Describe the symptoms first.' };
  const fallback = defaultTriageSuggestion(input.urgency);
  const triageCase: TriageCase = {
    id: `tc-new-${++triageCaseSeq}`,
    petId: pet.id,
    summary,
    urgency: input.urgency,
    recommendation: input.recommendation?.trim() || fallback.recommendation,
    route: input.route ?? fallback.route,
    createdAt: nowManilaISO(),
    reviewStatus: 'new',
  };
  __store.triageQueue.push(triageCase);
  recordInverse(
    `Triage case created for ${pet.name}.`,
    'deleteTriageCase',
    [triageCase.id],
    'createTriageCase',
    [triageCase.id],
  );
  refresh('/triage');
  return { ok: true, triageCase };
}

/** Delete an unreviewed triage case — the Undo path of create. */
async function seed_deleteTriageCase(
  id: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireCapability('triageConfirm');
  const i = __store.triageQueue.findIndex((t) => t.id === id);
  if (i < 0) return { ok: false, error: `Unknown triage case ${id}` };
  if (__store.triageQueue[i].reviewStatus === 'reviewed') {
    return {
      ok: false,
      error: `Triage case ${id} was already reviewed and cannot be deleted.`,
    };
  }
  __store.triageQueue.splice(i, 1);
  refresh('/triage');
  return { ok: true };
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
  { prevStatus: string; refundId?: string; restocked: boolean }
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
let orderSeq = 0;

function newSeedPickupCode(): string {
  for (let attempt = 0; attempt < 20; attempt++) {
    const code = `PC-${String(Math.floor(Math.random() * 10000)).padStart(4, '0')}`;
    const clash = __store.orders.some(
      (o) =>
        o.pickupCode === code &&
        o.status !== 'pickedUp' &&
        o.status !== 'cancelled',
    );
    if (!clash) return code;
  }
  throw new Error('Could not assign a pickup code — try again.');
}

/**
 * Create a pickup order at the counter. Prices derive from product
 * rows; stock is checked, never deducted (pickup deducts). Starts
 * pendingPayment. Undo deletes the unpaid order.
 */
async function seed_createOrder(
  input: OrderInput,
): Promise<{ ok: true; order: Order } | { ok: false; error: string }> {
  await requireCapability('ordersAdvance');
  if (!input.lines?.length)
    return { ok: false, error: 'Add at least one product to the order.' };
  const client = input.clientId
    ? __store.owners.find((o) => o.id === input.clientId)
    : undefined;
  if (input.clientId && !client)
    return { ok: false, error: `Unknown client ${input.clientId}.` };
  const merged = new Map<string, number>();
  for (const line of input.lines) {
    if (!Number.isInteger(line.qty) || line.qty < 1 || line.qty > 1000) {
      return {
        ok: false,
        error: 'Quantities must be whole numbers between 1 and 1000.',
      };
    }
    merged.set(line.productId, (merged.get(line.productId) ?? 0) + line.qty);
  }
  const lines: Order['lines'] = [];
  for (const [productId, qty] of merged) {
    const product = __store.products.find((x) => x.id === productId);
    if (!product) return { ok: false, error: `Unknown product ${productId}.` };
    if (product.restricted && !product.signoff) {
      return {
        ok: false,
        error: `${product.name} is restricted and needs a vet sign-off in Inventory before it can be sold.`,
      };
    }
    if (qty > product.stock) {
      return { ok: false, error: `Only ${product.stock} × ${product.name} in stock.` };
    }
    lines.push({ productId, qty, unitPrice: product.price });
  }
  const subtotalCentavos = lines.reduce(
    (sum, l) => sum + Math.round(l.qty * l.unitPrice * 100), 0,
  );
  const promo = claimSeedPromo({
    code: input.promoCode,
    totalCentavos: subtotalCentavos,
  });
  if (!promo.ok) return promo;
  const discountCentavos = promo.claim?.discountCentavos ?? 0;
  const order: Order = {
    id: `o-new-${++orderSeq}`,
    placedAt: nowManilaISO(),
    lines,
    status: 'pendingPayment',
    pickupCode: newSeedPickupCode(),
    method: 'Cash',
    clientId: client?.id,
    clientName: client?.name,
    promoCode: promo.claim?.code,
    discount: discountCentavos ? discountCentavos / 100 : undefined,
    total: (subtotalCentavos - discountCentavos) / 100,
  };
  __store.orders.unshift(order);
  if (promo.claim) {
    __store.promoRedemptions.push({
      code: promo.claim.code,
      orderId: order.id,
    });
  }
  recordInverse(
    `Order ${order.pickupCode} created.`,
    'deleteOrder',
    [order.id],
    'createOrder',
    [order.id],
  );
  refresh('/orders');
  return { ok: true, order: { ...order } };
}

/** Record payment: pendingPayment -> paid, method allowlisted. */
async function seed_recordOrderPayment(
  id: string,
  method: PaymentMethod,
): Promise<{ ok: true; order: Order } | { ok: false; error: string }> {
  await requireCapability('ordersAdvance');
  const label = PAYMENT_METHOD_LABEL[method];
  if (!label) return { ok: false, error: 'Pick a payment method.' };
  let o: Order;
  try {
    o = getOrder(id);
  } catch {
    return { ok: false, error: `Unknown order ${id}` };
  }
  if (o.status !== 'pendingPayment') {
    return { ok: false, error: `Order ${id} cannot take payment from ${o.status}` };
  }
  o.status = 'paid';
  o.method = label;
  o.paidAt = nowManilaISO();
  recordInverse(
    `Order ${o.pickupCode} paid.`,
    'unrecordOrderPayment',
    [id],
    'recordOrderPayment',
    [id],
  );
  refresh('/orders');
  refresh('/billing');
  return { ok: true, order: { ...o } };
}

/** Undo a recorded payment: paid (with paidAt) -> pendingPayment. */
async function seed_unrecordOrderPayment(
  id: string,
): Promise<{ ok: true; order: Order } | { ok: false; error: string }> {
  await requireCapability('ordersAdvance');
  let o: Order;
  try {
    o = getOrder(id);
  } catch {
    return { ok: false, error: `Unknown order ${id}` };
  }
  if (o.status !== 'paid' || !o.paidAt) {
    return { ok: false, error: `Order ${id} has no recorded payment to undo.` };
  }
  o.status = 'pendingPayment';
  delete o.paidAt;
  refresh('/orders');
  refresh('/billing');
  return { ok: true, order: { ...o } };
}

/** Delete an unpaid order — the Undo path of createOrder. */
async function seed_deleteOrder(
  id: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireCapability('ordersAdvance');
  const i = __store.orders.findIndex((o) => o.id === id);
  if (i < 0) return { ok: false, error: `Unknown order ${id}` };
  if (__store.orders[i].status !== 'pendingPayment') {
    return {
      ok: false,
      error: `Order ${id} cannot be deleted from ${__store.orders[i].status}; cancel it instead.`,
    };
  }
  releaseSeedPromo({ orderId: id });
  __store.orders.splice(i, 1);
  refresh('/orders');
  return { ok: true };
}

async function seed_advanceOrder(id: string): Promise<{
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
async function seed_stepBackOrder(id: string): Promise<{ order: Order }> {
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
async function seed_verifyPickupCode(
  id: string,
  code: string,
): Promise<{ order: Order; deducted: StockAdjustment[]; skipped: string[] }> {
  await requireCapability('ordersAdvance');
  const o = getOrder(id);
  if (o.status === 'pickedUp' || o.status === 'cancelled') {
    throw new Error(`Order ${id} is already ${o.status}`);
  }
  if (o.status === 'pendingPayment') {
    throw new Error('Record payment before pickup.');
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
async function seed_undoPickupOrder(id: string): Promise<{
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
async function seed_cancelOrder(id: string): Promise<{ refund: Refund | null; order: Order }> {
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
  // An unpaid order was never charged: no refund record.
  const refund: Refund | null =
    prevStatus === 'pendingPayment'
      ? null
      : {
          id: `rf-${id}-${__store.refunds.length + 1}`,
          orderId: id,
          amount: orderTotal(o),
          reason: `Order ${id} cancelled and refunded`,
          at: nowManilaISO(),
          by: me.name,
        };
  if (refund) __store.refunds.push(refund);
  orderCancelSnap.set(id, { prevStatus, refundId: refund?.id, restocked });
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
async function seed_undoCancelOrder(id: string): Promise<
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
async function seed_assignThread(threadId: string, staffId: string): Promise<void> {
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

let threadSeq = 0;

/** Chat author for the signed-in role (admin replies as vetAssistant,
 *  the clinic-team voice — backend authorFor mirror). */
function authorForRole(role: DemoUser['role']): ChatAuthor {
  return role === 'vet' ? 'vet' : role === 'staffGroomer' ? 'groomer' : 'vetAssistant';
}

/**
 * Start a thread to a client with an opening staff message (Slice B).
 * The pet, when named, must belong to that client. The creator is
 * assignee when they have a staff row.
 */
async function seed_createThread(
  input: ThreadInput,
): Promise<{ ok: true; thread: Thread } | { ok: false; error: string }> {
  const me = await requireCapability('inbox');
  const owner = __store.owners.find((o) => o.id === input.clientId);
  if (!owner) return { ok: false, error: 'Client not found.' };
  const subject = input.subject.trim();
  if (!subject) return { ok: false, error: 'Enter a subject.' };
  const text = input.message.trim();
  if (!text) return { ok: false, error: 'Enter a message.' };
  let pet: Pet | undefined;
  if (input.petId) {
    pet = getPet(input.petId);
    if (!pet) return { ok: false, error: 'Pet not found.' };
    if (!owner.petIds.includes(pet.id)) {
      return { ok: false, error: `${pet.name} does not belong to ${owner.name}.` };
    }
  }
  const id = `th-new-${++threadSeq}`;
  const message: ThreadMessage = {
    id: `m-new-${threadSeq}`,
    threadId: id,
    author: authorForRole(me.role),
    text,
    at: nowManilaISO(),
    kind: 'text',
    sentByMe: false,
  };
  const thread: Thread = {
    id,
    title: subject,
    subtitle: pet ? `${owner.name} · ${pet.name}` : owner.name,
    unread: false,
    lastMessage: message,
    petId: pet?.id,
    clientId: owner.id,
    assigneeId: me.staffId ?? undefined,
  };
  __store.threads.push(thread);
  __store.threadMessages.push(message);
  recordInverse(
    `Thread started with ${owner.name}.`,
    'deleteThread',
    [id],
    'createThread',
    [id],
  );
  refresh('/inbox');
  return { ok: true, thread };
}

/** Delete a thread — only the Undo of staff create. Refused once the
 *  conversation has replies or any customer message. */
async function seed_deleteThread(
  id: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireCapability('inbox');
  const i = __store.threads.findIndex((t) => t.id === id);
  if (i < 0) return { ok: false, error: `Unknown thread ${id}` };
  const messages = __store.threadMessages.filter((m) => m.threadId === id);
  if (messages.length > 1 || messages.some((m) => m.sentByMe)) {
    return {
      ok: false,
      error: 'That conversation has replies and cannot be deleted.',
    };
  }
  __store.threads.splice(i, 1);
  __store.threadMessages = __store.threadMessages.filter(
    (m) => m.threadId !== id,
  );
  refresh('/inbox');
  return { ok: true };
}

// ---------------------------------------------------------------- availability

/** Replace a staff member's weekly hours. */
async function seed_updateWeeklyHours(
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
async function seed_signOffProduct(id: string, staffId: string): Promise<Product> {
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
async function seed_undoSignOffProduct(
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
async function seed_addProduct(input: {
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
async function seed_createPurchaseOrder(input: {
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
async function seed_sendPurchaseOrder(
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
async function seed_unsendPurchaseOrder(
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
async function seed_markPurchaseOrderReceived(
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
async function seed_unmarkPurchaseOrderReceived(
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
async function seed_deletePurchaseOrder(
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
async function seed_restorePurchaseOrder(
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
async function seed_createTemplate(input: {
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
async function seed_updateTemplate(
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
async function seed_deleteTemplate(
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
async function seed_restoreTemplate(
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
async function seed_updateNotification(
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
async function seed_updateClinicProfile(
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
async function seed_updateBookingPrefs(patch: Partial<{ slotMinutes: number; reminderLeadHours: number }>): Promise<void> {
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
async function seed_updateNotificationPref(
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
async function seed_resetNotificationPrefs(): Promise<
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
async function seed_restoreNotificationPrefs(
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
async function seed_updateOwnProfile(patch: {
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

// ---------------------------------------------------------------- real session (Module 7)

// Email+password against POST /api/v1/auth/login (NestJS default) or
// Supabase Auth (CAREPAWS_BACKEND=supabase, Phase 5); httpOnly access +
// refresh (30d, rotating) cookies either way. redirect() throws to
// navigate; it must stay outside any try/catch.

/** Sign in with email + password, land on /. Expected failures are RETURNED as { error } — a thrown
 *  Server Action error is redacted by Next.js in production into raw
 *  React error #441, which must never reach the login form. `turnstileToken` is the
 *  Cloudflare Turnstile token from the login widget (undefined when the
 *  widget is not configured); the API verifies it server-side. */
export async function signIn(
  email: string,
  password: string,
  turnstileToken?: string,
): Promise<AuthActionResult> {
  consumeLastChange();
  // Forward the end user's IP for Turnstile's remoteip check — the API
  // call itself originates from this frontend host, not the browser.
  let remoteIp: string | undefined;
  try {
    const forwarded = (await headers()).get('x-forwarded-for');
    remoteIp = forwarded?.split(',')[0]?.trim() || undefined;
  } catch {
    /* headers unavailable (tests) — remoteip is optional */
  }
  try {
    if (backendFlag() === 'supabase') {
      // Phase 5: Supabase Auth password grant; the Turnstile token is
      // verified by Auth server-side (captchaToken). remoteIp is not
      // forwarded — Auth sees this host, same as the NestJS call did
      // before the explicit forward was added.
      await supabaseSignIn(email, password, turnstileToken);
    } else {
      await apiLogin(email, password, turnstileToken, remoteIp);
    }
  } catch (err) {
    return { error: friendlyLoginError(err) };
  }
  redirect('/');
}

/** Accept a team invite link: set the password, activate the account and
 *  land signed-in on /. Expected failures are RETURNED as { error }
 *  (thrown Server Action errors are redacted in production — React
 *  error #441 — and must never reach the form). Live API only —
 *  seed mode has no invite tokens. */
export async function acceptInvite(
  token: string,
  password: string,
  inviteType?: SupabaseInviteType,
): Promise<AuthActionResult> {
  consumeLastChange();
  if (seedMode()) {
    return { error: 'Invite links need the live API (seed mode).' };
  }
  try {
    if (backendFlag() === 'supabase') {
      // Phase 5: token is the generateLink token_hash (see
      // lib/supabase-auth.ts link design); type invite|recovery.
      await supabaseAcceptInvite(token, password, inviteType ?? 'invite');
    } else {
      await apiAcceptInvite(token, password);
    }
  } catch (err) {
    return { error: friendlyInviteError(err) };
  }
  redirect('/');
}

/** Accept an invite/recovery link that redirected with the session in
 *  the URL fragment (raw generateLink action_link). Supabase backend
 *  only; the form scrubs the fragment from history after capture.
 *  Expected failures RETURN { error } like acceptInvite. */
export async function acceptInviteWithSession(
  accessToken: string,
  refreshToken: string,
  password: string,
): Promise<AuthActionResult> {
  consumeLastChange();
  if (seedMode() || backendFlag() !== 'supabase') {
    return { error: 'Invite links need the live API (seed mode).' };
  }
  try {
    await supabaseAcceptInviteSession(accessToken, refreshToken, password);
  } catch (err) {
    return { error: friendlyInviteError(err) };
  }
  redirect('/');
}

/** Sign out: revoke the refresh family server-side, clear cookies. */
export async function signOut(): Promise<void> {
  consumeLastChange();
  if (backendFlag() === 'supabase') {
    await supabaseSignOut();
  } else {
    await apiLogout();
  }
  // Clear the other backend's cookies too: after a flag flip/rollback
  // a stale session pair must not resurrect on the next flip.
  await clearTokenCookies();
  await clearSupabaseSessionCookies();
  try {
    (await cookies()).delete(DEMO_ROLE_COOKIE);
  } catch {
    /* read-only scope */
  }
  redirect('/login');
}

/** Change own password (Settings). Revokes all refresh families
 *  server-side, so the user signs in again everywhere. */
export async function changePassword(
  currentPassword: string,
  newPassword: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (seedMode()) {
    return {
      ok: false,
      error: 'Password changes need the live API (seed mode).',
    };
  }
  try {
    if (backendFlag() === 'supabase') {
      await supabaseChangePassword(currentPassword, newPassword);
    } else {
      await apiPost('/auth/change-password', { currentPassword, newPassword });
    }
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      // Supabase errors are codes/status only — map to friendly copy,
      // never raw Auth text. NestJS wording is already safe/generic.
      error:
        backendFlag() === 'supabase'
          ? friendlyChangePasswordError(e)
          : e instanceof Error
            ? e.message
            : 'Could not change password.',
    };
  }
}

// ---------------------------------------------------------------- admin workspace (Phase G)

// Every admin action re-checks the demo role and throws 'Admin only'
// otherwise (Admin and Super Admin both pass requireAdmin). Target rules
// mirror the backend: the Super Admin row is protected from everyone,
// and the single Admin (Joanne) row is manageable only by the Super
// Admin — guardTeamTarget enforces both, plus the legacy identity edge.

/** Admin-tier guard for all actions below (Admin or Super Admin).
 * Resolves the acting user from the demo session cookie (same as
 * currentActor) and throws 'Admin only' otherwise — so a forged or
 * clinical-role cookie can never pass in production. */
async function assertAdmin(): Promise<DemoUser> {
  const u = await currentActor();
  requireAdmin(u);
  return u;
}

/** Team-target guard mirroring the backend: Super Admin row untouchable
 *  by anyone; Admin row Super-Admin-only; clinical rows Admin/Super
 *  Admin. The legacy identity edge (a clinical row colliding with the
 *  signed-in Admin/Super Admin identity) stays refused defensively. */
function guardTeamTarget(me: DemoUser, m: TeamMember): void {
  if (m.accessRole === 'superAdmin') {
    throw new Error(
      'The Super Admin account is protected and cannot be changed here.',
    );
  }
  if (!canManageTeamMember(me.role, m.accessRole)) {
    throw new Error(
      'The single admin account can only be changed by the Super Admin.',
    );
  }
  if (
    (me.role === 'admin' || me.role === 'superAdmin') &&
    m.accessRole !== 'admin' &&
    (m.name === me.name || (me.staffId !== null && m.id === me.staffId))
  ) {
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
 * the admin and super admin roles can never be granted. Returns the
 * created member so the UI can Undo (revokeInvite) without re-reading
 * the store.
 */
async function seed_inviteStaffMember(input: {
  name: string;
  email: string;
  accessRole: ClinicalRole;
  clinicalRole?: StaffRole;
}): Promise<InviteResult> {
  const me = await assertAdmin();
  const name = input.name.trim();
  const email = input.email.trim();
  if (!name) throw new Error('Enter the team member\u2019s name.');
  if (!/^\S+@\S+\.\S+$/.test(email))
    throw new Error('Enter a valid email address.');
  if (input.accessRole !== 'vet' && input.accessRole !== 'staffGroomer')
    throw new Error(
      'Role must be Doctor or Staff & Groomer — the admin and super admin roles cannot be granted.',
    );
  if (input.accessRole === 'vet' && input.clinicalRole && input.clinicalRole !== 'vet')
    throw new Error('A Doctor invite must have the Veterinarian clinical role.');
  if (input.accessRole === 'staffGroomer' && input.clinicalRole === 'vet')
    throw new Error(
      'Staff & Groomer invites take the Vet Assistant or Groomer clinical role.',
    );
  const role: StaffRole =
    input.accessRole === 'vet'
      ? 'vet'
      : input.clinicalRole === 'groomer'
        ? 'groomer'
        : 'vetAssistant';
  const member: TeamMember = {
    id: `s-inv-${++inviteSeq}`,
    name,
    role,
    accessRole: input.accessRole,
    initials: initialsFor(name),
    focus:
      role === 'vet'
        ? 'Veterinarian'
        : role === 'groomer'
          ? 'Groomer'
          : 'Clinic staff',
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
    `Invited as ${role === 'groomer' ? 'Groomer (Staff & Groomer access)' : ACCESS_ROLE_LABEL[input.accessRole]} (${email}).`,
  );
  refresh('/admin/team');
  refresh('/team');
  return member;
}

/**
 * Resend a pending invite. Live mode rotates the accept token and
 * returns the new one once; seed mode has no tokens, so it only
 * validates and returns the member with no link to show.
 */
async function seed_resendInvite(id: string): Promise<InviteResult> {
  const me = await assertAdmin();
  const m = findTeamMember(id);
  guardTeamTarget(me, m);
  if (m.status !== 'invited')
    throw new Error('Only pending invites can be resent.');
  m.invitedAt = nowManilaISO();
  logAdminAudit(
    me.name,
    'Resent invite link',
    m.name,
    `Invite to ${m.loginEmail ?? 'the new member'} resent (seed mode — no link generated).`,
  );
  refresh('/admin/team');
  refresh('/team');
  return { ...m };
}

/** Revoke a pending invite (the Undo of inviteStaffMember). */
async function seed_revokeInvite(id: string): Promise<void> {
  const me = await assertAdmin();
  const i = __store.teamMembers.findIndex((m) => m.id === id);
  if (i < 0) throw new Error(`Unknown team member ${id}`);
  const m = __store.teamMembers[i];
  guardTeamTarget(me, m);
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
async function seed_deactivateStaffMember(id: string): Promise<void> {
  const me = await assertAdmin();
  const m = findTeamMember(id);
  guardTeamTarget(me, m);
  if (m.status === 'deactivated')
    throw new Error(`${m.name} is already deactivated.`);
  if (m.status === 'invited')
    throw new Error(
      `${m.name} hasn't accepted their invite yet — revoke the invite instead of deactivating.`,
    );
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
async function seed_reactivateStaffMember(id: string): Promise<void> {
  const me = await assertAdmin();
  const m = findTeamMember(id);
  guardTeamTarget(me, m);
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

/** Change a member's clinical role (vet/vetAssistant/groomer — never
 *  admin/super admin; Admin row only when the actor is Super Admin). */
async function seed_updateStaffClinicalRole(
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
  guardTeamTarget(me, m);
  if (role !== 'vet' && role !== 'vetAssistant' && role !== 'groomer')
    throw new Error(
      'Clinical role must be Veterinarian, Vet Assistant, or Groomer — never admin or super admin.',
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
async function seed_getAssignedThreads(staffId: string): Promise<Thread[]> {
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
async function seed_savePermissions(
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
async function seed_saveAnnouncementDraft(input: {
  title: string;
  body: string;
  audience: Announcement['audience'];
  channel?: AnnouncementChannel;
}): Promise<Announcement> {
  await requireCapability('announcements');
  const me = await currentActor();
  const title = input.title.trim();
  const body = input.body.trim();
  if (!title) throw new Error('Give the announcement a title.');
  if (!body) throw new Error('Write the announcement body.');
  if (
    input.audience !== 'all' &&
    input.audience !== 'app-users' &&
    input.audience !== 'awaiting-pickup'
  )
    throw new Error('Pick an audience.');
  const channel = input.channel ?? 'in-app';
  if (!['in-app', 'sms', 'email', 'push'].includes(channel))
    throw new Error('Pick a channel.');
  const a: Announcement = {
    id: `an-new-${++announcementSeq}`,
    title,
    body,
    audience: input.audience,
    channel,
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
async function seed_scheduleAnnouncement(id: string, at: string): Promise<Announcement> {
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
async function seed_unscheduleAnnouncement(id: string): Promise<Announcement> {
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
async function seed_sendAnnouncement(id: string): Promise<Announcement> {
  await requireCapability('announcements');
  const me = await currentActor();
  const a = findAnnouncement(id);
  if (a.status === 'sent')
    throw new Error('That announcement was already sent.');
  a.status = 'sent';
  a.sentAt = nowManilaISO();
  a.scheduledFor = undefined;
  if (a.audienceCount == null) {
    // Awaiting-pickup resolves from live orders (distinct clients);
    // other audiences keep the demo size in seed mode. The API
    // resolves all three from live data.
    a.audienceCount =
      a.audience === 'awaiting-pickup'
        ? new Set(
            __store.orders
              .filter((o) => o.status === 'readyForPickup' && o.clientId)
              .map((o) => o.clientId),
          ).size
        : 1284;
  }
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
async function seed_undoSendAnnouncement(id: string): Promise<Announcement> {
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
async function seed_deleteAnnouncement(id: string): Promise<Announcement> {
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
async function seed_restoreAnnouncement(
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
async function seed_markNotificationRead(id: string): Promise<ClinicNotification> {
  const me = await currentActor();
  const n = findNotification(id);
  if (!notificationVisible(me.role, n, me.staffId))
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
async function seed_markAllNotificationsRead(): Promise<ClinicNotification[]> {
  const me = await currentActor();
  const unreadIds = __store.notifications
    .filter((n) => notificationVisible(me.role, n, me.staffId) && !n.read)
    .map((n) => n.id);
  for (const n of __store.notifications) {
    if (notificationVisible(me.role, n, me.staffId)) n.read = true;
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
  return visibleNotifications(me.role, me.staffId);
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
async function seed_checkInAppointment(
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
async function seed_undoCheckIn(id: string): Promise<Appointment> {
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
async function seed_advanceQueue(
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
      // Slice B counters: a completed visit counts for the pet's
      // client (stored counters are the seed-history baseline).
      const client = ownerOfPet(a.petId);
      if (client) {
        client.visitCount += 1;
        w.visitCountedAt = nowManilaISO();
      }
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
async function seed_undoQueueAdvance(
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
    if (w.visitCountedAt) {
      const appt = __store.appointments.find((x) => x.id === w.appointmentId);
      const client = appt ? ownerOfPet(appt.petId) : undefined;
      if (client) client.visitCount = Math.max(0, client.visitCount - 1);
      w.visitCountedAt = undefined;
    }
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
async function seed_joinWaitlist(input: {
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
async function seed_notifyWaitlist(id: string): Promise<WaitlistEntry> {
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
let supplierSeq = 0;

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
async function seed_registerClient(input: {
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
async function seed_undoRegisterClient(id: string): Promise<void> {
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

// ---------------------------------------------------------------- Slice C: catalog, client edit, appearance

function validateServiceInput(
  input: ServiceInput,
  selfId?: string,
): string | null {
  const name = input.name?.trim() ?? '';
  if (name.length < 2) return 'Give the service a name.';
  if (
    __store.services.some(
      (x) => x.id !== selfId && x.name.toLowerCase() === name.toLowerCase(),
    )
  ) {
    return `A service named "${name}" already exists.`;
  }
  if (
    !Number.isInteger(input.durationMinutes) ||
    input.durationMinutes < 5 ||
    input.durationMinutes > 480
  ) {
    return 'Duration must be between 5 and 480 minutes.';
  }
  if (
    typeof input.price !== 'number' ||
    !Number.isInteger(input.price) ||
    input.price < 0 ||
    input.price > 100_000
  ) {
    return 'Price must be a whole-peso amount up to ₱100,000.';
  }
  if (!['vet', 'vetAssistant', 'groomer'].includes(input.role)) {
    return 'Pick a clinical role.';
  }
  return null;
}

/** Admin-only (settingsClinic, locked in the roles editor). */
async function seed_createService(
  input: ServiceInput,
): Promise<{ ok: true; service: Service } | { ok: false; error: string }> {
  await requireCapability('settingsClinic');
  const error = validateServiceInput(input);
  if (error) return { ok: false, error };
  const me = await currentActor();
  let id = `sv-${Math.random().toString(16).slice(2, 10).padEnd(8, '0')}`;
  while (__store.services.some((x) => x.id === id)) {
    id = `sv-${Math.random().toString(16).slice(2, 10).padEnd(8, '0')}`;
  }
  const service: Service = {
    id,
    name: input.name.trim(),
    durationMinutes: input.durationMinutes,
    price: input.price,
    role: input.role,
    active: input.active ?? true,
    sortOrder:
      input.sortOrder ??
      Math.max(0, ...__store.services.map((x) => x.sortOrder ?? 0)) + 1,
  };
  __store.services.push(service);
  recordInverse(`Service ${service.name} added.`, 'deleteService', [id], 'createService', [id]);
  logAdminAudit(me.name, 'Created service', service.name,
    `${service.durationMinutes} min · ₱${service.price.toLocaleString()}`);
  refresh('/admin/services');
  refresh('/appointments');
  return { ok: true, service: { ...service } };
}

async function seed_updateService(
  id: string,
  input: Partial<ServiceInput>,
): Promise<{ ok: true; service: Service } | { ok: false; error: string }> {
  await requireCapability('settingsClinic');
  const service = __store.services.find((x) => x.id === id);
  if (!service) return { ok: false, error: 'That service could not be found.' };
  const next: ServiceInput = {
    name: input.name ?? service.name,
    durationMinutes: input.durationMinutes ?? service.durationMinutes,
    price: input.price ?? service.price,
    role: input.role ?? service.role,
    sortOrder: input.sortOrder ?? service.sortOrder,
    active: input.active ?? service.active ?? true,
  };
  const error = validateServiceInput(next, id);
  if (error) return { ok: false, error };
  const me = await currentActor();
  const prev: ServiceInput = {
    name: service.name,
    durationMinutes: service.durationMinutes,
    price: service.price,
    role: service.role,
    sortOrder: service.sortOrder,
    active: service.active ?? true,
  };
  Object.assign(service, { ...next, name: next.name.trim() });
  recordInverse(`Service ${service.name} updated.`, 'updateService', [id, prev], 'updateService', [id, input]);
  logAdminAudit(me.name, 'Updated service', service.name,
    `${service.durationMinutes} min · ₱${service.price.toLocaleString()} · ${service.active === false ? 'inactive' : 'active'}`);
  refresh('/admin/services');
  refresh('/appointments');
  return { ok: true, service: { ...service } };
}

/** Soft-deactivate; undo reactivates. History keeps resolving the row. */
async function seed_deleteService(
  id: string,
): Promise<{ ok: true; service: Service } | { ok: false; error: string }> {
  await requireCapability('settingsClinic');
  const service = __store.services.find((x) => x.id === id);
  if (!service) return { ok: false, error: 'That service could not be found.' };
  const me = await currentActor();
  service.active = false;
  recordInverse(`Service ${service.name} deactivated.`, 'updateService', [id, { active: true }], 'deleteService', [id]);
  logAdminAudit(me.name, 'Deactivated service', service.name, 'Hidden from booking; history kept.');
  refresh('/admin/services');
  refresh('/appointments');
  return { ok: true, service: { ...service } };
}

function validateSupplierInput(
  input: SupplierInput,
): string | null {
  if ((input.name?.trim() ?? '').length < 2) return 'Give the supplier a name.';
  if (!(input.contact?.trim())) return 'Add a contact person.';
  if (digits(input.phone ?? '').length < 7) return 'Enter a valid phone number.';
  if (!/^\S+@\S+\.\S+$/.test((input.email ?? '').trim())) {
    return 'Enter a valid email address.';
  }
  for (const pid of input.productIds ?? []) {
    if (!__store.products.some((x) => x.id === pid)) {
      return `Unknown product: ${pid}.`;
    }
  }
  return null;
}

/** Admin-only (settingsClinic); reads stay open to inventory roles. */
async function seed_createSupplier(
  input: SupplierInput,
): Promise<{ ok: true; supplier: Supplier } | { ok: false; error: string }> {
  await requireCapability('settingsClinic');
  const error = validateSupplierInput(input);
  if (error) return { ok: false, error };
  const me = await currentActor();
  const supplier: Supplier = {
    id: `sup-new-${++supplierSeq}`,
    name: input.name.trim(),
    contact: input.contact.trim(),
    phone: input.phone.trim(),
    email: input.email.trim(),
    productIds: [...new Set(input.productIds ?? [])],
    active: input.active ?? true,
  };
  __store.suppliers.push(supplier);
  recordInverse(`Supplier ${supplier.name} added.`, 'deleteSupplier', [supplier.id], 'createSupplier', [supplier.id]);
  logAdminAudit(me.name, 'Created supplier', supplier.name, supplier.email);
  refresh('/inventory');
  return { ok: true, supplier: { ...supplier } };
}

async function seed_updateSupplier(
  id: string,
  input: Partial<SupplierInput>,
): Promise<{ ok: true; supplier: Supplier } | { ok: false; error: string }> {
  await requireCapability('settingsClinic');
  const supplier = __store.suppliers.find((x) => x.id === id);
  if (!supplier) return { ok: false, error: 'That supplier could not be found.' };
  const next: SupplierInput = {
    name: input.name ?? supplier.name,
    contact: input.contact ?? supplier.contact,
    phone: input.phone ?? supplier.phone,
    email: input.email ?? supplier.email,
    productIds: input.productIds ?? supplier.productIds,
    active: input.active ?? supplier.active ?? true,
  };
  const error = validateSupplierInput(next);
  if (error) return { ok: false, error };
  const me = await currentActor();
  const prev: SupplierInput = {
    name: supplier.name,
    contact: supplier.contact,
    phone: supplier.phone,
    email: supplier.email,
    productIds: [...supplier.productIds],
    active: supplier.active ?? true,
  };
  Object.assign(supplier, {
    ...next,
    name: next.name.trim(),
    contact: next.contact.trim(),
    phone: next.phone.trim(),
    email: next.email.trim(),
    productIds: [...new Set(next.productIds ?? [])],
  });
  recordInverse(`Supplier ${supplier.name} updated.`, 'updateSupplier', [id, prev], 'updateSupplier', [id, input]);
  logAdminAudit(me.name, 'Updated supplier', supplier.name, supplier.email);
  refresh('/inventory');
  return { ok: true, supplier: { ...supplier } };
}

async function seed_deleteSupplier(
  id: string,
): Promise<{ ok: true; supplier: Supplier } | { ok: false; error: string }> {
  await requireCapability('settingsClinic');
  const supplier = __store.suppliers.find((x) => x.id === id);
  if (!supplier) return { ok: false, error: 'That supplier could not be found.' };
  const me = await currentActor();
  supplier.active = false;
  recordInverse(`Supplier ${supplier.name} deactivated.`, 'updateSupplier', [id, { active: true }], 'deleteSupplier', [id]);
  logAdminAudit(me.name, 'Deactivated supplier', supplier.name, 'No new purchase orders; history kept.');
  refresh('/inventory');
  return { ok: true, supplier: { ...supplier } };
}

/** Edit a client (clients capability); phone uniqueness by digits. */
async function seed_updateClient(
  id: string,
  input: { name?: string; phone?: string; email?: string; address?: string },
): Promise<{ ok: true; owner: Owner } | { ok: false; error: string }> {
  await requireCapability('clients');
  const owner = __store.owners.find((o) => o.id === id);
  if (!owner) return { ok: false, error: 'That client could not be found.' };
  const name = (input.name ?? owner.name).trim();
  const phone = (input.phone ?? owner.phone).trim();
  const email = (input.email ?? owner.email ?? '').trim();
  const address = (input.address ?? owner.address ?? '').trim();
  if (name.length < 2) return { ok: false, error: "Enter the client's full name." };
  if (digits(phone).length < 7) return { ok: false, error: 'Enter a valid phone number.' };
  if (email && !/^\S+@\S+\.\S+$/.test(email)) {
    return { ok: false, error: 'Enter a valid email address.' };
  }
  if (
    __store.owners.some(
      (o) => o.id !== id && digits(o.phone) === digits(phone),
    )
  ) {
    return { ok: false, error: 'A client with this phone number is already registered.' };
  }
  const me = await currentActor();
  const prev = {
    name: owner.name,
    phone: owner.phone,
    email: owner.email ?? '',
    address: owner.address ?? '',
  };
  Object.assign(owner, { name, phone, email, address });
  recordInverse(`Client ${name} updated.`, 'updateClient', [id, prev], 'updateClient', [id, input]);
  logAdminAudit(me.name, 'Updated client', name, phone);
  refresh('/clients');
  refresh('/patients');
  return { ok: true, owner: { ...owner } };
}

/**
 * Persist the acting user's appearance preference on their profile
 * (Slice C). Own account only — no target parameter. Deliberately no
 * undo descriptor: a theme toggle is an instant preference, and the
 * shell undo slot stays for data changes.
 */
async function seed_updateAppearance(
  appearance: Appearance,
): Promise<{ ok: true; appearance: Appearance }> {
  await requireCapability('settingsSelf');
  if (!['system', 'light', 'dark'].includes(appearance)) {
    throw new Error('Pick an appearance.');
  }
  const me = await currentActor();
  __store.userProfiles[me.role].appearance = appearance;
  refresh('/settings');
  return { ok: true, appearance };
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
async function seed_markInvoicePaid(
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
  // Slice B counters: paid amount joins the client's lifetime spend.
  const payer = __store.owners.find((o) => o.id === i.ownerId);
  if (payer) {
    payer.lifetimeSpend += i.amount;
    i.spendCountedAt = nowManilaISO();
  }
  recordInverse('Invoice marked paid.', 'unmarkInvoicePaid', [id], 'markInvoicePaid', [id, method]);
  refresh('/billing');
  return { ok: true, invoice: { ...i } };
}

/** Undo a mark-paid: back to unpaid. Returns the updated invoice. */
async function seed_unmarkInvoicePaid(id: string): Promise<Invoice> {
  await assertBilling();
  const i = findInvoice(id);
  if (i.status !== 'paid') throw new Error('That invoice is not paid.');
  i.status = 'unpaid';
  i.paidAt = undefined;
  i.method = undefined;
  if (i.spendCountedAt) {
    const payer = __store.owners.find((o) => o.id === i.ownerId);
    if (payer) payer.lifetimeSpend = Math.max(0, payer.lifetimeSpend - i.amount);
    i.spendCountedAt = undefined;
  }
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
async function seed_closeDay(): Promise<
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
async function seed_reopenDay(): Promise<{ ok: true } | { ok: false; error: string }> {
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
async function seed_addVisitNote(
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
async function seed_updateVisitNote(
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
async function seed_deleteVisitNote(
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

let medicalSeq = 0;

const MEDICAL_LABEL: Record<MedicalRecordKind, string> = {
  vaccination: 'vaccination',
  labResult: 'lab result',
  prescription: 'prescription',
  weightEntry: 'weight entry',
  allergyFlag: 'allergy flag',
  timelineEntry: 'timeline entry',
};

/**
 * Add a medical-record row (vaccination / lab / prescription / weight /
 * allergy flag / timeline entry). Vet/admin only
 * (patientsMedicalEdit), same gate as visit notes. Undo deletes it.
 */
async function seed_addMedicalRecord<K extends MedicalRecordKind>(
  petId: string,
  kind: K,
  input: MedicalRecordInputs[K],
): Promise<
  { ok: true; record: MedicalRecords[K] } | { ok: false; error: string }
> {
  const me = await assertPatientsMedicalEdit();
  const pet = findPetForMedical(petId);
  if (!pet) return { ok: false, error: `Unknown pet ${petId}.` };
  const dateRe = /^\d{4}-\d{2}-\d{2}$/;
  const id = `mr-${kind}-${++medicalSeq}`;
  let record: MedicalRecords[K];
  switch (kind) {
    case 'vaccination': {
      const d = input as MedicalRecordInputs['vaccination'];
      if (!d.name.trim()) return { ok: false, error: 'Enter the vaccine name.' };
      if (!dateRe.test(d.dateGiven) || !dateRe.test(d.dueDate))
        return { ok: false, error: 'Enter valid dates.' };
      if (d.dueDate < d.dateGiven)
        return { ok: false, error: 'The due date cannot be before the date given.' };
      const row = { id, name: d.name.trim(), dateGiven: d.dateGiven, dueDate: d.dueDate };
      pet.vaccinations.push(row);
      pet.vaccinations.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
      record = row as MedicalRecords[K];
      break;
    }
    case 'labResult': {
      const d = input as MedicalRecordInputs['labResult'];
      if (!d.name.trim()) return { ok: false, error: 'Enter the test name.' };
      if (!d.result.trim()) return { ok: false, error: 'Enter the result.' };
      if (!dateRe.test(d.date)) return { ok: false, error: 'Enter a valid lab date.' };
      const row = { id, name: d.name.trim(), date: d.date, result: d.result.trim(), flag: d.flag };
      pet.labResults.unshift(row);
      record = row as MedicalRecords[K];
      break;
    }
    case 'prescription': {
      const d = input as MedicalRecordInputs['prescription'];
      if (!d.medication.trim()) return { ok: false, error: 'Enter the medication.' };
      if (!d.dosage.trim()) return { ok: false, error: 'Enter the dosage.' };
      if (!d.instructions.trim()) return { ok: false, error: 'Enter the instructions.' };
      if (!dateRe.test(d.date)) return { ok: false, error: 'Enter a valid prescription date.' };
      const row = {
        id, medication: d.medication.trim(), dosage: d.dosage.trim(),
        instructions: d.instructions.trim(), date: d.date,
      };
      pet.prescriptions.unshift(row);
      record = row as MedicalRecords[K];
      break;
    }
    case 'weightEntry': {
      const d = input as MedicalRecordInputs['weightEntry'];
      if (!dateRe.test(d.date)) return { ok: false, error: 'Enter a valid weigh-in date.' };
      if (!Number.isFinite(d.kg) || d.kg < 0.01 || d.kg > 500)
        return { ok: false, error: 'Enter a weight between 0.01 and 500 kg.' };
      if (pet.weightHistory.some((w) => w.date === d.date))
        return { ok: false, error: 'A weight entry already exists for that date.' };
      const kg = Math.round(d.kg * 100) / 100;
      const row = { id, date: d.date, kg };
      const isLatest = pet.weightHistory.every((w) => w.date < d.date);
      pet.weightHistory.push(row);
      pet.weightHistory.sort((a, b) => a.date.localeCompare(b.date));
      if (isLatest) pet.weightKg = kg;
      record = row as MedicalRecords[K];
      break;
    }
    case 'allergyFlag': {
      const d = input as MedicalRecordInputs['allergyFlag'];
      if (!d.allergen.trim()) return { ok: false, error: 'Enter the allergen.' };
      if (
        pet.allergyFlags.some(
          (f) => f.allergen.toLowerCase() === d.allergen.trim().toLowerCase(),
        )
      ) {
        return { ok: false, error: `${d.allergen.trim()} is already flagged for this pet.` };
      }
      const row = {
        id, allergen: d.allergen.trim(), severity: d.severity,
        note: (d.note ?? '').trim(),
      };
      pet.allergyFlags.push(row);
      record = row as MedicalRecords[K];
      break;
    }
    case 'timelineEntry': {
      const d = input as MedicalRecordInputs['timelineEntry'];
      if (!d.title.trim()) return { ok: false, error: 'Enter the title.' };
      if (!d.detail.trim()) return { ok: false, error: 'Enter the detail.' };
      if (!dateRe.test(d.date)) return { ok: false, error: 'Enter a valid timeline date.' };
      const row = {
        id, date: d.date, title: d.title.trim(), detail: d.detail.trim(),
        role: 'vet' as const, staffName: me.name,
      };
      pet.timeline.unshift(row);
      record = row as MedicalRecords[K];
      break;
    }
  }
  recordInverse(
    `${MEDICAL_LABEL[kind]} saved.`,
    'deleteMedicalRecord',
    [petId, kind, id],
    'addMedicalRecord',
    [petId, kind, id],
  );
  refresh(`/patients/${petId}`);
  return { ok: true, record };
}

/** Delete a medical-record row — the Undo path of addMedicalRecord. */
async function seed_deleteMedicalRecord(
  petId: string,
  kind: MedicalRecordKind,
  recordId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  await assertPatientsMedicalEdit();
  const pet = findPetForMedical(petId);
  if (!pet) return { ok: false, error: `Unknown pet ${petId}.` };
  const list = {
    vaccination: pet.vaccinations,
    labResult: pet.labResults,
    prescription: pet.prescriptions,
    weightEntry: pet.weightHistory,
    allergyFlag: pet.allergyFlags,
    timelineEntry: pet.timeline,
  }[kind] as { id?: string }[];
  const i = list.findIndex((r) => r.id === recordId);
  if (i < 0) return { ok: false, error: `That ${MEDICAL_LABEL[kind]} is gone.` };
  list.splice(i, 1);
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
async function seed_createReminder(input: {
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
async function seed_sendReminder(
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
async function seed_reopenReminder(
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

/** YYYY-MM-DD plus n days (UTC math on the date string). */
function addDaysISO(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * Generate pending reminders from due dates (Slice B, backend mirror):
 * latest vaccination dose per pet+name overdue or due within 30 days,
 * plus confirmed/booked appointments starting within 7 days. Deduped
 * by dedupeKey and pet+type+dueAt against existing reminders, so
 * re-running creates nothing twice. In-app only — nothing is sent.
 */
async function seed_generateReminders(): Promise<
  | { ok: true; created: Reminder[]; createdCount: number; skippedCount: number }
  | { ok: false; error: string }
> {
  await requireCapability('reminders');
  const today = nowManilaISO().slice(0, 10);
  const vaccineHorizon = addDaysISO(today, 30);
  const apptHorizon = `${addDaysISO(today, 7)}${nowManilaISO().slice(10)}`;

  interface Candidate {
    petId: string;
    type: ReminderType;
    label: string;
    dueAt: string;
    source: string;
    dedupeKey: string;
  }
  const candidates: Candidate[] = [];

  for (const pet of __store.pets) {
    const latest = new Map<string, (typeof pet.vaccinations)[number]>();
    for (const v of pet.vaccinations) {
      const key = v.name.toLowerCase();
      const prev = latest.get(key);
      if (!prev || v.dueDate > prev.dueDate) latest.set(key, v);
    }
    for (const v of latest.values()) {
      if (v.dueDate > vaccineHorizon) continue;
      candidates.push({
        petId: pet.id,
        type: 'vaccine',
        label: `${v.name} booster due`,
        dueAt: v.dueDate,
        source: v.name,
        dedupeKey: `auto:vaccination:${v.id}`,
      });
    }
  }

  for (const a of __store.appointments) {
    if (a.status !== 'confirmed' && a.status !== 'booked') continue;
    if (a.noShowAt) continue;
    const day = a.start.slice(0, 10);
    if (a.start <= nowManilaISO() || a.start > apptHorizon) continue;
    let service;
    try {
      service = getService(a.serviceId);
    } catch {
      continue;
    }
    candidates.push({
      petId: a.petId,
      type: service.role === 'groomer' ? 'grooming' : 'checkup',
      label: `${service.name} appointment`,
      dueAt: day,
      source: `Appointment · ${day}`,
      dedupeKey: `auto:appointment:${a.id}`,
    });
  }

  const seenKeys = new Set(
    __store.reminders.map((r) => r.dedupeKey).filter(Boolean) as string[],
  );
  const seenSlots = new Set(
    __store.reminders.map((r) => `${r.petId}|${r.type}|${r.dueAt}`),
  );
  const created: Reminder[] = [];
  let skippedCount = 0;
  for (const c of candidates) {
    const slot = `${c.petId}|${c.type}|${c.dueAt}`;
    if (seenKeys.has(c.dedupeKey) || seenSlots.has(slot)) {
      skippedCount++;
      continue;
    }
    const reminder: Reminder = {
      id: `r-gen-${++reminderSeq}`,
      petId: c.petId,
      type: c.type,
      label: c.label,
      dueAt: c.dueAt,
      createdAt: nowManilaISO(),
      status: 'pending',
      source: c.source,
      dedupeKey: c.dedupeKey,
    };
    __store.reminders.push(reminder);
    created.push(reminder);
    seenKeys.add(c.dedupeKey);
    seenSlots.add(slot);
  }
  refresh('/reminders');
  return { ok: true, created, createdCount: created.length, skippedCount };
}

// ---------------------------------------------------------------- Phase K2: recurring appointments

function findRecurringRule(id: string): RecurringRule | undefined {
  return __store.recurringRules.find((x) => x.id === id);
}

/**
 * Pause a recurring rule: occurrences stop generating. The 5-second Undo
 * in the UI calls resumeRecurring.
 */
async function seed_pauseRecurring(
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
async function seed_resumeRecurring(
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

let recurringSeq = 0;

/**
 * Create a recurring rule (Slice B). Service-line rule mirrors
 * pause/resume: Staff & Groomer create grooming schedules only.
 * An identical active rule is refused as a duplicate.
 */
async function seed_createRecurring(
  input: RecurringRuleInput,
): Promise<
  { ok: true; rule: RecurringRule } | { ok: false; error: string }
> {
  await requireRecurringDecision(input.serviceId);
  const pet = getPet(input.petId);
  if (!pet) return { ok: false, error: 'Pet not found.' };
  let service;
  try {
    service = getService(input.serviceId);
  } catch {
    return { ok: false, error: `Unknown or inactive service: ${input.serviceId}.` };
  }
  if (service.active === false) {
    return { ok: false, error: `Unknown or inactive service: ${input.serviceId}.` };
  }
  const staffError = assignableStaffError(input.serviceId, input.staffId);
  if (staffError) return { ok: false, error: staffError };
  if (!Number.isInteger(input.weekday) || input.weekday < 0 || input.weekday > 6) {
    return { ok: false, error: 'Pick a weekday.' };
  }
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(input.time)) {
    return { ok: false, error: 'Enter a valid time (HH:MM).' };
  }
  if (input.frequency !== 'weekly' && input.frequency !== 'biweekly') {
    return { ok: false, error: 'Pick weekly or every 2 weeks.' };
  }
  const duplicate = __store.recurringRules.find(
    (r) =>
      r.petId === input.petId &&
      r.serviceId === input.serviceId &&
      r.staffId === input.staffId &&
      r.weekday === input.weekday &&
      r.time === input.time &&
      r.status === 'active',
  );
  if (duplicate) {
    return {
      ok: false,
      error: `An active rule already covers that slot ("${duplicate.label}").`,
    };
  }
  const rule: RecurringRule = {
    id: `rr-new-${++recurringSeq}`,
    label: input.label?.trim() || `${service.name} · ${pet.name}`,
    petId: pet.id,
    serviceId: service.id,
    staffId: input.staffId,
    weekday: input.weekday,
    time: input.time,
    frequency: input.frequency,
    status: 'active',
  };
  __store.recurringRules.push(rule);
  recordInverse(
    `${rule.label} created.`,
    'deleteRecurring',
    [rule.id],
    'createRecurring',
    [rule.id],
  );
  refresh('/appointments');
  return { ok: true, rule };
}

/** Delete a recurring rule — Undo of create / general remove. Refused
 *  while appointments reference it. */
async function seed_deleteRecurring(
  id: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const r = findRecurringRule(id);
  if (!r) return { ok: false, error: `Unknown recurring rule ${id}` };
  await requireRecurringDecision(r.serviceId);
  if (__store.appointments.some((a) => a.recurringRuleId === id)) {
    return {
      ok: false,
      error: 'Appointments already reference that rule — pause it instead of deleting.',
    };
  }
  __store.recurringRules.splice(__store.recurringRules.indexOf(r), 1);
  refresh('/appointments');
  return { ok: true };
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
let leaveSeq = 0;

/**
 * File your own leave / shift-swap request (myWork capability, all
 * roles). Member is the signed-in user; overlap with own
 * pending/approved requests is refused. Undo withdraws it.
 */
async function seed_createLeaveRequest(
  input: LeaveRequestInput,
): Promise<LeaveDecision> {
  await requireCapability('myWork');
  const me = await currentActor();
  if (input.kind !== 'leave' && input.kind !== 'shiftSwap') {
    return { ok: false, error: 'Pick leave or shift swap.' };
  }
  const dateRe = /^\d{4}-\d{2}-\d{2}$/;
  if (!dateRe.test(input.startDate) || !dateRe.test(input.endDate)) {
    return { ok: false, error: 'Enter valid dates.' };
  }
  if (input.endDate < input.startDate) {
    return { ok: false, error: 'The end date cannot be before the start date.' };
  }
  const reason = input.reason.trim();
  if (!reason) return { ok: false, error: 'Add a reason for the request.' };
  const memberId =
    me.staffId ?? (me.role === 'superAdmin' ? 'super-admin' : 'admin');
  const overlapping = __store.leaveRequests.some(
    (r) =>
      r.memberId === memberId &&
      (r.status === 'pending' || r.status === 'approved') &&
      r.startDate <= input.endDate &&
      r.endDate >= input.startDate,
  );
  if (overlapping) {
    return {
      ok: false,
      error: 'That overlaps one of your pending or approved requests.',
    };
  }
  const request: LeaveRequest = {
    id: `lr-new-${++leaveSeq}`,
    memberId,
    memberName: me.name,
    kind: input.kind,
    startDate: input.startDate,
    endDate: input.endDate,
    reason,
    status: 'pending',
  };
  __store.leaveRequests.push(request);
  const span =
    input.endDate === input.startDate
      ? input.startDate
      : `${input.startDate} to ${input.endDate}`;
  logAdminAudit(
    me.name,
    'Leave request filed',
    me.name,
    `${LEAVE_KIND_LABEL[input.kind]} · ${span} · ${reason}`,
  );
  recordInverse(
    'Leave request filed.',
    'deleteLeaveRequest',
    [request.id],
    'createLeaveRequest',
    [request.id],
  );
  refresh('/my-work');
  refresh('/admin/leave');
  return { ok: true, request };
}

/** Withdraw your own still-pending request — Undo of create. */
async function seed_deleteLeaveRequest(
  id: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireCapability('myWork');
  const me = await currentActor();
  const memberId =
    me.staffId ?? (me.role === 'superAdmin' ? 'super-admin' : 'admin');
  const i = __store.leaveRequests.findIndex((r) => r.id === id);
  if (i < 0 || __store.leaveRequests[i].memberId !== memberId) {
    return { ok: false, error: `Unknown request ${id}.` };
  }
  if (__store.leaveRequests[i].status !== 'pending') {
    return {
      ok: false,
      error: 'That request was already decided and cannot be withdrawn.',
    };
  }
  __store.leaveRequests.splice(i, 1);
  refresh('/my-work');
  refresh('/admin/leave');
  return { ok: true };
}

async function seed_decideLeaveRequest(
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
async function seed_restoreLeaveRequest(id: string): Promise<LeaveDecision> {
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
async function seed_exportClientsCsv(): Promise<CsvExport> {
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
async function seed_exportRevenueCsv(): Promise<CsvExport> {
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
async function seed_exportInventoryCsv(): Promise<CsvExport> {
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
async function seed_updateBranch(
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
async function seed_restoreWeeklyHours(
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
async function seed_adjustStock(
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
async function seed_deleteProduct(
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
async function seed_updateProduct(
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
async function seed_restoreBranch(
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
async function seed_restoreStaffClinicalRole(
  id: string,
  prevRole: StaffRole,
): Promise<void> {
  await applyStaffClinicalRole(id, prevRole);
}

/** Mark one notification unread again (role-guarded like mark read). */
async function seed_unmarkNotificationRead(id: string): Promise<ClinicNotification> {
  const me = await currentActor();
  const n = findNotification(id);
  if (!notificationVisible(me.role, n, me.staffId))
    throw new Error('That notification is not for your role.');
  n.read = false;
  refresh('/notifications');
  return n;
}

/** Mark the given notifications unread again — the Undo of
 * markAllNotificationsRead, called with the ids that were unread before
 * the mark-all (snapshotted by the caller). Returns the role's list. */
async function seed_restoreNotificationsUnread(ids: string[]): Promise<ClinicNotification[]> {
  const me = await currentActor();
  for (const id of ids) {
    const n = __store.notifications.find((x) => x.id === id);
    if (n && notificationVisible(me.role, n, me.staffId)) n.read = false;
  }
  refresh('/notifications');
  return visibleNotifications(me.role, me.staffId);
}

/**
 * Delete a staff reply (the honest reversal of sendStaffReply — a sent
 * message cannot be unsent, but its record can be removed). The thread's
 * last message falls back to the previous message; deleting a thread's
 * only message is refused (lastMessage is required by the data model).
 */
async function seed_deleteStaffReply(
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
async function seed_restoreStaffReply(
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
async function seed_unassignThread(threadId: string): Promise<void> {
  await requireCapability('inbox');
  const t = __store.threads.find((x) => x.id === threadId);
  if (!t) throw new Error(`Unknown thread ${threadId}`);
  t.assigneeId = undefined;
  refresh(`/inbox/${threadId}`);
  refresh('/inbox');
}

/** Restore a thread's assignment to a caller-snapshotted assignee (or none). */
async function seed_restoreThreadAssignment(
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
async function seed_deleteReminder(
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
async function seed_restoreReminder(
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
async function seed_removeWaitlistEntry(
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
async function seed_restoreWaitlistEntry(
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
async function seed_unnotifyWaitlist(id: string): Promise<WaitlistEntry> {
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
  deleteTriageCase,
  deleteStaffReply,
  undoRescheduleBooking,
  advanceOrder,
  deleteOrder,
  unrecordOrderPayment,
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
  deleteMedicalRecord,
  updateVisitNote,
  deleteReminder,
  restoreReminder,
  reopenReminder,
  sendReminder,
  resumeRecurring,
  pauseRecurring,
  restoreLeaveRequest,
  deleteLeaveRequest,
  deleteAppointment,
  undoNoShow,
  deleteRecurring,
  deleteThread,
  restoreBranch,
  adjustStock,
  updateProduct,
  deleteService,
  updateService,
  deleteSupplier,
  updateSupplier,
  updateClient,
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

// ------------------------------------------------- Module 7 dispatch
// Exported actions: API in production, seed bodies in tests.
export async function confirmBooking(...args: Parameters<typeof seed_confirmBooking>): ReturnType<typeof seed_confirmBooking> {
  return seedMode() ? seed_confirmBooking(...args) : (apiActions.confirmBooking as typeof seed_confirmBooking)(...args);
}
export async function declineBooking(...args: Parameters<typeof seed_declineBooking>): ReturnType<typeof seed_declineBooking> {
  return seedMode() ? seed_declineBooking(...args) : (apiActions.declineBooking as typeof seed_declineBooking)(...args);
}
export async function recordVerdict(...args: Parameters<typeof seed_recordVerdict>): ReturnType<typeof seed_recordVerdict> {
  return seedMode() ? seed_recordVerdict(...args) : (apiActions.recordVerdict as typeof seed_recordVerdict)(...args);
}
export async function sendStaffReply(...args: Parameters<typeof seed_sendStaffReply>): ReturnType<typeof seed_sendStaffReply> {
  return seedMode() ? seed_sendStaffReply(...args) : (apiActions.sendStaffReply as typeof seed_sendStaffReply)(...args);
}
export async function rescheduleBooking(...args: Parameters<typeof seed_rescheduleBooking>): ReturnType<typeof seed_rescheduleBooking> {
  return seedMode() ? seed_rescheduleBooking(...args) : (apiActions.rescheduleBooking as typeof seed_rescheduleBooking)(...args);
}
export async function undoRescheduleBooking(...args: Parameters<typeof seed_undoRescheduleBooking>): ReturnType<typeof seed_undoRescheduleBooking> {
  return seedMode() ? seed_undoRescheduleBooking(...args) : (apiActions.undoRescheduleBooking as typeof seed_undoRescheduleBooking)(...args);
}
export async function undoBookingDecision(...args: Parameters<typeof seed_undoBookingDecision>): ReturnType<typeof seed_undoBookingDecision> {
  return seedMode() ? seed_undoBookingDecision(...args) : (apiActions.undoBookingDecision as typeof seed_undoBookingDecision)(...args);
}
export async function overrideUrgency(...args: Parameters<typeof seed_overrideUrgency>): ReturnType<typeof seed_overrideUrgency> {
  return seedMode() ? seed_overrideUrgency(...args) : (apiActions.overrideUrgency as typeof seed_overrideUrgency)(...args);
}
export async function escalateTriage(...args: Parameters<typeof seed_escalateTriage>): ReturnType<typeof seed_escalateTriage> {
  return seedMode() ? seed_escalateTriage(...args) : (apiActions.escalateTriage as typeof seed_escalateTriage)(...args);
}
export async function undoTriageVerdict(...args: Parameters<typeof seed_undoTriageVerdict>): ReturnType<typeof seed_undoTriageVerdict> {
  return seedMode() ? seed_undoTriageVerdict(...args) : (apiActions.undoTriageVerdict as typeof seed_undoTriageVerdict)(...args);
}
export async function createTriageCase(...args: Parameters<typeof seed_createTriageCase>): ReturnType<typeof seed_createTriageCase> {
  return seedMode() ? seed_createTriageCase(...args) : (apiActions.createTriageCase as typeof seed_createTriageCase)(...args);
}
export async function deleteTriageCase(...args: Parameters<typeof seed_deleteTriageCase>): ReturnType<typeof seed_deleteTriageCase> {
  return seedMode() ? seed_deleteTriageCase(...args) : (apiActions.deleteTriageCase as typeof seed_deleteTriageCase)(...args);
}
export async function createOrder(...args: Parameters<typeof seed_createOrder>): ReturnType<typeof seed_createOrder> {
  return seedMode() ? seed_createOrder(...args) : (apiActions.createOrder as typeof seed_createOrder)(...args);
}
export async function recordOrderPayment(...args: Parameters<typeof seed_recordOrderPayment>): ReturnType<typeof seed_recordOrderPayment> {
  return seedMode() ? seed_recordOrderPayment(...args) : (apiActions.recordOrderPayment as typeof seed_recordOrderPayment)(...args);
}
export async function unrecordOrderPayment(...args: Parameters<typeof seed_unrecordOrderPayment>): ReturnType<typeof seed_unrecordOrderPayment> {
  return seedMode() ? seed_unrecordOrderPayment(...args) : (apiActions.unrecordOrderPayment as typeof seed_unrecordOrderPayment)(...args);
}
export async function deleteOrder(...args: Parameters<typeof seed_deleteOrder>): ReturnType<typeof seed_deleteOrder> {
  return seedMode() ? seed_deleteOrder(...args) : (apiActions.deleteOrder as typeof seed_deleteOrder)(...args);
}
export async function advanceOrder(...args: Parameters<typeof seed_advanceOrder>): ReturnType<typeof seed_advanceOrder> {
  return seedMode() ? seed_advanceOrder(...args) : (apiActions.advanceOrder as typeof seed_advanceOrder)(...args);
}
export async function stepBackOrder(...args: Parameters<typeof seed_stepBackOrder>): ReturnType<typeof seed_stepBackOrder> {
  return seedMode() ? seed_stepBackOrder(...args) : (apiActions.stepBackOrder as typeof seed_stepBackOrder)(...args);
}
export async function verifyPickupCode(...args: Parameters<typeof seed_verifyPickupCode>): ReturnType<typeof seed_verifyPickupCode> {
  return seedMode() ? seed_verifyPickupCode(...args) : (apiActions.verifyPickupCode as typeof seed_verifyPickupCode)(...args);
}
export async function undoPickupOrder(...args: Parameters<typeof seed_undoPickupOrder>): ReturnType<typeof seed_undoPickupOrder> {
  return seedMode() ? seed_undoPickupOrder(...args) : (apiActions.undoPickupOrder as typeof seed_undoPickupOrder)(...args);
}
export async function cancelOrder(...args: Parameters<typeof seed_cancelOrder>): ReturnType<typeof seed_cancelOrder> {
  return seedMode() ? seed_cancelOrder(...args) : (apiActions.cancelOrder as typeof seed_cancelOrder)(...args);
}
export async function undoCancelOrder(...args: Parameters<typeof seed_undoCancelOrder>): ReturnType<typeof seed_undoCancelOrder> {
  return seedMode() ? seed_undoCancelOrder(...args) : (apiActions.undoCancelOrder as typeof seed_undoCancelOrder)(...args);
}
export async function assignThread(...args: Parameters<typeof seed_assignThread>): ReturnType<typeof seed_assignThread> {
  return seedMode() ? seed_assignThread(...args) : (apiActions.assignThread as typeof seed_assignThread)(...args);
}
export async function updateWeeklyHours(...args: Parameters<typeof seed_updateWeeklyHours>): ReturnType<typeof seed_updateWeeklyHours> {
  return seedMode() ? seed_updateWeeklyHours(...args) : (apiActions.updateWeeklyHours as typeof seed_updateWeeklyHours)(...args);
}
export async function signOffProduct(...args: Parameters<typeof seed_signOffProduct>): ReturnType<typeof seed_signOffProduct> {
  return seedMode() ? seed_signOffProduct(...args) : (apiActions.signOffProduct as typeof seed_signOffProduct)(...args);
}
export async function undoSignOffProduct(...args: Parameters<typeof seed_undoSignOffProduct>): ReturnType<typeof seed_undoSignOffProduct> {
  return seedMode() ? seed_undoSignOffProduct(...args) : (apiActions.undoSignOffProduct as typeof seed_undoSignOffProduct)(...args);
}
export async function addProduct(...args: Parameters<typeof seed_addProduct>): ReturnType<typeof seed_addProduct> {
  return seedMode() ? seed_addProduct(...args) : (apiActions.addProduct as typeof seed_addProduct)(...args);
}
export async function createPurchaseOrder(...args: Parameters<typeof seed_createPurchaseOrder>): ReturnType<typeof seed_createPurchaseOrder> {
  return seedMode() ? seed_createPurchaseOrder(...args) : (apiActions.createPurchaseOrder as typeof seed_createPurchaseOrder)(...args);
}
export async function sendPurchaseOrder(...args: Parameters<typeof seed_sendPurchaseOrder>): ReturnType<typeof seed_sendPurchaseOrder> {
  return seedMode() ? seed_sendPurchaseOrder(...args) : (apiActions.sendPurchaseOrder as typeof seed_sendPurchaseOrder)(...args);
}
export async function unsendPurchaseOrder(...args: Parameters<typeof seed_unsendPurchaseOrder>): ReturnType<typeof seed_unsendPurchaseOrder> {
  return seedMode() ? seed_unsendPurchaseOrder(...args) : (apiActions.unsendPurchaseOrder as typeof seed_unsendPurchaseOrder)(...args);
}
export async function markPurchaseOrderReceived(...args: Parameters<typeof seed_markPurchaseOrderReceived>): ReturnType<typeof seed_markPurchaseOrderReceived> {
  return seedMode() ? seed_markPurchaseOrderReceived(...args) : (apiActions.markPurchaseOrderReceived as typeof seed_markPurchaseOrderReceived)(...args);
}
export async function unmarkPurchaseOrderReceived(...args: Parameters<typeof seed_unmarkPurchaseOrderReceived>): ReturnType<typeof seed_unmarkPurchaseOrderReceived> {
  return seedMode() ? seed_unmarkPurchaseOrderReceived(...args) : (apiActions.unmarkPurchaseOrderReceived as typeof seed_unmarkPurchaseOrderReceived)(...args);
}
export async function deletePurchaseOrder(...args: Parameters<typeof seed_deletePurchaseOrder>): ReturnType<typeof seed_deletePurchaseOrder> {
  return seedMode() ? seed_deletePurchaseOrder(...args) : (apiActions.deletePurchaseOrder as typeof seed_deletePurchaseOrder)(...args);
}
export async function restorePurchaseOrder(...args: Parameters<typeof seed_restorePurchaseOrder>): ReturnType<typeof seed_restorePurchaseOrder> {
  return seedMode() ? seed_restorePurchaseOrder(...args) : (apiActions.restorePurchaseOrder as typeof seed_restorePurchaseOrder)(...args);
}
export async function createTemplate(...args: Parameters<typeof seed_createTemplate>): ReturnType<typeof seed_createTemplate> {
  return seedMode() ? seed_createTemplate(...args) : (apiActions.createTemplate as typeof seed_createTemplate)(...args);
}
export async function updateTemplate(...args: Parameters<typeof seed_updateTemplate>): ReturnType<typeof seed_updateTemplate> {
  return seedMode() ? seed_updateTemplate(...args) : (apiActions.updateTemplate as typeof seed_updateTemplate)(...args);
}
export async function deleteTemplate(...args: Parameters<typeof seed_deleteTemplate>): ReturnType<typeof seed_deleteTemplate> {
  return seedMode() ? seed_deleteTemplate(...args) : (apiActions.deleteTemplate as typeof seed_deleteTemplate)(...args);
}
export async function restoreTemplate(...args: Parameters<typeof seed_restoreTemplate>): ReturnType<typeof seed_restoreTemplate> {
  return seedMode() ? seed_restoreTemplate(...args) : (apiActions.restoreTemplate as typeof seed_restoreTemplate)(...args);
}
export async function updateNotification(...args: Parameters<typeof seed_updateNotification>): ReturnType<typeof seed_updateNotification> {
  return seedMode() ? seed_updateNotification(...args) : (apiActions.updateNotification as typeof seed_updateNotification)(...args);
}
export async function updateClinicProfile(...args: Parameters<typeof seed_updateClinicProfile>): ReturnType<typeof seed_updateClinicProfile> {
  return seedMode() ? seed_updateClinicProfile(...args) : (apiActions.updateClinicProfile as typeof seed_updateClinicProfile)(...args);
}
export async function updateBookingPrefs(...args: Parameters<typeof seed_updateBookingPrefs>): ReturnType<typeof seed_updateBookingPrefs> {
  return seedMode() ? seed_updateBookingPrefs(...args) : (apiActions.updateBookingPrefs as typeof seed_updateBookingPrefs)(...args);
}
export async function updateNotificationPref(...args: Parameters<typeof seed_updateNotificationPref>): ReturnType<typeof seed_updateNotificationPref> {
  return seedMode() ? seed_updateNotificationPref(...args) : (apiActions.updateNotificationPref as typeof seed_updateNotificationPref)(...args);
}
export async function resetNotificationPrefs(...args: Parameters<typeof seed_resetNotificationPrefs>): ReturnType<typeof seed_resetNotificationPrefs> {
  return seedMode() ? seed_resetNotificationPrefs(...args) : (apiActions.resetNotificationPrefs as typeof seed_resetNotificationPrefs)(...args);
}
export async function restoreNotificationPrefs(...args: Parameters<typeof seed_restoreNotificationPrefs>): ReturnType<typeof seed_restoreNotificationPrefs> {
  return seedMode() ? seed_restoreNotificationPrefs(...args) : (apiActions.restoreNotificationPrefs as typeof seed_restoreNotificationPrefs)(...args);
}
export async function updateOwnProfile(...args: Parameters<typeof seed_updateOwnProfile>): ReturnType<typeof seed_updateOwnProfile> {
  return seedMode() ? seed_updateOwnProfile(...args) : (apiActions.updateOwnProfile as typeof seed_updateOwnProfile)(...args);
}
export async function inviteStaffMember(...args: Parameters<typeof seed_inviteStaffMember>): ReturnType<typeof seed_inviteStaffMember> {
  return seedMode() ? seed_inviteStaffMember(...args) : (apiActions.inviteStaffMember as typeof seed_inviteStaffMember)(...args);
}
export async function resendInvite(...args: Parameters<typeof seed_resendInvite>): ReturnType<typeof seed_resendInvite> {
  return seedMode() ? seed_resendInvite(...args) : (apiActions.resendInvite as typeof seed_resendInvite)(...args);
}
export async function revokeInvite(...args: Parameters<typeof seed_revokeInvite>): ReturnType<typeof seed_revokeInvite> {
  return seedMode() ? seed_revokeInvite(...args) : (apiActions.revokeInvite as typeof seed_revokeInvite)(...args);
}
export async function deactivateStaffMember(...args: Parameters<typeof seed_deactivateStaffMember>): ReturnType<typeof seed_deactivateStaffMember> {
  return seedMode() ? seed_deactivateStaffMember(...args) : (apiActions.deactivateStaffMember as typeof seed_deactivateStaffMember)(...args);
}
export async function reactivateStaffMember(...args: Parameters<typeof seed_reactivateStaffMember>): ReturnType<typeof seed_reactivateStaffMember> {
  return seedMode() ? seed_reactivateStaffMember(...args) : (apiActions.reactivateStaffMember as typeof seed_reactivateStaffMember)(...args);
}
export async function updateStaffClinicalRole(...args: Parameters<typeof seed_updateStaffClinicalRole>): ReturnType<typeof seed_updateStaffClinicalRole> {
  return seedMode() ? seed_updateStaffClinicalRole(...args) : (apiActions.updateStaffClinicalRole as typeof seed_updateStaffClinicalRole)(...args);
}
export async function getAssignedThreads(...args: Parameters<typeof seed_getAssignedThreads>): ReturnType<typeof seed_getAssignedThreads> {
  return seedMode() ? seed_getAssignedThreads(...args) : (apiActions.getAssignedThreads as typeof seed_getAssignedThreads)(...args);
}
export async function savePermissions(...args: Parameters<typeof seed_savePermissions>): ReturnType<typeof seed_savePermissions> {
  return seedMode() ? seed_savePermissions(...args) : (apiActions.savePermissions as typeof seed_savePermissions)(...args);
}
export async function saveAnnouncementDraft(...args: Parameters<typeof seed_saveAnnouncementDraft>): ReturnType<typeof seed_saveAnnouncementDraft> {
  return seedMode() ? seed_saveAnnouncementDraft(...args) : (apiActions.saveAnnouncementDraft as typeof seed_saveAnnouncementDraft)(...args);
}
export async function scheduleAnnouncement(...args: Parameters<typeof seed_scheduleAnnouncement>): ReturnType<typeof seed_scheduleAnnouncement> {
  return seedMode() ? seed_scheduleAnnouncement(...args) : (apiActions.scheduleAnnouncement as typeof seed_scheduleAnnouncement)(...args);
}
export async function unscheduleAnnouncement(...args: Parameters<typeof seed_unscheduleAnnouncement>): ReturnType<typeof seed_unscheduleAnnouncement> {
  return seedMode() ? seed_unscheduleAnnouncement(...args) : (apiActions.unscheduleAnnouncement as typeof seed_unscheduleAnnouncement)(...args);
}
export async function sendAnnouncement(...args: Parameters<typeof seed_sendAnnouncement>): ReturnType<typeof seed_sendAnnouncement> {
  return seedMode() ? seed_sendAnnouncement(...args) : (apiActions.sendAnnouncement as typeof seed_sendAnnouncement)(...args);
}
export async function undoSendAnnouncement(...args: Parameters<typeof seed_undoSendAnnouncement>): ReturnType<typeof seed_undoSendAnnouncement> {
  return seedMode() ? seed_undoSendAnnouncement(...args) : (apiActions.undoSendAnnouncement as typeof seed_undoSendAnnouncement)(...args);
}
export async function deleteAnnouncement(...args: Parameters<typeof seed_deleteAnnouncement>): ReturnType<typeof seed_deleteAnnouncement> {
  return seedMode() ? seed_deleteAnnouncement(...args) : (apiActions.deleteAnnouncement as typeof seed_deleteAnnouncement)(...args);
}
export async function restoreAnnouncement(...args: Parameters<typeof seed_restoreAnnouncement>): ReturnType<typeof seed_restoreAnnouncement> {
  return seedMode() ? seed_restoreAnnouncement(...args) : (apiActions.restoreAnnouncement as typeof seed_restoreAnnouncement)(...args);
}
export async function markNotificationRead(...args: Parameters<typeof seed_markNotificationRead>): ReturnType<typeof seed_markNotificationRead> {
  return seedMode() ? seed_markNotificationRead(...args) : (apiActions.markNotificationRead as typeof seed_markNotificationRead)(...args);
}
export async function markAllNotificationsRead(...args: Parameters<typeof seed_markAllNotificationsRead>): ReturnType<typeof seed_markAllNotificationsRead> {
  return seedMode() ? seed_markAllNotificationsRead(...args) : (apiActions.markAllNotificationsRead as typeof seed_markAllNotificationsRead)(...args);
}
export async function checkInAppointment(...args: Parameters<typeof seed_checkInAppointment>): ReturnType<typeof seed_checkInAppointment> {
  return seedMode() ? seed_checkInAppointment(...args) : (apiActions.checkInAppointment as typeof seed_checkInAppointment)(...args);
}
export async function undoCheckIn(...args: Parameters<typeof seed_undoCheckIn>): ReturnType<typeof seed_undoCheckIn> {
  return seedMode() ? seed_undoCheckIn(...args) : (apiActions.undoCheckIn as typeof seed_undoCheckIn)(...args);
}
export async function advanceQueue(...args: Parameters<typeof seed_advanceQueue>): ReturnType<typeof seed_advanceQueue> {
  return seedMode() ? seed_advanceQueue(...args) : (apiActions.advanceQueue as typeof seed_advanceQueue)(...args);
}
export async function undoQueueAdvance(...args: Parameters<typeof seed_undoQueueAdvance>): ReturnType<typeof seed_undoQueueAdvance> {
  return seedMode() ? seed_undoQueueAdvance(...args) : (apiActions.undoQueueAdvance as typeof seed_undoQueueAdvance)(...args);
}
export async function joinWaitlist(...args: Parameters<typeof seed_joinWaitlist>): ReturnType<typeof seed_joinWaitlist> {
  return seedMode() ? seed_joinWaitlist(...args) : (apiActions.joinWaitlist as typeof seed_joinWaitlist)(...args);
}
export async function notifyWaitlist(...args: Parameters<typeof seed_notifyWaitlist>): ReturnType<typeof seed_notifyWaitlist> {
  return seedMode() ? seed_notifyWaitlist(...args) : (apiActions.notifyWaitlist as typeof seed_notifyWaitlist)(...args);
}
export async function registerClient(...args: Parameters<typeof seed_registerClient>): ReturnType<typeof seed_registerClient> {
  return seedMode() ? seed_registerClient(...args) : (apiActions.registerClient as typeof seed_registerClient)(...args);
}
export async function undoRegisterClient(...args: Parameters<typeof seed_undoRegisterClient>): ReturnType<typeof seed_undoRegisterClient> {
  return seedMode() ? seed_undoRegisterClient(...args) : (apiActions.undoRegisterClient as typeof seed_undoRegisterClient)(...args);
}
export async function markInvoicePaid(...args: Parameters<typeof seed_markInvoicePaid>): ReturnType<typeof seed_markInvoicePaid> {
  return seedMode() ? seed_markInvoicePaid(...args) : (apiActions.markInvoicePaid as typeof seed_markInvoicePaid)(...args);
}
export async function unmarkInvoicePaid(...args: Parameters<typeof seed_unmarkInvoicePaid>): ReturnType<typeof seed_unmarkInvoicePaid> {
  return seedMode() ? seed_unmarkInvoicePaid(...args) : (apiActions.unmarkInvoicePaid as typeof seed_unmarkInvoicePaid)(...args);
}
export async function closeDay(...args: Parameters<typeof seed_closeDay>): ReturnType<typeof seed_closeDay> {
  return seedMode() ? seed_closeDay(...args) : (apiActions.closeDay as typeof seed_closeDay)(...args);
}
export async function reopenDay(...args: Parameters<typeof seed_reopenDay>): ReturnType<typeof seed_reopenDay> {
  return seedMode() ? seed_reopenDay(...args) : (apiActions.reopenDay as typeof seed_reopenDay)(...args);
}
export async function addVisitNote(...args: Parameters<typeof seed_addVisitNote>): ReturnType<typeof seed_addVisitNote> {
  return seedMode() ? seed_addVisitNote(...args) : (apiActions.addVisitNote as typeof seed_addVisitNote)(...args);
}
export async function updateVisitNote(...args: Parameters<typeof seed_updateVisitNote>): ReturnType<typeof seed_updateVisitNote> {
  return seedMode() ? seed_updateVisitNote(...args) : (apiActions.updateVisitNote as typeof seed_updateVisitNote)(...args);
}
export async function addMedicalRecord<K extends MedicalRecordKind>(
  petId: string,
  kind: K,
  input: MedicalRecordInputs[K],
): Promise<
  { ok: true; record: MedicalRecords[K] } | { ok: false; error: string }
> {
  return seedMode()
    ? seed_addMedicalRecord(petId, kind, input)
    : apiActions.addMedicalRecord(petId, kind, input);
}
export async function deleteMedicalRecord(...args: Parameters<typeof seed_deleteMedicalRecord>): ReturnType<typeof seed_deleteMedicalRecord> {
  return seedMode() ? seed_deleteMedicalRecord(...args) : (apiActions.deleteMedicalRecord as typeof seed_deleteMedicalRecord)(...args);
}
export async function deleteVisitNote(...args: Parameters<typeof seed_deleteVisitNote>): ReturnType<typeof seed_deleteVisitNote> {
  return seedMode() ? seed_deleteVisitNote(...args) : (apiActions.deleteVisitNote as typeof seed_deleteVisitNote)(...args);
}
export async function createReminder(...args: Parameters<typeof seed_createReminder>): ReturnType<typeof seed_createReminder> {
  return seedMode() ? seed_createReminder(...args) : (apiActions.createReminder as typeof seed_createReminder)(...args);
}
export async function sendReminder(...args: Parameters<typeof seed_sendReminder>): ReturnType<typeof seed_sendReminder> {
  return seedMode() ? seed_sendReminder(...args) : (apiActions.sendReminder as typeof seed_sendReminder)(...args);
}
export async function reopenReminder(...args: Parameters<typeof seed_reopenReminder>): ReturnType<typeof seed_reopenReminder> {
  return seedMode() ? seed_reopenReminder(...args) : (apiActions.reopenReminder as typeof seed_reopenReminder)(...args);
}
export async function pauseRecurring(...args: Parameters<typeof seed_pauseRecurring>): ReturnType<typeof seed_pauseRecurring> {
  return seedMode() ? seed_pauseRecurring(...args) : (apiActions.pauseRecurring as typeof seed_pauseRecurring)(...args);
}
export async function resumeRecurring(...args: Parameters<typeof seed_resumeRecurring>): ReturnType<typeof seed_resumeRecurring> {
  return seedMode() ? seed_resumeRecurring(...args) : (apiActions.resumeRecurring as typeof seed_resumeRecurring)(...args);
}
export async function createLeaveRequest(...args: Parameters<typeof seed_createLeaveRequest>): ReturnType<typeof seed_createLeaveRequest> {
  return seedMode() ? seed_createLeaveRequest(...args) : (apiActions.createLeaveRequest as typeof seed_createLeaveRequest)(...args);
}
export async function deleteLeaveRequest(...args: Parameters<typeof seed_deleteLeaveRequest>): ReturnType<typeof seed_deleteLeaveRequest> {
  return seedMode() ? seed_deleteLeaveRequest(...args) : (apiActions.deleteLeaveRequest as typeof seed_deleteLeaveRequest)(...args);
}
export async function decideLeaveRequest(...args: Parameters<typeof seed_decideLeaveRequest>): ReturnType<typeof seed_decideLeaveRequest> {
  return seedMode() ? seed_decideLeaveRequest(...args) : (apiActions.decideLeaveRequest as typeof seed_decideLeaveRequest)(...args);
}
export async function restoreLeaveRequest(...args: Parameters<typeof seed_restoreLeaveRequest>): ReturnType<typeof seed_restoreLeaveRequest> {
  return seedMode() ? seed_restoreLeaveRequest(...args) : (apiActions.restoreLeaveRequest as typeof seed_restoreLeaveRequest)(...args);
}
export async function exportClientsCsv(...args: Parameters<typeof seed_exportClientsCsv>): ReturnType<typeof seed_exportClientsCsv> {
  return seedMode() ? seed_exportClientsCsv(...args) : (apiActions.exportClientsCsv as typeof seed_exportClientsCsv)(...args);
}
export async function exportRevenueCsv(...args: Parameters<typeof seed_exportRevenueCsv>): ReturnType<typeof seed_exportRevenueCsv> {
  return seedMode() ? seed_exportRevenueCsv(...args) : (apiActions.exportRevenueCsv as typeof seed_exportRevenueCsv)(...args);
}
export async function exportInventoryCsv(...args: Parameters<typeof seed_exportInventoryCsv>): ReturnType<typeof seed_exportInventoryCsv> {
  return seedMode() ? seed_exportInventoryCsv(...args) : (apiActions.exportInventoryCsv as typeof seed_exportInventoryCsv)(...args);
}
export async function updateBranch(...args: Parameters<typeof seed_updateBranch>): ReturnType<typeof seed_updateBranch> {
  return seedMode() ? seed_updateBranch(...args) : (apiActions.updateBranch as typeof seed_updateBranch)(...args);
}
export async function restoreWeeklyHours(...args: Parameters<typeof seed_restoreWeeklyHours>): ReturnType<typeof seed_restoreWeeklyHours> {
  return seedMode() ? seed_restoreWeeklyHours(...args) : (apiActions.restoreWeeklyHours as typeof seed_restoreWeeklyHours)(...args);
}
export async function adjustStock(...args: Parameters<typeof seed_adjustStock>): ReturnType<typeof seed_adjustStock> {
  return seedMode() ? seed_adjustStock(...args) : (apiActions.adjustStock as typeof seed_adjustStock)(...args);
}
export async function deleteProduct(...args: Parameters<typeof seed_deleteProduct>): ReturnType<typeof seed_deleteProduct> {
  return seedMode() ? seed_deleteProduct(...args) : (apiActions.deleteProduct as typeof seed_deleteProduct)(...args);
}
export async function updateProduct(...args: Parameters<typeof seed_updateProduct>): ReturnType<typeof seed_updateProduct> {
  return seedMode() ? seed_updateProduct(...args) : (apiActions.updateProduct as typeof seed_updateProduct)(...args);
}
export async function restoreBranch(...args: Parameters<typeof seed_restoreBranch>): ReturnType<typeof seed_restoreBranch> {
  return seedMode() ? seed_restoreBranch(...args) : (apiActions.restoreBranch as typeof seed_restoreBranch)(...args);
}
export async function restoreStaffClinicalRole(...args: Parameters<typeof seed_restoreStaffClinicalRole>): ReturnType<typeof seed_restoreStaffClinicalRole> {
  return seedMode() ? seed_restoreStaffClinicalRole(...args) : (apiActions.restoreStaffClinicalRole as typeof seed_restoreStaffClinicalRole)(...args);
}
export async function unmarkNotificationRead(...args: Parameters<typeof seed_unmarkNotificationRead>): ReturnType<typeof seed_unmarkNotificationRead> {
  return seedMode() ? seed_unmarkNotificationRead(...args) : (apiActions.unmarkNotificationRead as typeof seed_unmarkNotificationRead)(...args);
}
export async function restoreNotificationsUnread(...args: Parameters<typeof seed_restoreNotificationsUnread>): ReturnType<typeof seed_restoreNotificationsUnread> {
  return seedMode() ? seed_restoreNotificationsUnread(...args) : (apiActions.restoreNotificationsUnread as typeof seed_restoreNotificationsUnread)(...args);
}
export async function deleteStaffReply(...args: Parameters<typeof seed_deleteStaffReply>): ReturnType<typeof seed_deleteStaffReply> {
  return seedMode() ? seed_deleteStaffReply(...args) : (apiActions.deleteStaffReply as typeof seed_deleteStaffReply)(...args);
}
export async function restoreStaffReply(...args: Parameters<typeof seed_restoreStaffReply>): ReturnType<typeof seed_restoreStaffReply> {
  return seedMode() ? seed_restoreStaffReply(...args) : (apiActions.restoreStaffReply as typeof seed_restoreStaffReply)(...args);
}
export async function unassignThread(...args: Parameters<typeof seed_unassignThread>): ReturnType<typeof seed_unassignThread> {
  return seedMode() ? seed_unassignThread(...args) : (apiActions.unassignThread as typeof seed_unassignThread)(...args);
}
export async function restoreThreadAssignment(...args: Parameters<typeof seed_restoreThreadAssignment>): ReturnType<typeof seed_restoreThreadAssignment> {
  return seedMode() ? seed_restoreThreadAssignment(...args) : (apiActions.restoreThreadAssignment as typeof seed_restoreThreadAssignment)(...args);
}
export async function deleteReminder(...args: Parameters<typeof seed_deleteReminder>): ReturnType<typeof seed_deleteReminder> {
  return seedMode() ? seed_deleteReminder(...args) : (apiActions.deleteReminder as typeof seed_deleteReminder)(...args);
}
export async function restoreReminder(...args: Parameters<typeof seed_restoreReminder>): ReturnType<typeof seed_restoreReminder> {
  return seedMode() ? seed_restoreReminder(...args) : (apiActions.restoreReminder as typeof seed_restoreReminder)(...args);
}
export async function removeWaitlistEntry(...args: Parameters<typeof seed_removeWaitlistEntry>): ReturnType<typeof seed_removeWaitlistEntry> {
  return seedMode() ? seed_removeWaitlistEntry(...args) : (apiActions.removeWaitlistEntry as typeof seed_removeWaitlistEntry)(...args);
}
export async function restoreWaitlistEntry(...args: Parameters<typeof seed_restoreWaitlistEntry>): ReturnType<typeof seed_restoreWaitlistEntry> {
  return seedMode() ? seed_restoreWaitlistEntry(...args) : (apiActions.restoreWaitlistEntry as typeof seed_restoreWaitlistEntry)(...args);
}
export async function unnotifyWaitlist(...args: Parameters<typeof seed_unnotifyWaitlist>): ReturnType<typeof seed_unnotifyWaitlist> {
  return seedMode() ? seed_unnotifyWaitlist(...args) : (apiActions.unnotifyWaitlist as typeof seed_unnotifyWaitlist)(...args);
}
export async function createAppointment(...args: Parameters<typeof seed_createAppointment>): ReturnType<typeof seed_createAppointment> {
  return seedMode() ? seed_createAppointment(...args) : (apiActions.createAppointment as typeof seed_createAppointment)(...args);
}
export async function deleteAppointment(...args: Parameters<typeof seed_deleteAppointment>): ReturnType<typeof seed_deleteAppointment> {
  return seedMode() ? seed_deleteAppointment(...args) : (apiActions.deleteAppointment as typeof seed_deleteAppointment)(...args);
}
export async function markNoShow(...args: Parameters<typeof seed_markNoShow>): ReturnType<typeof seed_markNoShow> {
  return seedMode() ? seed_markNoShow(...args) : (apiActions.markNoShow as typeof seed_markNoShow)(...args);
}
export async function undoNoShow(...args: Parameters<typeof seed_undoNoShow>): ReturnType<typeof seed_undoNoShow> {
  return seedMode() ? seed_undoNoShow(...args) : (apiActions.undoNoShow as typeof seed_undoNoShow)(...args);
}
export async function createRecurring(...args: Parameters<typeof seed_createRecurring>): ReturnType<typeof seed_createRecurring> {
  return seedMode() ? seed_createRecurring(...args) : (apiActions.createRecurring as typeof seed_createRecurring)(...args);
}
export async function deleteRecurring(...args: Parameters<typeof seed_deleteRecurring>): ReturnType<typeof seed_deleteRecurring> {
  return seedMode() ? seed_deleteRecurring(...args) : (apiActions.deleteRecurring as typeof seed_deleteRecurring)(...args);
}
export async function createThread(...args: Parameters<typeof seed_createThread>): ReturnType<typeof seed_createThread> {
  return seedMode() ? seed_createThread(...args) : (apiActions.createThread as typeof seed_createThread)(...args);
}
export async function deleteThread(...args: Parameters<typeof seed_deleteThread>): ReturnType<typeof seed_deleteThread> {
  return seedMode() ? seed_deleteThread(...args) : (apiActions.deleteThread as typeof seed_deleteThread)(...args);
}
export async function generateReminders(...args: Parameters<typeof seed_generateReminders>): ReturnType<typeof seed_generateReminders> {
  return seedMode() ? seed_generateReminders(...args) : (apiActions.generateReminders as typeof seed_generateReminders)(...args);
}
export async function createService(...args: Parameters<typeof seed_createService>): ReturnType<typeof seed_createService> {
  return seedMode() ? seed_createService(...args) : (apiActions.createService as typeof seed_createService)(...args);
}
export async function updateService(...args: Parameters<typeof seed_updateService>): ReturnType<typeof seed_updateService> {
  return seedMode() ? seed_updateService(...args) : (apiActions.updateService as typeof seed_updateService)(...args);
}
export async function deleteService(...args: Parameters<typeof seed_deleteService>): ReturnType<typeof seed_deleteService> {
  return seedMode() ? seed_deleteService(...args) : (apiActions.deleteService as typeof seed_deleteService)(...args);
}
export async function createSupplier(...args: Parameters<typeof seed_createSupplier>): ReturnType<typeof seed_createSupplier> {
  return seedMode() ? seed_createSupplier(...args) : (apiActions.createSupplier as typeof seed_createSupplier)(...args);
}
export async function updateSupplier(...args: Parameters<typeof seed_updateSupplier>): ReturnType<typeof seed_updateSupplier> {
  return seedMode() ? seed_updateSupplier(...args) : (apiActions.updateSupplier as typeof seed_updateSupplier)(...args);
}
export async function deleteSupplier(...args: Parameters<typeof seed_deleteSupplier>): ReturnType<typeof seed_deleteSupplier> {
  return seedMode() ? seed_deleteSupplier(...args) : (apiActions.deleteSupplier as typeof seed_deleteSupplier)(...args);
}
export async function updateClient(...args: Parameters<typeof seed_updateClient>): ReturnType<typeof seed_updateClient> {
  return seedMode() ? seed_updateClient(...args) : (apiActions.updateClient as typeof seed_updateClient)(...args);
}
export async function updateAppearance(...args: Parameters<typeof seed_updateAppearance>): ReturnType<typeof seed_updateAppearance> {
  return seedMode() ? seed_updateAppearance(...args) : (apiActions.updateAppearance as typeof seed_updateAppearance)(...args);
}

export async function staffHeartbeat(): Promise<void> {
  if (seedMode()) return;
  return apiActions.staffHeartbeat();
}
