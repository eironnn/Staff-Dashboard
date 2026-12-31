// Pure-Supabase write path (Phase 4 Slice A: appointments; Slice B:
// clinical/comms — triage, inbox, clients, pets/medical, reminders,
// templates, announcements, notification read-state; Slice C:
// commerce/admin — orders, inventory, purchase orders, suppliers,
// services, billing, prefs, settings, team/invite, permissions,
// leave, branches, CSV gate). Phase 4 complete: every
// lib/api-actions.ts mutation is mapped below.
// Behind CAREPAWS_BACKEND=supabase; unset/anything else = NestJS
// (production default, zero behavior change).
//
// Same transport as lib/supabase-read.ts: one server-side fetch to the
// PostgREST RPC endpoint, anon key + the caller's Supabase Auth access
// token (httpOnly cookie, set by the Phase 5 login; refreshed here
// when expired). The RPCs are SECURITY DEFINER with can() guards —
// RLS + capability checks decide.
// service_role NEVER here.
//
// SERVER-ONLY.

import {
  backendFlag,
  supabaseReadConfig,
  type BackendFlag,
  type SupabaseReadConfig,
} from './supabase-read';
import { ensureSupabaseAccessToken } from './supabase-auth';

export class SupabaseWriteError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = 'SupabaseWriteError';
  }
}

type FetchLike = (
  input: string,
  init: { method: string; headers: Record<string, string>; body: string },
) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

export interface SupabaseWriteDeps {
  config?: SupabaseReadConfig | null;
  accessToken?: string | null;
  fetchImpl?: FetchLike;
  /** Test seam; production reads CAREPAWS_BACKEND. */
  flag?: BackendFlag;
}

/**
 * Call a public.* RPC over PostgREST. PostgREST error bodies carry the
 * Postgres exception message ({ message }) — surfaced verbatim so the
 * { ok: false, error } action contract shows the same text NestJS
 * would have returned.
 */
