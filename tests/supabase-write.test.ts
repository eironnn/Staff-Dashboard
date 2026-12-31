// Phase 4 Slice A pure-Supabase write adapter (appointments): RPC call
// shape, action->RPC mapping, flag seam. Default (flag unset/nest) must
// run the NestJS call untouched — production behavior unchanged.
import { describe, expect, it, vi } from 'vitest';
import {
  adminRpc,
  appointmentRpc,
  callSupabaseRpc,
  clinicalRpc,
  commerceRpc,
  runAppointmentRpc,
  runSupabaseRpc,
  SupabaseWriteError,
} from '../lib/supabase-write';

const config = { url: 'https://x.supabase.co', anonKey: 'anon-key' };
const okFetch = (body: unknown) =>
  vi.fn(async () => ({ ok: true, status: 200, json: async () => body }));

describe('callSupabaseRpc', () => {
  it('posts to the RPC endpoint with anon key + bearer token + JSON args', async () => {
    const fetchImpl = okFetch({ id: 'a1', status: 'REQUEST_PENDING' });
    const out = await callSupabaseRpc(
      'create_appointment',
      { payload: { petId: 'p1', serviceId: 'sv1' } },
      { config, accessToken: 'user-jwt', fetchImpl },
    );
    expect(out).toEqual({ id: 'a1', status: 'REQUEST_PENDING' });
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://x.supabase.co/rest/v1/rpc/create_appointment',
      {
        method: 'POST',
        headers: {
          apikey: 'anon-key',
          Authorization: 'Bearer user-jwt',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ payload: { petId: 'p1', serviceId: 'sv1' } }),
      },
    );
  });

  it('surfaces the Postgres exception message from the PostgREST body', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: false,
      status: 409,
      json: async () => ({
        code: '23505',
        message: 'That promo code has been used up.',
      }),
    }));
    await expect(
      callSupabaseRpc('create_appointment', {}, {
        config,
        accessToken: 't',
        fetchImpl,
      }),
    ).rejects.toMatchObject({
      status: 409,
      message: 'That promo code has been used up.',
    });
  });

  it('falls back to a status message when the error body has none', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: false,
      status: 403,
      json: async () => ({}),
    }));
    await expect(
      callSupabaseRpc('confirm_appointment', { p_id: 'a1' }, {
        config,
        accessToken: 't',
        fetchImpl,
      }),
    ).rejects.toBeInstanceOf(SupabaseWriteError);
  });

  it('throws without config', async () => {
    await expect(
      callSupabaseRpc('confirm_appointment', {}, {
        config: null,
        accessToken: 't',
      }),
    ).rejects.toBeInstanceOf(SupabaseWriteError);
  });

  it('throws 401 without a session token', async () => {
    await expect(
      callSupabaseRpc('confirm_appointment', {}, {
        config,
        accessToken: null,
      }),
    ).rejects.toMatchObject({ status: 401 });
  });
});

describe('appointmentRpc mapping', () => {
  it('maps every appointment action to its Phase 4a RPC', () => {
    const days = [{ day: 0, enabled: true, blocks: [] }];
    const cases: [string, { name: string; args: Record<string, unknown> }][] = [
      ['confirmBooking', appointmentRpc.confirmBooking('a1')],
      ['declineBooking', appointmentRpc.declineBooking('a1', 'full')],
      ['undoBookingDecision', appointmentRpc.undoBookingDecision('a1')],
      ['createAppointment', appointmentRpc.createAppointment({ petId: 'p1' })],
      ['deleteAppointment', appointmentRpc.deleteAppointment('a1')],
      ['markNoShow', appointmentRpc.markNoShow('a1')],
      ['undoNoShow', appointmentRpc.undoNoShow('a1')],
      ['rescheduleBooking', appointmentRpc.rescheduleBooking('a1', '2027-01-01T02:00:00+08:00')],
      ['undoRescheduleBooking', appointmentRpc.undoRescheduleBooking('a1', '2027-01-01T01:00:00+08:00')],
      ['checkInAppointment', appointmentRpc.checkInAppointment('a1')],
      ['undoCheckIn', appointmentRpc.undoCheckIn('a1')],
      ['advanceQueue', appointmentRpc.advanceQueue('w1', 'DONE')],
      ['undoQueueAdvance', appointmentRpc.undoQueueAdvance('w1')],
      ['joinWaitlist', appointmentRpc.joinWaitlist({ petName: 'Luna' })],
      ['notifyWaitlist', appointmentRpc.notifyWaitlist('wl1')],
      ['unnotifyWaitlist', appointmentRpc.unnotifyWaitlist('wl1')],
      ['removeWaitlistEntry', appointmentRpc.removeWaitlistEntry('wl1')],
      ['restoreWaitlistEntry', appointmentRpc.restoreWaitlistEntry({ id: 'wl1' })],
      ['pauseRecurring', appointmentRpc.pauseRecurring('r1')],
      ['resumeRecurring', appointmentRpc.resumeRecurring('r1')],
      ['createRecurring', appointmentRpc.createRecurring({ petId: 'p1' })],
      ['deleteRecurring', appointmentRpc.deleteRecurring('r1')],
      ['updateWeeklyHours', appointmentRpc.updateWeeklyHours('s1', days)],
      ['restoreWeeklyHours', appointmentRpc.restoreWeeklyHours('s1', days)],
    ];
    expect(cases.map(([action, d]) => [action, d.name])).toEqual([
      ['confirmBooking', 'confirm_appointment'],
      ['declineBooking', 'decline_appointment'],
      ['undoBookingDecision', 'undo_appointment_decision'],
      ['createAppointment', 'create_appointment'],
      ['deleteAppointment', 'delete_appointment'],
      ['markNoShow', 'mark_no_show'],
      ['undoNoShow', 'undo_no_show'],
      ['rescheduleBooking', 'reschedule_appointment'],
      ['undoRescheduleBooking', 'undo_reschedule_appointment'],
      ['checkInAppointment', 'check_in_appointment'],
      ['undoCheckIn', 'undo_check_in'],
      ['advanceQueue', 'advance_queue'],
      ['undoQueueAdvance', 'undo_queue_advance'],
      ['joinWaitlist', 'join_waitlist'],
      ['notifyWaitlist', 'notify_waitlist'],
      ['unnotifyWaitlist', 'unnotify_waitlist'],
      ['removeWaitlistEntry', 'remove_waitlist_entry'],
      ['restoreWaitlistEntry', 'restore_waitlist_entry'],
      ['pauseRecurring', 'pause_recurring_rule'],
      ['resumeRecurring', 'resume_recurring_rule'],
      ['createRecurring', 'create_recurring_rule'],
      ['deleteRecurring', 'delete_recurring_rule'],
      ['updateWeeklyHours', 'update_staff_availability'],
      ['restoreWeeklyHours', 'update_staff_availability'],
    ]);
    // 24 actions -> 23 RPCs (availability restore shares the update RPC).
    expect(new Set(cases.map(([, d]) => d.name)).size).toBe(23);
  });

  it('passes DTO bodies through as payload, ids as named args', () => {
    expect(appointmentRpc.createAppointment({ petId: 'p1', price: 1 })).toEqual({
      name: 'create_appointment',
      args: { payload: { petId: 'p1', price: 1 } },
    });
    expect(appointmentRpc.declineBooking('a1')).toEqual({
      name: 'decline_appointment',
      args: { p_id: 'a1', p_reason: null },
    });
    expect(appointmentRpc.advanceQueue('w1', 'IN_ROOM')).toEqual({
      name: 'advance_queue',
      args: { p_entry_id: 'w1', p_stage: 'IN_ROOM' },
    });
    expect(
      appointmentRpc.rescheduleBooking('a1', '2027-01-01T02:00:00+08:00'),
    ).toEqual({
      name: 'reschedule_appointment',
      args: { p_id: 'a1', p_new_start: '2027-01-01T02:00:00+08:00' },
    });
  });
});