export async function callSupabaseRpc<T>(
  name: string,
  args: Record<string, unknown>,
  deps?: SupabaseWriteDeps,
): Promise<T> {
  const config = deps?.config ?? supabaseReadConfig();
  if (!config) {
    throw new SupabaseWriteError(
      0,
      'Supabase write path not configured (NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY).',
    );
  }
  let accessToken = deps?.accessToken;
  if (accessToken === undefined) {
    // Phase 5: refresh rotation when the access cookie is expired, so
    // a write never fails just because the 1h JWT lapsed mid-session.
    accessToken = await ensureSupabaseAccessToken({ config });
  }
  if (!accessToken) {
    throw new SupabaseWriteError(401, 'No Supabase session token.');
  }
  const doFetch = deps?.fetchImpl ?? (fetch as unknown as FetchLike);
  const res = await doFetch(`${config.url}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: {
      apikey: config.anonKey,
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args),
  });
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const message =
      body && typeof body === 'object' && 'message' in body
        ? String((body as { message: unknown }).message)
        : `Supabase RPC ${name} failed (${res.status}).`;
    throw new SupabaseWriteError(res.status, message);
  }
  return body as T;
}

/**
 * Call a Supabase Edge Function with the caller's session token.
 * Used for team invite lifecycle (invite-staff): Auth admin actions
 * (generateLink/ban/delete) need service_role, which lives only in
 * the function's secrets — never here. The function re-checks the
 * caller JWT + can('teamManage') server-side.
 */
export async function callSupabaseFunction<T>(
  name: string,
  body: Record<string, unknown>,
  deps?: SupabaseWriteDeps,
): Promise<T> {
  const config = deps?.config ?? supabaseReadConfig();
  if (!config) {
    throw new SupabaseWriteError(
      0,
      'Supabase write path not configured (NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY).',
    );
  }
  let accessToken = deps?.accessToken;
  if (accessToken === undefined) {
    accessToken = await ensureSupabaseAccessToken({ config });
  }
  if (!accessToken) {
    throw new SupabaseWriteError(401, 'No Supabase session token.');
  }
  const doFetch = deps?.fetchImpl ?? (fetch as unknown as FetchLike);
  const res = await doFetch(`${config.url}/functions/v1/${name}`, {
    method: 'POST',
    headers: {
      apikey: config.anonKey,
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  const parsed: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const message =
      parsed && typeof parsed === 'object' && 'error' in parsed
        ? String((parsed as { error: unknown }).error)
        : `Supabase function ${name} failed (${res.status}).`;
    throw new SupabaseWriteError(res.status, message);
  }
  return parsed as T;
}

export interface RpcDescriptor {
  name: string;
  args: Record<string, unknown>;
}

/**
 * Appointment action -> Phase 4a RPC mapping. Payloads are the exact
 * DTO bodies lib/api-actions.ts already builds for NestJS; the RPCs
 * whitelist them server-side (client price/name/kind never accepted).
 */
export const appointmentRpc = {
  confirmBooking: (id: string): RpcDescriptor => ({
    name: 'confirm_appointment',
    args: { p_id: id },
  }),
  declineBooking: (id: string, reason?: string): RpcDescriptor => ({
    name: 'decline_appointment',
    args: { p_id: id, p_reason: reason ?? null },
  }),
  undoBookingDecision: (id: string): RpcDescriptor => ({
    name: 'undo_appointment_decision',
    args: { p_id: id },
  }),
  createAppointment: (body: Record<string, unknown>): RpcDescriptor => ({
    name: 'create_appointment',
    args: { payload: body },
  }),
  deleteAppointment: (id: string): RpcDescriptor => ({
    name: 'delete_appointment',
    args: { p_id: id },
  }),
  markNoShow: (id: string): RpcDescriptor => ({
    name: 'mark_no_show',
    args: { p_id: id },
  }),
  undoNoShow: (id: string): RpcDescriptor => ({
    name: 'undo_no_show',
    args: { p_id: id },
  }),
  rescheduleBooking: (id: string, newStartIso: string): RpcDescriptor => ({
    name: 'reschedule_appointment',
    args: { p_id: id, p_new_start: newStartIso },
  }),
  undoRescheduleBooking: (
    id: string,
    originalStartIso: string,
  ): RpcDescriptor => ({
    name: 'undo_reschedule_appointment',
    args: { p_id: id, p_original_start: originalStartIso },
  }),
  checkInAppointment: (id: string): RpcDescriptor => ({
    name: 'check_in_appointment',
    args: { p_id: id },
  }),
  undoCheckIn: (id: string): RpcDescriptor => ({
    name: 'undo_check_in',
    args: { p_id: id },
  }),
  advanceQueue: (entryId: string, stage: string): RpcDescriptor => ({
    name: 'advance_queue',
    args: { p_entry_id: entryId, p_stage: stage },
  }),
  undoQueueAdvance: (entryId: string): RpcDescriptor => ({
    name: 'undo_queue_advance',
    args: { p_entry_id: entryId },
  }),
  joinWaitlist: (input: Record<string, unknown>): RpcDescriptor => ({
    name: 'join_waitlist',
    args: { payload: input },
  }),
  notifyWaitlist: (id: string): RpcDescriptor => ({
    name: 'notify_waitlist',
    args: { p_id: id },
  }),
  unnotifyWaitlist: (id: string): RpcDescriptor => ({
    name: 'unnotify_waitlist',
    args: { p_id: id },
  }),
  removeWaitlistEntry: (id: string): RpcDescriptor => ({
    name: 'remove_waitlist_entry',
    args: { p_id: id },
  }),
  restoreWaitlistEntry: (body: Record<string, unknown>): RpcDescriptor => ({
    name: 'restore_waitlist_entry',
    args: { payload: body },
  }),
  pauseRecurring: (id: string): RpcDescriptor => ({
    name: 'pause_recurring_rule',
    args: { p_id: id },
  }),
  resumeRecurring: (id: string): RpcDescriptor => ({
    name: 'resume_recurring_rule',
    args: { p_id: id },
  }),
  createRecurring: (body: Record<string, unknown>): RpcDescriptor => ({
    name: 'create_recurring_rule',
    args: { payload: body },
  }),
  deleteRecurring: (id: string): RpcDescriptor => ({
    name: 'delete_recurring_rule',
    args: { p_id: id },
  }),
  updateWeeklyHours: (staffId: string, days: unknown): RpcDescriptor => ({
    name: 'update_staff_availability',
    args: { p_staff_id: staffId, p_days: days },
  }),
  // Restore is the same write with a caller snapshot (Nest parity).
  restoreWeeklyHours: (staffId: string, days: unknown): RpcDescriptor => ({
    name: 'update_staff_availability',
    args: { p_staff_id: staffId, p_days: days },
  }),
} as const;

/**
 * Seam used by lib/api-actions.ts actions: supabase flag routes to the
 * RPC, anything else runs the existing NestJS call untouched. Undo
 * descriptors/refresh stay in the action either way. RPC errors
 * propagate — no silent NestJS fallback on writes.
 */
export async function runSupabaseRpc<T>(
  descriptor: RpcDescriptor,
  nestCall: () => Promise<T>,
  deps?: SupabaseWriteDeps,
): Promise<T> {
  if ((deps?.flag ?? backendFlag()) !== 'supabase') {
    return nestCall();
  }
  return callSupabaseRpc<T>(descriptor.name, descriptor.args, deps);
}

/** Slice A name, kept for the appointment actions/tests. */
export const runAppointmentRpc = runSupabaseRpc;

/**
 * Clinical/comms action -> Phase 4b RPC mapping. Payloads are the exact
 * DTO bodies lib/api-actions.ts already builds for NestJS; the RPCs
 * whitelist them server-side (verdict/author/role/price never accepted
 * from the client).
 */
export const clinicalRpc = {
  // triage
  recordVerdict: (id: string, body: Record<string, unknown>): RpcDescriptor => ({
    name: 'record_triage_verdict',
    args: { p_id: id, payload: body },
  }),
  overrideUrgency: (id: string, body: Record<string, unknown>): RpcDescriptor => ({
    name: 'override_triage_urgency',
    args: { p_id: id, payload: body },
  }),
  escalateTriage: (id: string, body: Record<string, unknown>): RpcDescriptor => ({
    name: 'escalate_triage',
    args: { p_id: id, payload: body },
  }),
  createTriageCase: (body: Record<string, unknown>): RpcDescriptor => ({
    name: 'create_triage_case',
    args: { payload: body },
  }),
  deleteTriageCase: (id: string): RpcDescriptor => ({
    name: 'delete_triage_case',
    args: { p_id: id },
  }),
  undoTriageVerdict: (id: string): RpcDescriptor => ({
    name: 'undo_triage_verdict',
    args: { p_id: id },
  }),
  // inbox
  createThread: (body: Record<string, unknown>): RpcDescriptor => ({
    name: 'create_thread',
    args: { payload: body },
  }),
  deleteThread: (id: string): RpcDescriptor => ({
    name: 'delete_thread',
    args: { p_id: id },
  }),
  sendStaffReply: (threadId: string, body: Record<string, unknown>): RpcDescriptor => ({
    name: 'send_thread_reply',
    args: { p_thread_id: threadId, payload: body },
  }),
  deleteStaffReply: (threadId: string, messageId: string): RpcDescriptor => ({
    name: 'delete_thread_reply',
    args: { p_thread_id: threadId, p_message_id: messageId },
  }),
  restoreStaffReply: (threadId: string, body: Record<string, unknown>): RpcDescriptor => ({
    name: 'restore_thread_reply',
    args: { p_thread_id: threadId, payload: body },
  }),
  assignThread: (threadId: string, body: Record<string, unknown>): RpcDescriptor => ({
    name: 'assign_thread',
    args: { p_thread_id: threadId, payload: body },
  }),
  unassignThread: (threadId: string): RpcDescriptor => ({
    name: 'unassign_thread',
    args: { p_thread_id: threadId },
  }),
  restoreThreadAssignment: (
    threadId: string,
    body: Record<string, unknown>,
  ): RpcDescriptor => ({
    name: 'restore_thread_assignment',
    args: { p_thread_id: threadId, payload: body },
  }),
  getAssignedThreads: (staffId: string): RpcDescriptor => ({
    name: 'assigned_threads',
    args: { p_staff_id: staffId },
  }),
  // clients
  registerClient: (body: Record<string, unknown>): RpcDescriptor => ({
    name: 'register_client',
    args: { payload: body },
  }),
  undoRegisterClient: (id: string): RpcDescriptor => ({
    name: 'undo_register_client',
    args: { p_id: id },
  }),
  updateClient: (id: string, body: Record<string, unknown>): RpcDescriptor => ({
    name: 'update_client',
    args: { p_id: id, payload: body },
  }),
  // pets: visit notes + medical records (kind is the NestJS path segment)
  addVisitNote: (petId: string, body: Record<string, unknown>): RpcDescriptor => ({
    name: 'add_visit_note',
    args: { p_pet_id: petId, payload: body },
  }),
  updateVisitNote: (
    petId: string,
    noteId: string,
    body: Record<string, unknown>,
  ): RpcDescriptor => ({
    name: 'update_visit_note',
    args: { p_pet_id: petId, p_note_id: noteId, payload: body },
  }),
  deleteVisitNote: (petId: string, noteId: string): RpcDescriptor => ({
    name: 'delete_visit_note',
    args: { p_pet_id: petId, p_note_id: noteId },
  }),
  addMedicalRecord: (
    petId: string,
    kind: string,
    body: Record<string, unknown>,
  ): RpcDescriptor => ({
    name: 'add_medical_record',
    args: { p_pet_id: petId, p_kind: kind, payload: body },
  }),
  deleteMedicalRecord: (
    petId: string,
    kind: string,
    recordId: string,
  ): RpcDescriptor => ({
    name: 'delete_medical_record',
    args: { p_pet_id: petId, p_kind: kind, p_record_id: recordId },
  }),
  // reminders
  generateReminders: (): RpcDescriptor => ({
    name: 'staff_generate_reminders',
    args: {},
  }),
  createReminder: (body: Record<string, unknown>): RpcDescriptor => ({
    name: 'create_reminder',
    args: { payload: body },
  }),
  sendReminder: (id: string): RpcDescriptor => ({
    name: 'send_reminder',
    args: { p_id: id },
  }),
  reopenReminder: (id: string): RpcDescriptor => ({
    name: 'reopen_reminder',
    args: { p_id: id },
  }),
  deleteReminder: (id: string): RpcDescriptor => ({
    name: 'delete_reminder',
    args: { p_id: id },
  }),
  restoreReminder: (body: Record<string, unknown>): RpcDescriptor => ({
    name: 'restore_reminder',
    args: { payload: body },
  }),
  // announcements
  saveAnnouncementDraft: (body: Record<string, unknown>): RpcDescriptor => ({
    name: 'save_announcement_draft',
    args: { payload: body },
  }),
  scheduleAnnouncement: (
    id: string,
    body: Record<string, unknown>,
  ): RpcDescriptor => ({
    name: 'schedule_announcement',
    args: { p_id: id, payload: body },
  }),
  unscheduleAnnouncement: (id: string): RpcDescriptor => ({
    name: 'unschedule_announcement',
    args: { p_id: id },
  }),
  sendAnnouncement: (id: string): RpcDescriptor => ({
    name: 'send_announcement',
    args: { p_id: id },
  }),
  undoSendAnnouncement: (id: string): RpcDescriptor => ({
    name: 'undo_send_announcement',
    args: { p_id: id },
  }),
  deleteAnnouncement: (id: string): RpcDescriptor => ({
    name: 'delete_announcement',
    args: { p_id: id },
  }),
  restoreAnnouncement: (body: Record<string, unknown>): RpcDescriptor => ({
    name: 'restore_announcement',
    args: { payload: body },
  }),
  announcementAudienceCount: (audience: string): RpcDescriptor => ({
    name: 'announcement_audience_count',
    args: { p_audience: audience },
  }),
  // notification read-state
  markNotificationRead: (id: string): RpcDescriptor => ({
    name: 'mark_notification_read',
    args: { p_id: id },
  }),
  unmarkNotificationRead: (id: string): RpcDescriptor => ({
    name: 'unmark_notification_read',
    args: { p_id: id },
  }),
  markAllNotificationsRead: (): RpcDescriptor => ({
    name: 'mark_all_notifications_read',
    args: {},
  }),
  restoreNotificationsUnread: (body: Record<string, unknown>): RpcDescriptor => ({
    name: 'restore_notifications_unread',
    args: { payload: body },
  }),
  // message templates ({ok:false,error} contract preserved by the RPCs)
  createTemplate: (body: Record<string, unknown>): RpcDescriptor => ({
    name: 'create_message_template',
    args: { payload: body },
  }),
  updateTemplate: (id: string, body: Record<string, unknown>): RpcDescriptor => ({
    name: 'update_message_template',
    args: { p_id: id, payload: body },
  }),
  deleteTemplate: (id: string): RpcDescriptor => ({
    name: 'delete_message_template',
    args: { p_id: id },
  }),
  restoreTemplate: (body: Record<string, unknown>): RpcDescriptor => ({
    name: 'restore_message_template',
    args: { payload: body },
  }),
} as const;

/**
 * Commerce action -> Phase 4c RPC mapping. Payloads are the exact DTO
 * bodies lib/api-actions.ts already builds for NestJS; the RPCs
 * whitelist them server-side (client price/total never accepted —
 * prices derive from product rows in centavos).
 */
export const commerceRpc = {
  // orders
  createOrder: (body: Record<string, unknown>): RpcDescriptor => ({
    name: 'create_order',
    args: { payload: body },
  }),
  recordOrderPayment: (id: string, method: string): RpcDescriptor => ({
    name: 'record_order_payment',
    args: { p_id: id, payload: { method } },
  }),
  unrecordOrderPayment: (id: string): RpcDescriptor => ({
    name: 'unrecord_order_payment',
    args: { p_id: id },
  }),
  deleteOrder: (id: string): RpcDescriptor => ({
    name: 'delete_order',
    args: { p_id: id },
  }),
  advanceOrder: (id: string): RpcDescriptor => ({
    name: 'advance_order',
    args: { p_id: id },
  }),
  stepBackOrder: (id: string): RpcDescriptor => ({
    name: 'step_back_order',
    args: { p_id: id },
  }),
  verifyPickupCode: (id: string, code: string): RpcDescriptor => ({
    name: 'verify_pickup_code',
    args: { p_id: id, payload: { code } },
  }),
  undoPickupOrder: (id: string): RpcDescriptor => ({
    name: 'undo_pickup_order',
    args: { p_id: id },
  }),
  cancelOrder: (id: string): RpcDescriptor => ({
    name: 'cancel_order',
    args: { p_id: id },
  }),
  undoCancelOrder: (id: string): RpcDescriptor => ({
    name: 'undo_cancel_order',
    args: { p_id: id },
  }),
  // inventory: products + sign-off
  signOffProduct: (id: string, staffId: string): RpcDescriptor => ({
    name: 'sign_off_product',
    args: { p_id: id, payload: { staffId } },
  }),
  undoSignOffProduct: (id: string): RpcDescriptor => ({
    name: 'undo_sign_off_product',
    args: { p_id: id },
  }),
  addProduct: (body: Record<string, unknown>): RpcDescriptor => ({
    name: 'add_product',
    args: { payload: body },
  }),
  updateProduct: (id: string, body: Record<string, unknown>): RpcDescriptor => ({
    name: 'update_product',
    args: { p_id: id, payload: body },
  }),
  adjustStock: (id: string, delta: number): RpcDescriptor => ({
    name: 'adjust_stock',
    args: { p_id: id, payload: { delta } },
  }),
  deleteProduct: (id: string): RpcDescriptor => ({
    name: 'delete_product',
    args: { p_id: id },
  }),
  // purchase orders
  createPurchaseOrder: (body: Record<string, unknown>): RpcDescriptor => ({
    name: 'create_purchase_order',
    args: { payload: body },
  }),
  sendPurchaseOrder: (id: string): RpcDescriptor => ({
    name: 'send_purchase_order',
    args: { p_id: id },
  }),
  unsendPurchaseOrder: (id: string): RpcDescriptor => ({
    name: 'unsend_purchase_order',
    args: { p_id: id },
  }),
  markPurchaseOrderReceived: (id: string): RpcDescriptor => ({
    name: 'mark_purchase_order_received',
    args: { p_id: id },
  }),
  unmarkPurchaseOrderReceived: (id: string): RpcDescriptor => ({
    name: 'unmark_purchase_order_received',
    args: { p_id: id },
  }),
  deletePurchaseOrder: (id: string): RpcDescriptor => ({
    name: 'delete_purchase_order',
    args: { p_id: id },
  }),
  restorePurchaseOrder: (body: Record<string, unknown>): RpcDescriptor => ({
    name: 'restore_purchase_order',
    args: { payload: body },
  }),
  // billing
  markInvoicePaid: (id: string, method: string): RpcDescriptor => ({
    name: 'mark_invoice_paid',
    args: { p_id: id, payload: { method } },
  }),
  unmarkInvoicePaid: (id: string): RpcDescriptor => ({
    name: 'unmark_invoice_paid',
    args: { p_id: id },
  }),
  closeDay: (): RpcDescriptor => ({ name: 'close_day', args: {} }),
  reopenDay: (): RpcDescriptor => ({ name: 'reopen_day', args: {} }),
  // services + suppliers (admin catalog CRUD)
  createService: (body: Record<string, unknown>): RpcDescriptor => ({
    name: 'create_service',
    args: { payload: body },
  }),
  updateService: (id: string, body: Record<string, unknown>): RpcDescriptor => ({
    name: 'update_service',
    args: { p_id: id, payload: body },
  }),
  deleteService: (id: string): RpcDescriptor => ({
    name: 'deactivate_service',
    args: { p_id: id },
  }),
  createSupplier: (body: Record<string, unknown>): RpcDescriptor => ({
    name: 'create_supplier',
    args: { payload: body },
  }),
  updateSupplier: (id: string, body: Record<string, unknown>): RpcDescriptor => ({
    name: 'update_supplier',
    args: { p_id: id, payload: body },
  }),
  deleteSupplier: (id: string): RpcDescriptor => ({
    name: 'deactivate_supplier',
    args: { p_id: id },
  }),
} as const;

/**
 * Admin/settings action -> Phase 4c RPC mapping. Invite create/resend
 * mint the hashed-token record (plaintext returned once, no email);
 * the Supabase Auth user + link are the Phase 5 Edge Function.
 */
export const adminRpc = {
  // clinic settings + own profile/appearance
  updateNotification: (key: string, value: boolean): RpcDescriptor => ({
    name: 'update_clinic_notification',
    args: { payload: { key, value } },
  }),
  updateClinicProfile: (body: Record<string, unknown>): RpcDescriptor => ({
    name: 'update_clinic_profile',
    args: { payload: body },
  }),
  updateBookingPrefs: (body: Record<string, unknown>): RpcDescriptor => ({
    name: 'update_booking_prefs',
    args: { payload: body },
  }),
  updateOwnProfile: (body: Record<string, unknown>): RpcDescriptor => ({
    name: 'update_own_profile',
    args: { payload: body },
  }),
  updateAppearance: (appearance: string): RpcDescriptor => ({
    name: 'update_own_profile',
    args: { payload: { appearance } },
  }),
  // notification prefs (own)
  updateNotificationPref: (kind: string, value: boolean): RpcDescriptor => ({
    name: 'update_notification_pref',
    args: { payload: { kind, value } },
  }),
  resetNotificationPrefs: (): RpcDescriptor => ({
    name: 'reset_notification_prefs',
    args: {},
  }),
  restoreNotificationPrefs: (
    body: Record<string, unknown>,
  ): RpcDescriptor => ({
    name: 'restore_notification_prefs',
    args: { payload: body },
  }),
  // team + invite lifecycle
  inviteStaffMember: (body: Record<string, unknown>): RpcDescriptor => ({
    name: 'create_invite_record',
    args: { payload: body },
  }),
  resendInvite: (id: string): RpcDescriptor => ({
    name: 'resend_invite',
    args: { p_id: id },
  }),
  revokeInvite: (id: string): RpcDescriptor => ({
    name: 'revoke_invite',
    args: { p_id: id },
  }),
  deactivateStaffMember: (id: string): RpcDescriptor => ({
    name: 'deactivate_staff_member',
    args: { p_id: id },
  }),
  reactivateStaffMember: (id: string): RpcDescriptor => ({
    name: 'reactivate_staff_member',
    args: { p_id: id },
  }),
  updateStaffClinicalRole: (id: string, role: string): RpcDescriptor => ({
    name: 'update_staff_clinical_role',
    args: { p_id: id, payload: { role } },
  }),
  restoreStaffClinicalRole: (id: string, role: string): RpcDescriptor => ({
    name: 'update_staff_clinical_role',
    args: { p_id: id, payload: { role } },
  }),
  savePermissions: (body: Record<string, unknown>): RpcDescriptor => ({
    name: 'save_permissions',
    args: { payload: body },
  }),
  // leave
  createLeaveRequest: (body: Record<string, unknown>): RpcDescriptor => ({
    name: 'create_leave_request',
    args: { payload: body },
  }),
  deleteLeaveRequest: (id: string): RpcDescriptor => ({
    name: 'delete_leave_request',
    args: { p_id: id },
  }),
  decideLeaveRequest: (id: string, decision: string): RpcDescriptor => ({
    name: 'decide_leave_request',
    args: { p_id: id, payload: { decision } },
  }),
  restoreLeaveRequest: (id: string): RpcDescriptor => ({
    name: 'restore_leave_request',
    args: { p_id: id },
  }),
  // branches
  updateBranch: (id: string, body: Record<string, unknown>): RpcDescriptor => ({
    name: 'update_branch',
    args: { p_id: id, payload: body },
  }),
  restoreBranch: (id: string, body: Record<string, unknown>): RpcDescriptor => ({
    name: 'restore_branch',
    args: { p_id: id, payload: body },
  }),
  // CSV exports are read-side; this is the auditLog capability probe.
  auditLogAccess: (): RpcDescriptor => ({
    name: 'audit_log_access',
    args: {},
  }),
} as const;