describe('runAppointmentRpc seam', () => {
  it('nest flag runs the NestJS call and never fetches', async () => {
    const fetchImpl = okFetch({});
    const nestCall = vi.fn(async () => ({ via: 'nest' }));
    const out = await runAppointmentRpc(
      appointmentRpc.confirmBooking('a1'),
      nestCall,
      { flag: 'nest', config, accessToken: 't', fetchImpl },
    );
    expect(out).toEqual({ via: 'nest' });
    expect(nestCall).toHaveBeenCalledOnce();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('supabase flag calls the RPC and never the NestJS call', async () => {
    const fetchImpl = okFetch({ id: 'a1', status: 'CONFIRMED' });
    const nestCall = vi.fn(async () => ({ via: 'nest' }));
    const out = await runAppointmentRpc(
      appointmentRpc.confirmBooking('a1'),
      nestCall,
      { flag: 'supabase', config, accessToken: 't', fetchImpl },
    );
    expect(out).toEqual({ id: 'a1', status: 'CONFIRMED' });
    expect(nestCall).not.toHaveBeenCalled();
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://x.supabase.co/rest/v1/rpc/confirm_appointment',
      expect.objectContaining({ body: JSON.stringify({ p_id: 'a1' }) }),
    );
  });

  it('supabase RPC errors propagate (no silent NestJS fallback on writes)', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: false,
      status: 403,
      json: async () => ({ message: 'forbidden' }),
    }));
    const nestCall = vi.fn(async () => ({ via: 'nest' }));
    await expect(
      runAppointmentRpc(appointmentRpc.confirmBooking('a1'), nestCall, {
        flag: 'supabase',
        config,
        accessToken: 't',
        fetchImpl,
      }),
    ).rejects.toMatchObject({ status: 403, message: 'forbidden' });
    expect(nestCall).not.toHaveBeenCalled();
  });
});

describe('clinicalRpc mapping (Phase 4 Slice B)', () => {
  it('maps every clinical/comms action to its Phase 4b RPC', () => {
    const cases: [string, { name: string; args: Record<string, unknown> }][] = [
      ['recordVerdict', clinicalRpc.recordVerdict('t1', { verdict: 'CONFIRMED' })],
      ['overrideUrgency', clinicalRpc.overrideUrgency('t1', { urgency: 'HIGH', note: 'n' })],
      ['escalateTriage', clinicalRpc.escalateTriage('t1', { kind: 'booking' })],
      ['createTriageCase', clinicalRpc.createTriageCase({ petId: 'p1' })],
      ['deleteTriageCase', clinicalRpc.deleteTriageCase('t1')],
      ['undoTriageVerdict', clinicalRpc.undoTriageVerdict('t1')],
      ['createThread', clinicalRpc.createThread({ clientId: 'c1' })],
      ['deleteThread', clinicalRpc.deleteThread('th1')],
      ['sendStaffReply', clinicalRpc.sendStaffReply('th1', { text: 'hi' })],
      ['deleteStaffReply', clinicalRpc.deleteStaffReply('th1', 'm1')],
      ['restoreStaffReply', clinicalRpc.restoreStaffReply('th1', { id: 'm1' })],
      ['assignThread', clinicalRpc.assignThread('th1', { staffId: 's1' })],
      ['unassignThread', clinicalRpc.unassignThread('th1')],
      ['restoreThreadAssignment', clinicalRpc.restoreThreadAssignment('th1', { assigneeId: null })],
      ['getAssignedThreads', clinicalRpc.getAssignedThreads('s1')],
      ['registerClient', clinicalRpc.registerClient({ name: 'Ana' })],
      ['undoRegisterClient', clinicalRpc.undoRegisterClient('c1')],
      ['updateClient', clinicalRpc.updateClient('c1', { name: 'Ana S.' })],
      ['addVisitNote', clinicalRpc.addVisitNote('p1', { date: '2026-12-29' })],
      ['updateVisitNote', clinicalRpc.updateVisitNote('p1', 'n1', { plan: 'x' })],
      ['deleteVisitNote', clinicalRpc.deleteVisitNote('p1', 'n1')],
      ['addMedicalRecord', clinicalRpc.addMedicalRecord('p1', 'vaccinations', { name: 'Rabies' })],
      ['deleteMedicalRecord', clinicalRpc.deleteMedicalRecord('p1', 'vaccinations', 'v1')],
      ['generateReminders', clinicalRpc.generateReminders()],
      ['createReminder', clinicalRpc.createReminder({ petId: 'p1' })],
      ['sendReminder', clinicalRpc.sendReminder('r1')],
      ['reopenReminder', clinicalRpc.reopenReminder('r1')],
      ['deleteReminder', clinicalRpc.deleteReminder('r1')],
      ['restoreReminder', clinicalRpc.restoreReminder({ id: 'r1' })],
      ['saveAnnouncementDraft', clinicalRpc.saveAnnouncementDraft({ title: 'Hi' })],
      ['scheduleAnnouncement', clinicalRpc.scheduleAnnouncement('a1', { at: '2026-12-24T09:00' })],
      ['unscheduleAnnouncement', clinicalRpc.unscheduleAnnouncement('a1')],
      ['sendAnnouncement', clinicalRpc.sendAnnouncement('a1')],
      ['undoSendAnnouncement', clinicalRpc.undoSendAnnouncement('a1')],
      ['deleteAnnouncement', clinicalRpc.deleteAnnouncement('a1')],
      ['restoreAnnouncement', clinicalRpc.restoreAnnouncement({ id: 'a1' })],
      ['announcementAudienceCount', clinicalRpc.announcementAudienceCount('all')],
      ['markNotificationRead', clinicalRpc.markNotificationRead('n1')],
      ['unmarkNotificationRead', clinicalRpc.unmarkNotificationRead('n1')],
      ['markAllNotificationsRead', clinicalRpc.markAllNotificationsRead()],
      ['restoreNotificationsUnread', clinicalRpc.restoreNotificationsUnread({ ids: ['n1'] })],
      ['createTemplate', clinicalRpc.createTemplate({ name: 'T' })],
      ['updateTemplate', clinicalRpc.updateTemplate('tpl1', { name: 'T2' })],
      ['deleteTemplate', clinicalRpc.deleteTemplate('tpl1')],
      ['restoreTemplate', clinicalRpc.restoreTemplate({ id: 'tpl1' })],
    ];
    expect(cases.map(([, d]) => d.name)).toEqual([
      'record_triage_verdict', 'override_triage_urgency', 'escalate_triage',
      'create_triage_case', 'delete_triage_case', 'undo_triage_verdict',
      'create_thread', 'delete_thread', 'send_thread_reply',
      'delete_thread_reply', 'restore_thread_reply', 'assign_thread',
      'unassign_thread', 'restore_thread_assignment', 'assigned_threads',
      'register_client', 'undo_register_client', 'update_client',
      'add_visit_note', 'update_visit_note', 'delete_visit_note',
      'add_medical_record', 'delete_medical_record', 'staff_generate_reminders',
      'create_reminder', 'send_reminder', 'reopen_reminder',
      'delete_reminder', 'restore_reminder', 'save_announcement_draft',
      'schedule_announcement', 'unschedule_announcement',
      'send_announcement', 'undo_send_announcement', 'delete_announcement',
      'restore_announcement', 'announcement_audience_count',
      'mark_notification_read', 'unmark_notification_read',
      'mark_all_notifications_read', 'restore_notifications_unread',
      'create_message_template', 'update_message_template',
      'delete_message_template', 'restore_message_template',
    ]);
    // 45 actions -> 45 distinct RPCs.
    expect(new Set(cases.map(([, d]) => d.name)).size).toBe(45);
  });

  it('passes DTO bodies as payload, ids/kind as named args', () => {
    expect(clinicalRpc.addMedicalRecord('p1', 'weight-entries', { kg: 5 })).toEqual({
      name: 'add_medical_record',
      args: { p_pet_id: 'p1', p_kind: 'weight-entries', payload: { kg: 5 } },
    });
    expect(clinicalRpc.generateReminders()).toEqual({
      name: 'staff_generate_reminders',
      args: {},
    });
    expect(clinicalRpc.restoreThreadAssignment('th1', { assigneeId: null })).toEqual({
      name: 'restore_thread_assignment',
      args: { p_thread_id: 'th1', payload: { assigneeId: null } },
    });
  });

  it('nest flag runs NestJS untouched; supabase flag calls the RPC', async () => {
    const fetchImpl = okFetch({ ok: true });
    const nestCall = vi.fn(async () => ({ via: 'nest' }));
    await expect(
      runSupabaseRpc(clinicalRpc.sendReminder('r1'), nestCall, {
        flag: 'nest', config, accessToken: 't', fetchImpl,
      }),
    ).resolves.toEqual({ via: 'nest' });
    expect(fetchImpl).not.toHaveBeenCalled();
    await expect(
      runSupabaseRpc(clinicalRpc.sendReminder('r1'), nestCall, {
        flag: 'supabase', config, accessToken: 't', fetchImpl,
      }),
    ).resolves.toEqual({ ok: true });
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://x.supabase.co/rest/v1/rpc/send_reminder',
      expect.objectContaining({ body: JSON.stringify({ p_id: 'r1' }) }),
    );
  });
});

describe('commerceRpc mapping (Phase 4 Slice C)', () => {
  it('maps every commerce action to its Phase 4c RPC', () => {
    const cases: [string, { name: string; args: Record<string, unknown> }][] = [
      ['createOrder', commerceRpc.createOrder({ lines: [] })],
      ['recordOrderPayment', commerceRpc.recordOrderPayment('o1', 'gcash')],
      ['unrecordOrderPayment', commerceRpc.unrecordOrderPayment('o1')],
      ['deleteOrder', commerceRpc.deleteOrder('o1')],
      ['advanceOrder', commerceRpc.advanceOrder('o1')],
      ['stepBackOrder', commerceRpc.stepBackOrder('o1')],
      ['verifyPickupCode', commerceRpc.verifyPickupCode('o1', 'PC-1234')],
      ['undoPickupOrder', commerceRpc.undoPickupOrder('o1')],
      ['cancelOrder', commerceRpc.cancelOrder('o1')],
      ['undoCancelOrder', commerceRpc.undoCancelOrder('o1')],
      ['signOffProduct', commerceRpc.signOffProduct('p1', 's1')],
      ['undoSignOffProduct', commerceRpc.undoSignOffProduct('p1')],
      ['addProduct', commerceRpc.addProduct({ name: 'X' })],
      ['updateProduct', commerceRpc.updateProduct('p1', { price: 1 })],
      ['adjustStock', commerceRpc.adjustStock('p1', -2)],
      ['deleteProduct', commerceRpc.deleteProduct('p1')],
      ['createPurchaseOrder', commerceRpc.createPurchaseOrder({ supplierId: 's1' })],
      ['sendPurchaseOrder', commerceRpc.sendPurchaseOrder('po1')],
      ['unsendPurchaseOrder', commerceRpc.unsendPurchaseOrder('po1')],
      ['markPurchaseOrderReceived', commerceRpc.markPurchaseOrderReceived('po1')],
      ['unmarkPurchaseOrderReceived', commerceRpc.unmarkPurchaseOrderReceived('po1')],
      ['deletePurchaseOrder', commerceRpc.deletePurchaseOrder('po1')],
      ['restorePurchaseOrder', commerceRpc.restorePurchaseOrder({ id: 'po1' })],
      ['markInvoicePaid', commerceRpc.markInvoicePaid('i1', 'cash')],
      ['unmarkInvoicePaid', commerceRpc.unmarkInvoicePaid('i1')],
      ['closeDay', commerceRpc.closeDay()],
      ['reopenDay', commerceRpc.reopenDay()],
      ['createService', commerceRpc.createService({ name: 'X' })],
      ['updateService', commerceRpc.updateService('sv1', { active: false })],
      ['deleteService', commerceRpc.deleteService('sv1')],
      ['createSupplier', commerceRpc.createSupplier({ name: 'X' })],
      ['updateSupplier', commerceRpc.updateSupplier('s1', { active: true })],
      ['deleteSupplier', commerceRpc.deleteSupplier('s1')],
    ];
    expect(cases.map(([, d]) => d.name)).toEqual([
      'create_order', 'record_order_payment', 'unrecord_order_payment',
      'delete_order', 'advance_order', 'step_back_order',
      'verify_pickup_code', 'undo_pickup_order', 'cancel_order',
      'undo_cancel_order', 'sign_off_product', 'undo_sign_off_product',
      'add_product', 'update_product', 'adjust_stock', 'delete_product',
      'create_purchase_order', 'send_purchase_order',
      'unsend_purchase_order', 'mark_purchase_order_received',
      'unmark_purchase_order_received', 'delete_purchase_order',
      'restore_purchase_order', 'mark_invoice_paid',
      'unmark_invoice_paid', 'close_day', 'reopen_day', 'create_service',
      'update_service', 'deactivate_service', 'create_supplier',
      'update_supplier', 'deactivate_supplier',
    ]);
    expect(new Set(cases.map(([, d]) => d.name)).size).toBe(33);
  });

  it('passes DTO bodies as payload, method/code/delta wrapped', () => {
    expect(commerceRpc.recordOrderPayment('o1', 'gcash')).toEqual({
      name: 'record_order_payment',
      args: { p_id: 'o1', payload: { method: 'gcash' } },
    });
    expect(commerceRpc.adjustStock('p1', -2)).toEqual({
      name: 'adjust_stock',
      args: { p_id: 'p1', payload: { delta: -2 } },
    });
    expect(commerceRpc.closeDay()).toEqual({ name: 'close_day', args: {} });
  });
});

describe('adminRpc mapping (Phase 4 Slice C)', () => {
  it('maps every admin/settings action to its Phase 4c RPC', () => {
    const cases: [string, { name: string; args: Record<string, unknown> }][] = [
      ['updateNotification', adminRpc.updateNotification('pickupReady', false)],
      ['updateClinicProfile', adminRpc.updateClinicProfile({ phone: '1' })],
      ['updateBookingPrefs', adminRpc.updateBookingPrefs({ slotMinutes: 15 })],
      ['updateOwnProfile', adminRpc.updateOwnProfile({ name: 'Ana' })],
      ['updateAppearance', adminRpc.updateAppearance('dark')],
      ['updateNotificationPref', adminRpc.updateNotificationPref('order', false)],
      ['resetNotificationPrefs', adminRpc.resetNotificationPrefs()],
      ['restoreNotificationPrefs', adminRpc.restoreNotificationPrefs({ order: true })],
      ['inviteStaffMember', adminRpc.inviteStaffMember({ email: 'a@x.test' })],
      ['resendInvite', adminRpc.resendInvite('u1')],
      ['revokeInvite', adminRpc.revokeInvite('u1')],
      ['deactivateStaffMember', adminRpc.deactivateStaffMember('u1')],
      ['reactivateStaffMember', adminRpc.reactivateStaffMember('u1')],
      ['updateStaffClinicalRole', adminRpc.updateStaffClinicalRole('u1', 'groomer')],
      ['restoreStaffClinicalRole', adminRpc.restoreStaffClinicalRole('u1', 'vetAssistant')],
      ['savePermissions', adminRpc.savePermissions({ overrides: {} })],
      ['createLeaveRequest', adminRpc.createLeaveRequest({ kind: 'leave' })],
      ['deleteLeaveRequest', adminRpc.deleteLeaveRequest('l1')],
      ['decideLeaveRequest', adminRpc.decideLeaveRequest('l1', 'approved')],
      ['restoreLeaveRequest', adminRpc.restoreLeaveRequest('l1')],
      ['updateBranch', adminRpc.updateBranch('b1', { phone: '1', hours: '9-5' })],
      ['restoreBranch', adminRpc.restoreBranch('b1', { phone: '1', hours: '9-5' })],
      ['auditLogAccess', adminRpc.auditLogAccess()],
    ];
    expect(cases.map(([, d]) => d.name)).toEqual([
      'update_clinic_notification', 'update_clinic_profile',
      'update_booking_prefs', 'update_own_profile', 'update_own_profile',
      'update_notification_pref', 'reset_notification_prefs',
      'restore_notification_prefs', 'create_invite_record',
      'resend_invite', 'revoke_invite', 'deactivate_staff_member',
      'reactivate_staff_member', 'update_staff_clinical_role',
      'update_staff_clinical_role', 'save_permissions',
      'create_leave_request', 'delete_leave_request',
      'decide_leave_request', 'restore_leave_request', 'update_branch',
      'restore_branch', 'audit_log_access',
    ]);
    // 23 actions -> 21 RPCs (appearance + clinical-role restore share).
    expect(new Set(cases.map(([, d]) => d.name)).size).toBe(21);
  });

  it('nest flag runs NestJS untouched; supabase flag calls the RPC', async () => {
    const fetchImpl = okFetch({ ok: true });
    const nestCall = vi.fn(async () => ({ via: 'nest' }));
    await expect(
      runSupabaseRpc(commerceRpc.cancelOrder('o1'), nestCall, {
        flag: 'nest', config, accessToken: 't', fetchImpl,
      }),
    ).resolves.toEqual({ via: 'nest' });
    expect(fetchImpl).not.toHaveBeenCalled();
    await expect(
      runSupabaseRpc(adminRpc.savePermissions({ overrides: {} }), nestCall, {
        flag: 'supabase', config, accessToken: 't', fetchImpl,
      }),
    ).resolves.toEqual({ ok: true });
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://x.supabase.co/rest/v1/rpc/save_permissions',
      expect.objectContaining({
        body: JSON.stringify({ payload: { overrides: {} } }),
      }),
    );
  });
});
