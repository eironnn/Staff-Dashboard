// API implementations of the lib/actions.ts mutations (Module 7).
// Each mirrors the seed action's signature, return shape, undo descriptor
// and revalidation paths; the backend enforces the business rules.
// SERVER-ONLY (imported by lib/actions.ts server actions).

import {
  apiDelete,
  apiGet,
  apiPatch,
  apiPost,
  apiPut,
  ApiError,
  type PublicUserDto,
} from './api';
import {
  __store,
  getInvoices,
  getOwner,
  getOwners,
  getPet,
  getProductBatches,
  getProducts,
  rowsToCsv,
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
  type Pet,
  type Product,
  type ProductBatch,
  type PurchaseOrder,
  type QueueStage,
  type RecurringRule,
  type RecurringRuleInput,
  type Refund,
  type Reminder,
  type ReminderType,
  type Service,
  type ServiceInput,
  type Species,
  type Supplier,
  type SupplierInput,
  type StaffRole,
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
  type WaitlistEntry,
  type WaitingEntry,
} from './data';
import {
  fromManilaWall,
  mapAnnouncement,
  mapAppointment,
  mapBranch,
  mapDayClose,
  mapInvoice,
  mapAllergyFlag,
  mapLabResult,
  mapLeaveRequest,
  mapPrescription,
  mapTimelineEntry,
  mapVaccination,
  mapWeightEntry,
  mapNotification,
  mapOrder,
  mapOwner,
  mapPermissionOverrides,
  mapProduct,
  mapProductBatch,
  mapProfile,
  mapPurchaseOrder,
  mapRecurringRule,
  mapRefund,
  mapReminder,
  mapService,
  mapSupplier,
  mapTeamMember,
  mapTemplate,
  mapThread,
  mapThreadMessage,
  mapTriageCase,
  mapVisitNote,
  mapWaitingEntry,
  mapWaitlistEntry,
} from './mappers';
import { recordInverse, refresh } from './undo';
import { backendFlag } from './supabase-read';
import {
  adminRpc,
  callSupabaseFunction,
  appointmentRpc,
  clinicalRpc,
  commerceRpc,
  runAppointmentRpc,
  runSupabaseRpc,
} from './supabase-write';

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Ok<T> = { ok: true } & T;
type Result<T> = Ok<T> | { ok: false; error: string };

/** Run an API call for an action with the {ok:false,error} contract. */
async function result<T>(fn: () => Promise<unknown>): Promise<Result<T>> {
  try {
    return (await fn()) as Result<T>;
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : 'Something went wrong.',
    };
  }
}

const petName = (petId: string) => getPet(petId)?.name ?? 'pet';

// ------------------------------------------------------------ appointments
// Phase 4 Slice A seam: each call routes to its Supabase RPC when
// CAREPAWS_BACKEND=supabase, otherwise the NestJS call runs untouched.
// Undo descriptors + refresh below are shared by both paths.

export async function confirmBooking(id: string): Promise<void> {
  const a = await runAppointmentRpc<Row>(
    appointmentRpc.confirmBooking(id),
    () => apiPost<Row>(`/appointments/${id}/confirm`),
  );
  recordInverse(
    `Booking for ${a.pet?.name ?? petName(a.petId)} confirmed.`,
    'undoBookingDecision',
    [id],
    'confirmBooking',
    [id],
  );
  refresh('/appointments');
  refresh('/bookings');
}

export async function declineBooking(
  id: string,
  reason?: string,
): Promise<void> {
  const a = await runAppointmentRpc<Row>(
    appointmentRpc.declineBooking(id, reason),
    () => apiPost<Row>(`/appointments/${id}/decline`, { reason }),
  );
  recordInverse(
    `Booking for ${a.pet?.name ?? petName(a.petId)} declined.`,
    'undoBookingDecision',
    [id],
    'declineBooking',
    [id],
  );
  refresh('/appointments');
  refresh('/bookings');
}

export async function undoBookingDecision(id: string): Promise<void> {
  await runAppointmentRpc(appointmentRpc.undoBookingDecision(id), () =>
    apiPost(`/appointments/${id}/undo-decision`),
  );
  refresh('/appointments');
  refresh('/bookings');
}

export async function createAppointment(
  input: AppointmentInput,
): Promise<Result<{ appointment: Appointment }>> {
  return result(async () => {
    const body: Row = {
      petId: input.petId,
      serviceId: input.serviceId,
      staffId: input.staffId,
      start: fromManilaWall(input.start),
    };
    if (input.notes?.trim()) body.notes = input.notes.trim();
    if (input.sickPet) body.sickPet = true;
    if (input.promoCode?.trim()) body.promoCode = input.promoCode.trim();
    const appointment = mapAppointment(
      await runAppointmentRpc<Row>(appointmentRpc.createAppointment(body), () =>
        apiPost<Row>('/appointments', body),
      ),
    );
    recordInverse(
      `Booking request created for ${appointment.petName ?? petName(input.petId)}.`,
      'deleteAppointment',
      [appointment.id],
      'createAppointment',
      [appointment.id],
    );
    refresh('/appointments');
    refresh('/bookings');
    return { ok: true, appointment };
  });
}

export async function deleteAppointment(
  id: string,
): Promise<Result<Record<never, never>>> {
  return result(async () => {
    await runAppointmentRpc(appointmentRpc.deleteAppointment(id), () =>
      apiDelete(`/appointments/${id}`),
    );
    refresh('/appointments');
    refresh('/bookings');
    return { ok: true };
  });
}

export async function markNoShow(
  id: string,
): Promise<Result<{ appointment: Appointment }>> {
  return result(async () => {
    const appointment = mapAppointment(
      await runAppointmentRpc<Row>(appointmentRpc.markNoShow(id), () =>
        apiPost<Row>(`/appointments/${id}/no-show`),
      ),
    );
    recordInverse('Marked no-show.', 'undoNoShow', [id], 'markNoShow', [id]);
    refresh('/appointments');
    refresh('/clients');
    return { ok: true, appointment };
  });
}

export async function undoNoShow(
  id: string,
): Promise<Result<{ appointment: Appointment }>> {
  return result(async () => {
    const appointment = mapAppointment(
      await runAppointmentRpc<Row>(appointmentRpc.undoNoShow(id), () =>
        apiPost<Row>(`/appointments/${id}/undo-no-show`),
      ),
    );
    refresh('/appointments');
    refresh('/clients');
    return { ok: true, appointment };
  });
}

export async function rescheduleBooking(
  id: string,
  newStart: string,
): Promise<void> {
  const prevStart = __store.appointments.find((a) => a.id === id)?.start;
  const a = await runAppointmentRpc<Row>(
    appointmentRpc.rescheduleBooking(id, fromManilaWall(newStart)),
    () =>
      apiPost<Row>(`/appointments/${id}/reschedule`, {
        newStart: fromManilaWall(newStart),
      }),
  );
  recordInverse(
    `Booking for ${a.pet?.name ?? petName(a.petId)} moved.`,
    'undoRescheduleBooking',
    [id, prevStart ?? newStart],
    'rescheduleBooking',
    [id, newStart],
  );
  refresh('/bookings');
  refresh('/appointments');
}

export async function undoRescheduleBooking(
  id: string,
  originalStart: string,
): Promise<void> {
  await runAppointmentRpc(
    appointmentRpc.undoRescheduleBooking(id, fromManilaWall(originalStart)),
    () =>
      apiPost(`/appointments/${id}/undo-reschedule`, {
        originalStart: fromManilaWall(originalStart),
      }),
  );
  refresh('/bookings');
  refresh('/appointments');
}

export async function checkInAppointment(
  id: string,
): Promise<Result<{ entry: WaitingEntry; appointment: Appointment }>> {
  return result(async () => {
    const r = await runAppointmentRpc<Row>(
      appointmentRpc.checkInAppointment(id),
      () => apiPost<Row>(`/appointments/${id}/check-in`),
    );
    const appointment = mapAppointment(r.appointment);
    recordInverse(
      `${appointment.petName ?? petName(appointment.petId)} checked in.`,
      'undoCheckIn',
      [id],
      'checkInAppointment',
      [id],
    );
    refresh('/checkin');
    return { ok: true, entry: mapWaitingEntry(r.entry), appointment };
  });
}

export async function undoCheckIn(id: string): Promise<Appointment> {
  const a = await runAppointmentRpc<Row>(
    appointmentRpc.undoCheckIn(id),
    () => apiPost<Row>(`/appointments/${id}/undo-check-in`),
  );
  refresh('/checkin');
  return mapAppointment(a);
}

export async function advanceQueue(
  entryId: string,
  stage: QueueStage,
): Promise<Result<{ entry: WaitingEntry; invoice?: Invoice }>> {
  return result(async () => {
    const stageEnum = stage === 'inRoom' ? 'IN_ROOM' : stage.toUpperCase();
    const r = await runAppointmentRpc<Row>(
      appointmentRpc.advanceQueue(entryId, stageEnum),
      () =>
        apiPost<Row>(`/appointments/queue/${entryId}/advance`, {
          stage: stageEnum,
        }),
    );
    recordInverse(
      stage === 'done' ? 'Visit completed.' : 'Visit called in.',
      'undoQueueAdvance',
      [entryId],
      'advanceQueue',
      [entryId, stage],
    );
    refresh('/checkin');
    refresh('/billing');
    return {
      ok: true,
      entry: mapWaitingEntry(r.entry),
      ...(r.invoice ? { invoice: mapInvoice(r.invoice) } : {}),
    };
  });
}

export async function undoQueueAdvance(
  entryId: string,
): Promise<Result<{ entry: WaitingEntry }>> {
  return result(async () => {
    const r = await runAppointmentRpc<Row>(
      appointmentRpc.undoQueueAdvance(entryId),
      () => apiPost<Row>(`/appointments/queue/${entryId}/undo-advance`),
    );
    refresh('/checkin');
    refresh('/billing');
    return { ok: true, entry: mapWaitingEntry(r.entry) };
  });
}

export async function joinWaitlist(input: {
  petName: string;
  contact: string;
  note?: string;
}): Promise<Result<{ entry: WaitlistEntry }>> {
  return result(async () => {
    const entry = mapWaitlistEntry(
      await runAppointmentRpc<Row>(appointmentRpc.joinWaitlist(input), () =>
        apiPost<Row>('/appointments/waitlist', input),
      ),
    );
    recordInverse(
      `${entry.petName} added to the waitlist.`,
      'removeWaitlistEntry',
      [entry.id],
      'joinWaitlist',
      [entry.id],
    );
    refresh('/checkin');
    return { ok: true, entry };
  });
}

export async function notifyWaitlist(id: string): Promise<WaitlistEntry> {
  const w = mapWaitlistEntry(
    await runAppointmentRpc<Row>(appointmentRpc.notifyWaitlist(id), () =>
      apiPost<Row>(`/appointments/waitlist/${id}/notify`),
    ),
  );
  recordInverse(
    'Waitlist entry notified.',
    'unnotifyWaitlist',
    [id],
    'notifyWaitlist',
    [id],
  );
  refresh('/checkin');
  return w;
}

export async function unnotifyWaitlist(id: string): Promise<WaitlistEntry> {
  const w = mapWaitlistEntry(
    await runAppointmentRpc<Row>(appointmentRpc.unnotifyWaitlist(id), () =>
      apiPost<Row>(`/appointments/waitlist/${id}/unnotify`),
    ),
  );
  refresh('/checkin');
  return w;
}

export async function removeWaitlistEntry(
  id: string,
): Promise<Result<Record<never, never>>> {
  return result(async () => {
    await runAppointmentRpc(appointmentRpc.removeWaitlistEntry(id), () =>
      apiDelete(`/appointments/waitlist/${id}`),
    );
    refresh('/checkin');
    return { ok: true };
  });
}

export async function restoreWaitlistEntry(
  entry: WaitlistEntry,
): Promise<Result<{ entry: WaitlistEntry }>> {
  return result(async () => {
    const body = {
      id: entry.id,
      petName: entry.petName,
      contact: entry.contact,
      note: entry.note,
      notified: entry.notified,
      addedAt: fromManilaWall(entry.addedAt),
    };
    const restored = mapWaitlistEntry(
      await runAppointmentRpc<Row>(
        appointmentRpc.restoreWaitlistEntry(body),
        () => apiPost<Row>('/appointments/waitlist/restore', body),
      ),
    );
    refresh('/checkin');
    return { ok: true, entry: restored };
  });
}

export async function pauseRecurring(
  id: string,
): Promise<Result<{ rule: RecurringRule }>> {
  return result(async () => {
    const rule = mapRecurringRule(
      await runAppointmentRpc<Row>(appointmentRpc.pauseRecurring(id), () =>
        apiPost<Row>(`/appointments/recurring-rules/${id}/pause`),
      ),
    );
    recordInverse(`${rule.label} paused.`, 'resumeRecurring', [id], 'pauseRecurring', [id]);
    refresh('/appointments');
    return { ok: true, rule };
  });
}

export async function resumeRecurring(
  id: string,
): Promise<Result<{ rule: RecurringRule }>> {
  return result(async () => {
    const rule = mapRecurringRule(
      await runAppointmentRpc<Row>(appointmentRpc.resumeRecurring(id), () =>
        apiPost<Row>(`/appointments/recurring-rules/${id}/resume`),
      ),
    );
    recordInverse(`${rule.label} resumed.`, 'pauseRecurring', [id], 'resumeRecurring', [id]);
    refresh('/appointments');
    return { ok: true, rule };
  });
}

export async function createRecurring(
  input: RecurringRuleInput,
): Promise<Result<{ rule: RecurringRule }>> {
  return result(async () => {
    const body: Row = {
      petId: input.petId,
      serviceId: input.serviceId,
      staffId: input.staffId,
      weekday: input.weekday,
      time: input.time,
      frequency: input.frequency.toUpperCase(),
    };
    if (input.label?.trim()) body.label = input.label.trim();
    const rule = mapRecurringRule(
      await runAppointmentRpc<Row>(appointmentRpc.createRecurring(body), () =>
        apiPost<Row>('/appointments/recurring-rules', body),
      ),
    );
    recordInverse(
      `${rule.label} created.`,
      'deleteRecurring',
      [rule.id],
      'createRecurring',
      [rule.id],
    );
    refresh('/appointments');
    return { ok: true, rule };
  });
}

export async function deleteRecurring(
  id: string,
): Promise<Result<Record<never, never>>> {
  return result(async () => {
    await runAppointmentRpc(appointmentRpc.deleteRecurring(id), () =>
      apiDelete(`/appointments/recurring-rules/${id}`),
    );
    refresh('/appointments');
    return { ok: true };
  });
}

type DayHoursInput = {
  day: number;
  enabled: boolean;
  blocks: { start: string; end: string }[];
}[];

export async function updateWeeklyHours(
  staffId: string,
  days: DayHoursInput,
): Promise<void> {
  const prevDays = structuredClone(
    __store.availability.find((a) => a.staffId === staffId)?.days ?? [],
  );
  await runAppointmentRpc(
    appointmentRpc.updateWeeklyHours(staffId, days),
    () => apiPut(`/staff/${staffId}/availability`, { days }),
  );
  recordInverse(
    'Availability updated.',
    'restoreWeeklyHours',
    [staffId, prevDays],
    'updateWeeklyHours',
    [staffId, days],
  );
  refresh('/availability');
  refresh('/team');
}

export async function restoreWeeklyHours(
  staffId: string,
  days: DayHoursInput,
): Promise<void> {
  await runAppointmentRpc(
    appointmentRpc.restoreWeeklyHours(staffId, days),
    () => apiPost(`/staff/${staffId}/availability/restore`, { days }),
  );
  refresh('/availability');
  refresh('/team');
}

// ------------------------------------------------------------------ triage

export async function recordVerdict(
  id: string,
  verdict: Verdict,
  note: string,
  _staffId: string,
): Promise<void> {
  const body = { verdict: verdict.toUpperCase(), note };
  const t = await runSupabaseRpc<Row>(
    clinicalRpc.recordVerdict(id, body),
    () => apiPost<Row>(`/triage/${id}/verdict`, body),
  );
  recordInverse(
    `Verdict recorded for ${t.pet?.name ?? petName(t.petId)}.`,
    'undoTriageVerdict',
    [id],
    'recordVerdict',
    [id],
  );
  refresh('/triage');
}

export async function overrideUrgency(
  id: string,
  urgency: TriageCase['urgency'],
  note: string,
  _staffId: string,
): Promise<void> {
  const body = { urgency: urgency.toUpperCase(), note };
  const t = await runSupabaseRpc<Row>(
    clinicalRpc.overrideUrgency(id, body),
    () => apiPost<Row>(`/triage/${id}/override-urgency`, body),
  );
  recordInverse(
    `Urgency adjusted for ${t.pet?.name ?? petName(t.petId)}.`,
    'undoTriageVerdict',
    [id],
    'overrideUrgency',
    [id],
  );
  refresh('/triage');
}

export async function escalateTriage(
  id: string,
  kind: 'booking' | 'callback',
  note: string,
  _staffId: string,
): Promise<void> {
  await runSupabaseRpc(clinicalRpc.escalateTriage(id, { kind, note }), () =>
    apiPost(`/triage/${id}/escalate`, { kind, note }),
  );
  recordInverse(
    kind === 'booking' ? 'Escalated to booking.' : 'Callback requested.',
    'undoTriageVerdict',
    [id],
    'escalateTriage',
    [id],
  );
  refresh('/triage');
  refresh('/appointments');
}

export async function createTriageCase(
  input: TriageCaseInput,
): Promise<Result<{ triageCase: TriageCase }>> {
  return result(async () => {
    const body: Row = {
      petId: input.petId,
      summary: input.summary,
      urgency: input.urgency.toUpperCase(),
    };
    if (input.recommendation?.trim()) body.recommendation = input.recommendation;
    if (input.route) {
      body.route = input.route === 'homeCare' ? 'HOME_CARE' : input.route.toUpperCase();
    }
    const triageCase = mapTriageCase(
      await runSupabaseRpc<Row>(clinicalRpc.createTriageCase(body), () =>
        apiPost<Row>('/triage', body),
      ),
    );
    recordInverse(
      `Triage case created for ${petName(input.petId)}.`,
      'deleteTriageCase',
      [triageCase.id],
      'createTriageCase',
      [triageCase.id],
    );
    refresh('/triage');
    return { ok: true, triageCase };
  });
}

export async function deleteTriageCase(
  id: string,
): Promise<Result<Record<never, never>>> {
  return result(async () => {
    await runSupabaseRpc(clinicalRpc.deleteTriageCase(id), () =>
      apiDelete(`/triage/${id}`),
    );
    refresh('/triage');
    return { ok: true };
  });
}

export async function undoTriageVerdict(id: string): Promise<TriageCase> {
  const t = mapTriageCase(
    await runSupabaseRpc<Row>(clinicalRpc.undoTriageVerdict(id), () =>
      apiPost<Row>(`/triage/${id}/undo-verdict`),
    ),
  );
  refresh('/triage');
  refresh('/appointments');
  return t;
}

// ------------------------------------------------------------------- inbox

export async function createThread(
  input: ThreadInput,
): Promise<Result<{ thread: Thread }>> {
  return result(async () => {
    const body: Row = {
      clientId: input.clientId,
      subject: input.subject,
      message: input.message,
    };
    if (input.petId) body.petId = input.petId;
    const thread = mapThread(
      await runSupabaseRpc<Row>(clinicalRpc.createThread(body), () =>
        apiPost<Row>('/inbox', body),
      ),
    );
    recordInverse(
      'Thread started.',
      'deleteThread',
      [thread.id],
      'createThread',
      [thread.id],
    );
    refresh('/inbox');
    return { ok: true, thread };
  });
}

export async function deleteThread(
  id: string,
): Promise<Result<Record<never, never>>> {
  return result(async () => {
    await runSupabaseRpc(clinicalRpc.deleteThread(id), () =>
      apiDelete(`/inbox/${id}`),
    );
    refresh('/inbox');
    return { ok: true };
  });
}

export async function sendStaffReply(
  threadId: string,
  text: string,
  _author: ChatAuthor,
): Promise<ThreadMessage> {
  const msg = mapThreadMessage(
    await runSupabaseRpc<Row>(
      clinicalRpc.sendStaffReply(threadId, { text }),
      () => apiPost<Row>(`/inbox/${threadId}/replies`, { text }),
    ),
  );
  recordInverse('Reply sent.', 'deleteStaffReply', [threadId, msg.id], 'sendStaffReply', [threadId]);
  refresh(`/inbox/${threadId}`);
  refresh('/inbox');
  return msg;
}

export async function deleteStaffReply(
  threadId: string,
  messageId: string,
): Promise<Result<Record<never, never>>> {
  return result(async () => {
    const r = await runSupabaseRpc<Row>(
      clinicalRpc.deleteStaffReply(threadId, messageId),
      () => apiDelete<Row>(`/inbox/${threadId}/replies/${messageId}`),
    );
    const gone = r.message ? mapThreadMessage(r.message) : undefined;
    if (gone) {
      recordInverse('Reply deleted.', 'restoreStaffReply', [gone], 'deleteStaffReply', [threadId, messageId]);
    }
    refresh(`/inbox/${threadId}`);
    refresh('/inbox');
    return { ok: true };
  });
}

export async function restoreStaffReply(
  message: ThreadMessage,
): Promise<Result<{ message: ThreadMessage }>> {
  return result(async () => {
    const author =
      message.author === 'vetAssistant'
        ? 'VET_ASSISTANT'
        : message.author.toUpperCase();
    const kind =
      message.kind === 'triageHandoff'
        ? 'TRIAGE_HANDOFF'
        : message.kind.toUpperCase();
    const body = {
      id: message.id,
      author,
      text: message.text,
      at: fromManilaWall(message.at),
      kind,
      petId: message.petId,
      sentByMe: message.sentByMe,
    };
    const r = await runSupabaseRpc<Row>(
      clinicalRpc.restoreStaffReply(message.threadId, body),
      () => apiPost<Row>(`/inbox/${message.threadId}/replies/restore`, body),
    );
    refresh(`/inbox/${message.threadId}`);
    refresh('/inbox');
    return { ok: true, message: mapThreadMessage(r.message ?? r) };
  });
}

export async function assignThread(
  threadId: string,
  staffId: string,
): Promise<void> {
  const prevAssignee =
    __store.threads.find((t) => t.id === threadId)?.assigneeId ?? null;
  await runSupabaseRpc(
    clinicalRpc.assignThread(threadId, { staffId }),
    () => apiPost(`/inbox/${threadId}/assign`, { staffId }),
  );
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

export async function unassignThread(threadId: string): Promise<void> {
  await runSupabaseRpc(clinicalRpc.unassignThread(threadId), () =>
    apiPost(`/inbox/${threadId}/unassign`),
  );
  refresh(`/inbox/${threadId}`);
  refresh('/inbox');
}

export async function restoreThreadAssignment(
  threadId: string,
  assigneeId: string | null,
): Promise<void> {
  await runSupabaseRpc(
    clinicalRpc.restoreThreadAssignment(threadId, { assigneeId }),
    () => apiPost(`/inbox/${threadId}/restore-assignment`, { assigneeId }),
  );
  refresh(`/inbox/${threadId}`);
  refresh('/inbox');
}

export async function getAssignedThreads(staffId: string): Promise<Thread[]> {
  const rows = await runSupabaseRpc<Row[]>(
    clinicalRpc.getAssignedThreads(staffId),
    () => apiGet<Row[]>(`/inbox/assigned/${staffId}`),
  );
  return rows.map(mapThread);
}

// ---------------------------------------------------------------- patients

export async function registerClient(input: {
  name: string;
  phone: string;
  email?: string;
  address?: string;
  firstPetName?: string;
  firstPetSpecies?: Species;
}): Promise<Result<{ owner: Owner }>> {
  return result(async () => {
    const body: Row = { ...input };
    if (!body.email) delete body.email;
    const owner = mapOwner(
      await runSupabaseRpc<Row>(clinicalRpc.registerClient(body), () =>
        apiPost<Row>('/clients', body),
      ),
    );
    recordInverse(
      `Client ${owner.name} registered.`,
      'undoRegisterClient',
      [owner.id],
      'registerClient',
      [owner.id],
    );
    refresh('/clients');
    refresh('/patients');
    return { ok: true, owner };
  });
}

export async function undoRegisterClient(id: string): Promise<void> {
  await runSupabaseRpc(clinicalRpc.undoRegisterClient(id), () =>
    apiPost(`/clients/${id}/undo-register`),
  );
  refresh('/clients');
  refresh('/patients');
}

export async function addVisitNote(
  petId: string,
  input: VisitNoteInput,
): Promise<Result<{ note: VisitNote }>> {
  return result(async () => {
    const note = mapVisitNote(
      await runSupabaseRpc<Row>(
        clinicalRpc.addVisitNote(petId, input as unknown as Row),
        () => apiPost<Row>(`/pets/${petId}/visit-notes`, input),
      ),
    );
    recordInverse(
      'Visit note saved.',
      'deleteVisitNote',
      [petId, note.id],
      'addVisitNote',
      [petId, note.id],
    );
    refresh(`/patients/${petId}`);
    return { ok: true, note };
  });
}

export async function updateVisitNote(
  petId: string,
  noteId: string,
  input: VisitNoteInput,
): Promise<Result<{ note: VisitNote }>> {
  return result(async () => {
    const prev = __store.pets
      .find((p) => p.id === petId)
      ?.visits.find((v) => v.id === noteId);
    const note = mapVisitNote(
      await runSupabaseRpc<Row>(
        clinicalRpc.updateVisitNote(petId, noteId, input as unknown as Row),
        () => apiPatch<Row>(`/pets/${petId}/visit-notes/${noteId}`, input),
      ),
    );
    if (prev) {
      const { id: _noteId, ...prevInput } = prev; void _noteId;
      recordInverse(
        'Visit note updated.',
        'updateVisitNote',
        [petId, noteId, prevInput],
        'updateVisitNote',
        [petId, noteId, input],
      );
    }
    refresh(`/patients/${petId}`);
    return { ok: true, note };
  });
}

export async function deleteVisitNote(
  petId: string,
  noteId: string,
): Promise<Result<Record<never, never>>> {
  return result(async () => {
    await runSupabaseRpc(clinicalRpc.deleteVisitNote(petId, noteId), () =>
      apiDelete(`/pets/${petId}/visit-notes/${noteId}`),
    );
    refresh(`/patients/${petId}`);
    return { ok: true };
  });
}

const MEDICAL_PATH: Record<MedicalRecordKind, string> = {
  vaccination: 'vaccinations',
  labResult: 'lab-results',
  prescription: 'prescriptions',
  weightEntry: 'weight-entries',
  allergyFlag: 'allergy-flags',
  timelineEntry: 'timeline-entries',
};

const MEDICAL_MAPPER: Record<
  MedicalRecordKind,
  (r: Row) => MedicalRecords[MedicalRecordKind]
> = {
  vaccination: mapVaccination,
  labResult: mapLabResult,
  prescription: mapPrescription,
  weightEntry: mapWeightEntry,
  allergyFlag: mapAllergyFlag,
  timelineEntry: mapTimelineEntry,
};

export async function addMedicalRecord<K extends MedicalRecordKind>(
  petId: string,
  kind: K,
  input: MedicalRecordInputs[K],
): Promise<Result<{ record: MedicalRecords[K] }>> {
  return result(async () => {
    const row = await runSupabaseRpc<Row>(
      clinicalRpc.addMedicalRecord(petId, MEDICAL_PATH[kind], input as Row),
      () => apiPost<Row>(`/pets/${petId}/${MEDICAL_PATH[kind]}`, input as Row),
    );
    const record = MEDICAL_MAPPER[kind](row) as MedicalRecords[K];
    recordInverse(
      'Medical record saved.',
      'deleteMedicalRecord',
      [petId, kind, (record as { id?: string }).id],
      'addMedicalRecord',
      [petId, kind, (record as { id?: string }).id],
    );
    refresh(`/patients/${petId}`);
    return { ok: true, record };
  });
}

export async function deleteMedicalRecord(
  petId: string,
  kind: MedicalRecordKind,
  recordId: string,
): Promise<Result<Record<never, never>>> {
  return result(async () => {
    await runSupabaseRpc(
      clinicalRpc.deleteMedicalRecord(petId, MEDICAL_PATH[kind], recordId),
      () => apiDelete(`/pets/${petId}/${MEDICAL_PATH[kind]}/${recordId}`),
    );
    refresh(`/patients/${petId}`);
    return { ok: true };
  });
}

// --------------------------------------------------------------- reminders

export async function generateReminders(): Promise<
  Result<{ created: Reminder[]; createdCount: number; skippedCount: number }>
> {
  return result(async () => {
    const r = await runSupabaseRpc<Row>(clinicalRpc.generateReminders(), () =>
      apiPost<Row>('/reminders/generate'),
    );
    refresh('/reminders');
    return {
      ok: true,
      created: (r.created ?? []).map(mapReminder),
      createdCount: r.createdCount ?? 0,
      skippedCount: r.skippedCount ?? 0,
    };
  });
}

export async function createReminder(input: {
  petId: string;
  type: ReminderType;
  label: string;
  dueAt: string;
  source?: string;
  sendNow?: boolean;
}): Promise<Result<{ reminder: Reminder }>> {
  return result(async () => {
    const body = { ...input, type: input.type.toUpperCase() };
    const reminder = mapReminder(
      await runSupabaseRpc<Row>(clinicalRpc.createReminder(body), () =>
        apiPost<Row>('/reminders', body),
      ),
    );
    recordInverse(
      input.sendNow
        ? `Reminder sent to ${petName(input.petId)}.`
        : `Reminder set for ${petName(input.petId)}.`,
      'deleteReminder',
      [reminder.id],
      'createReminder',
      [reminder.id],
    );
    refresh('/reminders');
    return { ok: true, reminder };
  });
}

export async function sendReminder(
  id: string,
): Promise<Result<{ reminder: Reminder }>> {
  return result(async () => {
    const reminder = mapReminder(
      await runSupabaseRpc<Row>(clinicalRpc.sendReminder(id), () =>
        apiPost<Row>(`/reminders/${id}/send`),
      ),
    );
    recordInverse('Reminder sent.', 'reopenReminder', [id], 'sendReminder', [id]);
    refresh('/reminders');
    return { ok: true, reminder };
  });
}

export async function reopenReminder(
  id: string,
): Promise<Result<{ reminder: Reminder }>> {
  return result(async () => {
    const reminder = mapReminder(
      await runSupabaseRpc<Row>(clinicalRpc.reopenReminder(id), () =>
        apiPost<Row>(`/reminders/${id}/reopen`),
      ),
    );
    recordInverse('Reminder reopened.', 'sendReminder', [id], 'reopenReminder', [id]);
    refresh('/reminders');
    return { ok: true, reminder };
  });
}

export async function deleteReminder(
  id: string,
): Promise<Result<Record<never, never>>> {
  return result(async () => {
    const snapshot = __store.reminders.find((r) => r.id === id);
    await runSupabaseRpc(clinicalRpc.deleteReminder(id), () =>
      apiDelete(`/reminders/${id}`),
    );
    if (snapshot) {
      recordInverse(
        'Reminder deleted.',
        'restoreReminder',
        [{ ...snapshot }],
        'deleteReminder',
        [id],
      );
    }
    refresh('/reminders');
    return { ok: true };
  });
}

export async function restoreReminder(
  reminder: Reminder,
): Promise<Result<{ reminder: Reminder }>> {
  return result(async () => {
    const body = {
      id: reminder.id,
      petId: reminder.petId,
      type: reminder.type.toUpperCase(),
      label: reminder.label,
      dueAt: reminder.dueAt,
      status: reminder.status.toUpperCase(),
      source: reminder.source,
      dedupeKey: reminder.dedupeKey,
    };
    const restored = mapReminder(
      await runSupabaseRpc<Row>(clinicalRpc.restoreReminder(body), () =>
        apiPost<Row>('/reminders/restore', body),
      ),
    );
    refresh('/reminders');
    return { ok: true, reminder: restored };
  });
}

// ---------------------------------------------------------------- commerce

interface StockAdjustment {
  productId: string;
  name: string;
  qty: number;
}

export async function createOrder(
  input: OrderInput,
): Promise<Result<{ order: Order }>> {
  return result(async () => {
    const body: Row = { lines: input.lines };
    if (input.clientId) body.clientId = input.clientId;
    if (input.promoCode?.trim()) body.promoCode = input.promoCode.trim();
    const r = await runSupabaseRpc<Row>(commerceRpc.createOrder(body), () =>
      apiPost<Row>('/orders', body),
    );
    const order = mapOrder(r.order);
    recordInverse(
      `Order ${order.pickupCode} created.`,
      'deleteOrder',
      [order.id],
      'createOrder',
      [order.id],
    );
    refresh('/orders');
    return { ok: true, order };
  });
}

export async function recordOrderPayment(
  id: string,
  method: PaymentMethod,
): Promise<Result<{ order: Order }>> {
  return result(async () => {
    const r = await runSupabaseRpc<Row>(
      commerceRpc.recordOrderPayment(id, method),
      () => apiPost<Row>(`/orders/${id}/record-payment`, { method }),
    );
    const order = mapOrder(r.order);
    recordInverse(
      `Order ${order.pickupCode} paid.`,
      'unrecordOrderPayment',
      [id],
      'recordOrderPayment',
      [id],
    );
    refresh('/orders');
    refresh('/billing');
    return { ok: true, order };
  });
}

export async function unrecordOrderPayment(
  id: string,
): Promise<Result<{ order: Order }>> {
  return result(async () => {
    const r = await runSupabaseRpc<Row>(commerceRpc.unrecordOrderPayment(id), () =>
      apiPost<Row>(`/orders/${id}/unrecord-payment`),
    );
    refresh('/orders');
    refresh('/billing');
    return { ok: true, order: mapOrder(r.order) };
  });
}

export async function deleteOrder(
  id: string,
): Promise<Result<Record<never, never>>> {
  return result(async () => {
    await runSupabaseRpc(commerceRpc.deleteOrder(id), () =>
      apiDelete(`/orders/${id}`),
    );
    refresh('/orders');
    return { ok: true };
  });
}

export async function advanceOrder(id: string): Promise<{
  order: Order;
  deducted: StockAdjustment[];
  skipped: string[];
}> {
  const r = await runSupabaseRpc<Row>(commerceRpc.advanceOrder(id), () =>
    apiPost<Row>(`/orders/${id}/advance`),
  );
  const order = mapOrder(r.order);
  recordInverse(
    order.status === 'pickedUp' ? 'Order picked up.' : 'Order advanced.',
    order.status === 'pickedUp' ? 'undoPickupOrder' : 'stepBackOrder',
    [id],
    'advanceOrder',
    [id],
  );
  refresh('/orders');
  refresh('/inventory');
  return { order, deducted: r.deducted ?? [], skipped: r.skipped ?? [] };
}

export async function stepBackOrder(id: string): Promise<{ order: Order }> {
  const r = await runSupabaseRpc<Row>(commerceRpc.stepBackOrder(id), () =>
    apiPost<Row>(`/orders/${id}/step-back`),
  );
  recordInverse('Order stepped back.', 'advanceOrder', [id], 'stepBackOrder', [id]);
  refresh('/orders');
  return { order: mapOrder(r.order) };
}

export async function verifyPickupCode(
  id: string,
  code: string,
): Promise<{ order: Order; deducted: StockAdjustment[]; skipped: string[] }> {
  const r = await runSupabaseRpc<Row>(
    commerceRpc.verifyPickupCode(id, code),
    () => apiPost<Row>(`/orders/${id}/verify-pickup`, { code }),
  );
  recordInverse('Order picked up.', 'undoPickupOrder', [id], 'verifyPickupCode', [id]);
  refresh('/orders');
  refresh('/inventory');
  return {
    order: mapOrder(r.order),
    deducted: r.deducted ?? [],
    skipped: r.skipped ?? [],
  };
}

export async function undoPickupOrder(id: string): Promise<{
  order: Order;
  deducted: StockAdjustment[];
}> {
  const r = await runSupabaseRpc<Row>(commerceRpc.undoPickupOrder(id), () =>
    apiPost<Row>(`/orders/${id}/undo-pickup`),
  );
  refresh('/orders');
  refresh('/inventory');
  return { order: mapOrder(r.order), deducted: r.deducted ?? [] };
}

export async function cancelOrder(
  id: string,
): Promise<{ refund: Refund | null; order: Order }> {
  const r = await runSupabaseRpc<Row>(commerceRpc.cancelOrder(id), () =>
    apiPost<Row>(`/orders/${id}/cancel`),
  );
  recordInverse(
    'Order cancelled and refunded.',
    'undoCancelOrder',
    [id],
    'cancelOrder',
    [id],
  );
  refresh('/orders');
  refresh('/inventory');
  refresh('/billing');
  return { refund: r.refund ? mapRefund(r.refund) : null, order: mapOrder(r.order) };
}

export async function undoCancelOrder(
  id: string,
): Promise<
  | { ok: true; status: string; order: Order; refundId?: string }
  | { ok: false; error: string }
> {
  try {
    const r = await runSupabaseRpc<Row>(commerceRpc.undoCancelOrder(id), () =>
      apiPost<Row>(`/orders/${id}/undo-cancel`),
    );
    if (r.ok === false) return { ok: false, error: r.error };
    refresh('/orders');
    refresh('/inventory');
    refresh('/billing');
    return {
      ok: true,
      status: mapOrder(r.order).status,
      order: mapOrder(r.order),
      refundId: r.refundId,
    };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : 'That change cannot be undone.',
    };
  }
}

export async function signOffProduct(
  id: string,
  staffId: string,
): Promise<Product> {
  const p = mapProduct(
    await runSupabaseRpc<Row>(commerceRpc.signOffProduct(id, staffId), () =>
      apiPost<Row>(`/products/${id}/sign-off`, { staffId }),
    ),
  );
  recordInverse(`${p.name} released.`, 'undoSignOffProduct', [id], 'signOffProduct', [id, staffId]);
  refresh('/inventory');
  return p;
}

export async function undoSignOffProduct(
  id: string,
): Promise<Result<{ product: Product }>> {
  return result(async () => {
    const r = await runSupabaseRpc<Row>(commerceRpc.undoSignOffProduct(id), () =>
      apiPost<Row>(`/products/${id}/undo-sign-off`),
    );
    if (r.ok === false) return { ok: false, error: r.error };
    refresh('/inventory');
    return { ok: true, product: mapProduct(r.product) };
  });
}

export async function addProduct(input: {
  name: string;
  need: string;
  category?: string;
  price: number;
  stock: number;
  expiry?: string;
}): Promise<Result<{ product: Product; batch?: ProductBatch }>> {
  return result(async () => {
    const r = await runSupabaseRpc<Row>(
      commerceRpc.addProduct(input as unknown as Row),
      () => apiPost<Row>('/products', input),
    );
    if (r.ok === false) return { ok: false, error: r.error };
    const product = mapProduct(r.product);
    recordInverse(
      `Product “${product.name}” added.`,
      'deleteProduct',
      [product.id],
      'addProduct',
      [product.id],
    );
    refresh('/inventory');
    return {
      ok: true,
      product,
      ...(r.batch ? { batch: mapProductBatch(r.batch) } : {}),
    };
  });
}

export async function updateProduct(
  id: string,
  patch: {
    name?: string;
    price?: number;
    stock?: number;
    need?: string;
    category?: string;
  },
): Promise<Result<{ product: Product }>> {
  return result(async () => {
    const cur = __store.products.find((p) => p.id === id);
    const prev: Row = {};
    if (cur) {
      for (const k of Object.keys(patch)) prev[k] = (cur as Row)[k];
    }
    const r = await runSupabaseRpc<Row>(
      commerceRpc.updateProduct(id, patch as Row),
      () => apiPatch<Row>(`/products/${id}`, patch),
    );
    if (r.ok === false) return { ok: false, error: r.error };
    const product = mapProduct(r.product);
    recordInverse(
      `Product “${product.name}” updated.`,
      'updateProduct',
      [id, prev],
      'updateProduct',
      [id, patch],
    );
    refresh('/inventory');
    return { ok: true, product };
  });
}

export async function adjustStock(
  productId: string,
  delta: number,
): Promise<Result<{ product: Product; appliedDelta: number }>> {
  return result(async () => {
    const r = await runSupabaseRpc<Row>(
      commerceRpc.adjustStock(productId, delta),
      () =>
        apiPost<Row>(`/products/${productId}/adjust-stock`, {
          delta,
        }),
    );
    if (r.ok === false) return { ok: false, error: r.error };
    const product = mapProduct(r.product);
    const applied = r.appliedDelta ?? delta;
    if (applied !== 0) {
      recordInverse(
        `${product.name} stock ${applied > 0 ? 'increased' : 'decreased'} to ${product.stock}.`,
        'adjustStock',
        [productId, -applied],
        'adjustStock',
        [productId, delta],
      );
    }
    refresh('/inventory');
    return { ok: true, product, appliedDelta: applied };
  });
}

export async function deleteProduct(
  id: string,
): Promise<Result<Record<never, never>>> {
  return result(async () => {
    const r = await runSupabaseRpc<Row>(commerceRpc.deleteProduct(id), () =>
      apiDelete<Row>(`/products/${id}`),
    );
    if (r?.ok === false) return { ok: false, error: r.error };
    refresh('/inventory');
    return { ok: true };
  });
}

export async function createPurchaseOrder(input: {
  supplierId: string;
  lines: { productId: string; qty: number; unitPrice: number }[];
}): Promise<Result<{ po: PurchaseOrder }>> {
  return result(async () => {
    const r = await runSupabaseRpc<Row>(
      commerceRpc.createPurchaseOrder(input as unknown as Row),
      () => apiPost<Row>('/purchase-orders', input),
    );
    if (r.ok === false) return { ok: false, error: r.error };
    const po = mapPurchaseOrder(r.po);
    recordInverse(
      `PO ${po.id} created as a draft.`,
      'deletePurchaseOrder',
      [po.id],
      'createPurchaseOrder',
      [po.id],
    );
    refresh('/inventory');
    return { ok: true, po };
  });
}

const PO_RPC = {
  send: commerceRpc.sendPurchaseOrder,
  unsend: commerceRpc.unsendPurchaseOrder,
  'mark-received': commerceRpc.markPurchaseOrderReceived,
  'unmark-received': commerceRpc.unmarkPurchaseOrderReceived,
} as const;

async function poAction(
  id: string,
  path: keyof typeof PO_RPC,
  label: string,
  reverse: string,
  self: string,
): Promise<Result<{ po: PurchaseOrder; products?: Product[] }>> {
  return result(async () => {
    const r = await runSupabaseRpc<Row>(PO_RPC[path](id), () =>
      apiPost<Row>(`/purchase-orders/${id}/${path}`),
    );
    if (r.ok === false) return { ok: false, error: r.error };
    recordInverse(label, reverse, [id], self, [id]);
    refresh('/inventory');
    return {
      ok: true,
      po: mapPurchaseOrder(r.po),
      ...(r.products
        ? { products: (r.products as Row[]).map(mapProduct) }
        : {}),
    };
  });
}

export const sendPurchaseOrder = (id: string) =>
  poAction(id, 'send', `PO ${id} sent to supplier.`, 'unsendPurchaseOrder', 'sendPurchaseOrder');
export const unsendPurchaseOrder = (id: string) =>
  poAction(id, 'unsend', `PO ${id} back to draft.`, 'sendPurchaseOrder', 'unsendPurchaseOrder');
export const markPurchaseOrderReceived = (id: string) =>
  poAction(id, 'mark-received', `PO ${id} received — stock updated.`, 'unmarkPurchaseOrderReceived', 'markPurchaseOrderReceived');
export const unmarkPurchaseOrderReceived = (id: string) =>
  poAction(id, 'unmark-received', `PO ${id} receipt undone.`, 'markPurchaseOrderReceived', 'unmarkPurchaseOrderReceived');

export async function deletePurchaseOrder(
  id: string,
): Promise<Result<Record<never, never>>> {
  return result(async () => {
    const snapshot = __store.purchaseOrders.find((p) => p.id === id);
    const r = await runSupabaseRpc<Row>(
      commerceRpc.deletePurchaseOrder(id),
      () => apiDelete<Row>(`/purchase-orders/${id}`),
    );
    if (r?.ok === false) return { ok: false, error: r.error };
    const gone = r?.po ? mapPurchaseOrder(r.po) : snapshot;
    if (gone) {
      recordInverse(
        `PO ${id} deleted.`,
        'restorePurchaseOrder',
        [{ ...gone, lines: gone.lines.map((l) => ({ ...l })) }],
        'deletePurchaseOrder',
        [id],
      );
    }
    refresh('/inventory');
    return { ok: true };
  });
}

export async function restorePurchaseOrder(
  po: PurchaseOrder,
): Promise<Result<{ po: PurchaseOrder }>> {
  return result(async () => {
    const body = {
      id: po.id,
      supplierId: po.supplierId,
      lines: po.lines,
      status: po.status.toUpperCase(),
    };
    const r = await runSupabaseRpc<Row>(
      commerceRpc.restorePurchaseOrder(body as unknown as Row),
      () => apiPost<Row>('/purchase-orders/restore', body),
    );
    if (r.ok === false) return { ok: false, error: r.error };
    refresh('/inventory');
    return { ok: true, po: mapPurchaseOrder(r.po) };
  });
}

// ----------------------------------------------------------------- billing

export async function markInvoicePaid(
  id: string,
  method: PaymentMethod = 'cash',
): Promise<Result<{ invoice: Invoice }>> {
  return result(async () => {
    const r = await runSupabaseRpc<Row>(
      commerceRpc.markInvoicePaid(id, method),
      () =>
        apiPost<Row>(`/billing/invoices/${id}/mark-paid`, {
          method,
        }),
    );
    if (r.ok === false) return { ok: false, error: r.error };
    recordInverse(
      'Invoice marked paid.',
      'unmarkInvoicePaid',
      [id],
      'markInvoicePaid',
      [id, method],
    );
    refresh('/billing');
    return { ok: true, invoice: mapInvoice(r.invoice) };
  });
}

export async function unmarkInvoicePaid(id: string): Promise<Invoice> {
  const r = await runSupabaseRpc<Row>(commerceRpc.unmarkInvoicePaid(id), () =>
    apiPost<Row>(`/billing/invoices/${id}/unmark-paid`),
  );
  refresh('/billing');
  return mapInvoice(r.invoice ?? r);
}

export async function closeDay(): Promise<
  Result<{ dayClose: DayClose }>
> {
  return result(async () => {
    const r = await runSupabaseRpc<Row>(commerceRpc.closeDay(), () =>
      apiPost<Row>('/billing/day-close/close'),
    );
    if (r.ok === false) return { ok: false, error: r.error };
    recordInverse('Day closed.', 'reopenDay', [], 'closeDay', []);
    refresh('/billing');
    return { ok: true, dayClose: mapDayClose(r.dayClose) as DayClose };
  });
}

export async function reopenDay(): Promise<
  { ok: true } | { ok: false; error: string }
> {
  try {
    const r = await runSupabaseRpc<Row>(commerceRpc.reopenDay(), () =>
      apiPost<Row>('/billing/day-close/reopen'),
    );
    if (r.ok === false) return { ok: false, error: r.error };
    refresh('/billing');
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : 'Could not reopen the day.',
    };
  }
}

// ------------------------------------------------------------ comms/admin

export async function saveAnnouncementDraft(input: {
  title: string;
  body: string;
  audience: Announcement['audience'];
  channel?: AnnouncementChannel;
}): Promise<Announcement> {
  const a = mapAnnouncement(
    await runSupabaseRpc<Row>(
      clinicalRpc.saveAnnouncementDraft(input as unknown as Row),
      () => apiPost<Row>('/announcements', input),
    ),
  );
  recordInverse(
    'Announcement draft saved.',
    'deleteAnnouncement',
    [a.id],
    'saveAnnouncementDraft',
    [a.id],
  );
  refresh('/announcements');
  return a;
}

export async function scheduleAnnouncement(
  id: string,
  at: string,
): Promise<Announcement> {
  const a = mapAnnouncement(
    await runSupabaseRpc<Row>(
      clinicalRpc.scheduleAnnouncement(id, { at }),
      () => apiPost<Row>(`/announcements/${id}/schedule`, { at }),
    ),
  );
  recordInverse(
    'Announcement scheduled.',
    'unscheduleAnnouncement',
    [id],
    'scheduleAnnouncement',
    [id, at],
  );
  refresh('/announcements');
  return a;
}

export async function unscheduleAnnouncement(
  id: string,
): Promise<Announcement> {
  const a = mapAnnouncement(
    await runSupabaseRpc<Row>(clinicalRpc.unscheduleAnnouncement(id), () =>
      apiPost<Row>(`/announcements/${id}/unschedule`),
    ),
  );
  refresh('/announcements');
  return a;
}

export async function sendAnnouncement(id: string): Promise<Announcement> {
  const a = mapAnnouncement(
    await runSupabaseRpc<Row>(clinicalRpc.sendAnnouncement(id), () =>
      apiPost<Row>(`/announcements/${id}/send`),
    ),
  );
  recordInverse(
    'Announcement sent.',
    'undoSendAnnouncement',
    [id],
    'sendAnnouncement',
    [id],
  );
  refresh('/announcements');
  return a;
}

export async function undoSendAnnouncement(
  id: string,
): Promise<Announcement> {
  const a = mapAnnouncement(
    await runSupabaseRpc<Row>(clinicalRpc.undoSendAnnouncement(id), () =>
      apiPost<Row>(`/announcements/${id}/undo-send`),
    ),
  );
  refresh('/announcements');
  return a;
}

export async function deleteAnnouncement(id: string): Promise<Announcement> {
  // Cold store (announcement not hydrated): under the supabase flag there
  // is no NestJS GET to snapshot from — the delete RPC returns the
  // deleted row, which is the undo snapshot. Nest path keeps its GET.
  const cached = __store.announcements.find((a) => a.id === id);
  const snapshot =
    cached ??
    (backendFlag() === 'supabase'
      ? null
      : mapAnnouncement(await apiGet<Row>(`/announcements/${id}`)));
  const a = mapAnnouncement(
    await runSupabaseRpc<Row>(clinicalRpc.deleteAnnouncement(id), () =>
      apiDelete<Row>(`/announcements/${id}`),
    ),
  );
  recordInverse(
    'Announcement deleted.',
    'restoreAnnouncement',
    [{ ...(snapshot ?? a) }],
    'deleteAnnouncement',
    [id],
  );
  refresh('/announcements');
  return a;
}

export async function restoreAnnouncement(
  snapshot: Announcement,
): Promise<Announcement> {
  const body = {
    id: snapshot.id,
    title: snapshot.title,
    body: snapshot.body,
    audience: snapshot.audience,
    channel: snapshot.channel,
    status: snapshot.status === 'sent' ? 'draft' : snapshot.status,
    scheduledFor: snapshot.scheduledFor,
    audienceCount: snapshot.audienceCount,
  };
  const a = mapAnnouncement(
    await runSupabaseRpc<Row>(clinicalRpc.restoreAnnouncement(body), () =>
      apiPost<Row>('/announcements/restore', body),
    ),
  );
  refresh('/announcements');
  return a;
}

export async function markNotificationRead(
  id: string,
): Promise<ClinicNotification> {
  const wasUnread = __store.notifications.find((n) => n.id === id)?.read === false;
  const n = mapNotification(
    await runSupabaseRpc<Row>(clinicalRpc.markNotificationRead(id), () =>
      apiPost<Row>(`/notifications/${id}/read`),
    ),
  );
  if (wasUnread) {
    recordInverse(
      'Notification marked read.',
      'unmarkNotificationRead',
      [id],
      'markNotificationRead',
      [id],
    );
  }
  refresh('/notifications');
  return n;
}

export async function unmarkNotificationRead(
  id: string,
): Promise<ClinicNotification> {
  const n = mapNotification(
    await runSupabaseRpc<Row>(clinicalRpc.unmarkNotificationRead(id), () =>
      apiPost<Row>(`/notifications/${id}/unread`),
    ),
  );
  refresh('/notifications');
  return n;
}

export async function markAllNotificationsRead(): Promise<
  ClinicNotification[]
> {
  const unreadIds = __store.notifications
    .filter((n) => !n.read)
    .map((n) => n.id);
  const rows = await runSupabaseRpc<Row[]>(
    clinicalRpc.markAllNotificationsRead(),
    () => apiPost<Row[]>('/notifications/mark-all-read'),
  );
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
  return rows.map(mapNotification);
}

export async function restoreNotificationsUnread(
  ids: string[],
): Promise<ClinicNotification[]> {
  const rows = await runSupabaseRpc<Row[]>(
    clinicalRpc.restoreNotificationsUnread({ ids }),
    () => apiPost<Row[]>('/notifications/restore-unread', { ids }),
  );
  refresh('/notifications');
  return rows.map(mapNotification);
}

export async function createTemplate(input: {
  name: string;
  channel: TemplateChannel;
  category: string;
  body: string;
}): Promise<Result<{ template: MessageTemplate }>> {
  return result(async () => {
    const r = await runSupabaseRpc<Row>(
      clinicalRpc.createTemplate(input as unknown as Row),
      () => apiPost<Row>('/message-templates', input),
    );
    if (r.ok === false) return { ok: false, error: r.error };
    const template = mapTemplate(r.template ?? r);
    recordInverse(
      `Template “${template.name}” created.`,
      'deleteTemplate',
      [template.id],
      'createTemplate',
      [template.id],
    );
    refresh('/reminders');
    return { ok: true, template };
  });
}

export async function updateTemplate(
  id: string,
  patch: {
    name?: string;
    channel?: TemplateChannel;
    category?: string;
    body?: string;
  },
): Promise<Result<{ template: MessageTemplate }>> {
  return result(async () => {
    const cur = __store.messageTemplates.find((t) => t.id === id);
    const prev: Row = {};
    if (cur) for (const k of Object.keys(patch)) prev[k] = (cur as Row)[k];
    const r = await runSupabaseRpc<Row>(
      clinicalRpc.updateTemplate(id, patch as Row),
      () => apiPatch<Row>(`/message-templates/${id}`, patch),
    );
    if (r.ok === false) return { ok: false, error: r.error };
    recordInverse(
      'Template updated.',
      'updateTemplate',
      [id, prev],
      'updateTemplate',
      [id, patch],
    );
    refresh('/reminders');
    return { ok: true, template: mapTemplate(r.template ?? r) };
  });
}

export async function deleteTemplate(
  id: string,
): Promise<Result<Record<never, never>>> {
  return result(async () => {
    const snapshot = __store.messageTemplates.find((t) => t.id === id);
    const r = await runSupabaseRpc<Row>(clinicalRpc.deleteTemplate(id), () =>
      apiDelete<Row>(`/message-templates/${id}`),
    );
    if (r?.ok === false) return { ok: false, error: r.error };
    if (snapshot) {
      recordInverse(
        `Template “${snapshot.name}” deleted.`,
        'restoreTemplate',
        [{ ...snapshot }],
        'deleteTemplate',
        [id],
      );
    }
    refresh('/reminders');
    return { ok: true };
  });
}

export async function restoreTemplate(
  template: MessageTemplate,
): Promise<Result<{ template: MessageTemplate }>> {
  return result(async () => {
    const r = await runSupabaseRpc<Row>(
      clinicalRpc.restoreTemplate(template as unknown as Row),
      () => apiPost<Row>('/message-templates/restore', template),
    );
    if (r.ok === false) return { ok: false, error: r.error };
    refresh('/reminders');
    return { ok: true, template: mapTemplate(r.template ?? r) };
  });
}

// ---------------------------------------------------------------- settings

export async function updateNotification(
  key: 'bookingRequests' | 'triageAlerts' | 'pickupReady',
  value: boolean,
): Promise<void> {
  const prev = __store.settings.notifications[key];
  await runSupabaseRpc(adminRpc.updateNotification(key, value), () =>
    apiPatch('/admin/settings/notifications', { key, value }),
  );
  recordInverse(
    'Notification setting changed.',
    'updateNotification',
    [key, prev],
    'updateNotification',
    [key, value],
  );
  refresh('/settings');
}

export async function updateClinicProfile(
  patch: Partial<{
    name: string;
    phone: string;
    address: string;
    hours: string;
  }>,
): Promise<void> {
  const prev: Row = {};
  for (const k of Object.keys(patch)) {
    prev[k] = (__store.settings.clinic as Row)[k];
  }
  await runSupabaseRpc(adminRpc.updateClinicProfile(patch as Row), () =>
    apiPatch('/admin/settings/clinic', patch),
  );
  recordInverse(
    'Clinic profile updated.',
    'updateClinicProfile',
    [prev],
    'updateClinicProfile',
    [patch],
  );
  refresh('/settings');
}

export async function updateBookingPrefs(
  patch: Partial<{ slotMinutes: number; reminderLeadHours: number }>,
): Promise<void> {
  const prev: Row = {};
  for (const k of Object.keys(patch)) {
    prev[k] = (__store.settings.booking as Row)[k];
  }
  await runSupabaseRpc(adminRpc.updateBookingPrefs(patch as Row), () =>
    apiPatch('/admin/settings/booking', patch),
  );
  recordInverse(
    'Booking preferences updated.',
    'updateBookingPrefs',
    [prev],
    'updateBookingPrefs',
    [patch],
  );
  refresh('/settings');
}

type Prefs = Record<NotificationKind, boolean>;

export async function updateNotificationPref(
  kind: NotificationKind,
  value: boolean,
): Promise<Prefs> {
  const prev =
    __store.notificationPrefs[__store.currentUser.role]?.[kind] ?? true;
  const prefs = await runSupabaseRpc<Prefs>(
    adminRpc.updateNotificationPref(kind, value),
    () => apiPatch<Prefs>('/notifications/prefs', { kind, value }),
  );
  recordInverse(
    'Notification preference changed.',
    'updateNotificationPref',
    [kind, prev],
    'updateNotificationPref',
    [kind, value],
  );
  refresh('/settings');
  refresh('/notifications');
  return prefs;
}

export async function resetNotificationPrefs(): Promise<Prefs> {
  const prev = {
    ...__store.notificationPrefs[__store.currentUser.role],
  } as Prefs;
  const prefs = await runSupabaseRpc<Prefs>(
    adminRpc.resetNotificationPrefs(),
    () => apiPost<Prefs>('/notifications/prefs/reset'),
  );
  recordInverse(
    'Notification preferences reset.',
    'restoreNotificationPrefs',
    [prev],
    'resetNotificationPrefs',
    [],
  );
  refresh('/settings');
  refresh('/notifications');
  return prefs;
}

export async function restoreNotificationPrefs(
  prefs: Prefs,
): Promise<Prefs> {
  const restored = await runSupabaseRpc<Prefs>(
    adminRpc.restoreNotificationPrefs(prefs as unknown as Row),
    () => apiPost<Prefs>('/notifications/prefs/restore', prefs),
  );
  refresh('/settings');
  refresh('/notifications');
  return restored;
}

export async function updateOwnProfile(patch: {
  name?: string;
  email?: string;
  phone?: string;
}): Promise<UserProfile> {
  const prev = { ...__store.userProfiles[__store.currentUser.role] };
  const profile = mapProfile(
    await runSupabaseRpc<Row>(adminRpc.updateOwnProfile(patch as Row), () =>
      apiPatch<Row>('/admin/settings/profile', patch),
    ),
  );
  recordInverse(
    'Profile updated.',
    'updateOwnProfile',
    [prev],
    'updateOwnProfile',
    [patch],
  );
  refresh('/settings');
  return profile;
}

// -------------------------------------------------------------------- team

/**
 * Frontend mirror of the backend team-target rules (the backend remains
 * authoritative): the Super Admin row is protected from everyone, and
 * the single Admin row is manageable only by the Super Admin. The target
 * is read from the hydrated roster; an unknown target (cold store) is
 * left for the backend to refuse. The actor check for an Admin target
 * resolves /auth/me rather than trusting the warm store's currentUser.
 */
async function guardTeamTargetViaApi(id: string): Promise<void> {
  // Supabase path: the RPC enforces the same target rules server-side
  // (and /auth/me does not exist there).
  if (backendFlag() === 'supabase') return;
  const target = __store.teamMembers.find((m) => m.id === id);
  if (!target) return;
  if (target.accessRole === 'superAdmin') {
    throw new Error(
      'The Super Admin account is protected and cannot be changed here.',
    );
  }
  if (target.accessRole === 'admin') {
    const me = await apiGet<PublicUserDto>('/auth/me');
    if (me.role !== 'SUPER_ADMIN') {
      throw new Error(
        'The single admin account can only be changed by the Super Admin.',
      );
    }
  }
}

export async function inviteStaffMember(input: {
  name: string;
  email: string;
  accessRole: ClinicalRole;
  /** Direct groomer invites: accessRole 'staffGroomer' + 'groomer'. */
  clinicalRole?: StaffRole;
}): Promise<InviteResult> {
  // Invite UI offers Doctor/Staff & Groomer only; refuse anything else
  // (admin/super admin can never be granted) before it reaches the API.
  if (input.accessRole !== 'vet' && input.accessRole !== 'staffGroomer') {
    throw new Error(
      'Role must be Doctor or Staff & Groomer — the admin and super admin roles cannot be granted.',
    );
  }
  // Supabase mode: invite-staff Edge Function (creates the Auth user
  // + profile and returns the one-time accept link). The legacy
  // create_invite_record RPC alone minted tokens /accept-invite could
  // never redeem.
  const row =
    backendFlag() === 'supabase'
      ? await callSupabaseFunction<Row>('invite-staff', {
          action: 'invite',
          ...input,
        })
      : await apiPost<Row>('/admin/staff/invite', input);
  const member = mapTeamMember(row);
  recordInverse(
    `${member.name} invited.`,
    'revokeInvite',
    [member.id],
    'inviteStaffMember',
    [member.id],
  );
  refresh('/admin/team');
  refresh('/team');
  // The one-time accept token rides along for the UI to show once as a
  // copyable link (no email is sent); it is not part of the roster row.
  return {
    ...member,
    inviteToken: row.inviteToken,
    inviteLink: row.inviteLink,
    inviteExpiresAt: row.inviteExpiresAt,
  };
}

/** Rotate a pending invite's accept link; returns the new token once. */
export async function resendInvite(id: string): Promise<InviteResult> {
  await guardTeamTargetViaApi(id);
  const row =
    backendFlag() === 'supabase'
      ? await callSupabaseFunction<Row>('invite-staff', {
          action: 'resend',
          id,
        })
      : await apiPost<Row>(`/admin/staff/${id}/resend-invite`);
  refresh('/admin/team');
  refresh('/team');
  const existing = __store.teamMembers.find((m) => m.id === id);
  return {
    ...(existing ?? mapTeamMember(row)),
    inviteToken: row.inviteToken,
    inviteLink: row.inviteLink,
    inviteExpiresAt: row.inviteExpiresAt,
  };
}

export async function revokeInvite(id: string): Promise<void> {
  await guardTeamTargetViaApi(id);
  if (backendFlag() === 'supabase') {
    await callSupabaseFunction('invite-staff', { action: 'revoke', id });
  } else {
    await apiPost(`/admin/staff/${id}/revoke-invite`);
  }
  refresh('/admin/team');
  refresh('/team');
}

export async function deactivateStaffMember(id: string): Promise<void> {
  await guardTeamTargetViaApi(id);
  const deactRow =
    backendFlag() === 'supabase'
      ? await callSupabaseFunction<Row>('invite-staff', {
          action: 'deactivate',
          id,
        })
      : await apiPost<Row>(`/staff/${id}/deactivate`);
  const m = mapTeamMember(deactRow.member ?? deactRow);
  recordInverse(
    `${m.name} deactivated.`,
    'reactivateStaffMember',
    [id],
    'deactivateStaffMember',
    [id],
  );
  refresh('/admin/team');
  refresh('/team');
  refresh('/inbox');
  refresh('/availability');
}

export async function reactivateStaffMember(id: string): Promise<void> {
  await guardTeamTargetViaApi(id);
  const reactRow =
    backendFlag() === 'supabase'
      ? await callSupabaseFunction<Row>('invite-staff', {
          action: 'reactivate',
          id,
        })
      : await apiPost<Row>(`/staff/${id}/reactivate`);
  const m = mapTeamMember(reactRow.member ?? reactRow);
  recordInverse(
    `${m.name} reactivated.`,
    'deactivateStaffMember',
    [id],
    'reactivateStaffMember',
    [id],
  );
  refresh('/admin/team');
  refresh('/team');
  refresh('/inbox');
  refresh('/availability');
}

export async function updateStaffClinicalRole(
  id: string,
  role: StaffRole,
): Promise<void> {
  await guardTeamTargetViaApi(id);
  const prev = __store.teamMembers.find((m) => m.id === id)?.role;
  const r = await runSupabaseRpc<Row>(
    adminRpc.updateStaffClinicalRole(id, role),
    () => apiPatch<Row>(`/admin/staff/${id}/clinical-role`, { role }),
  );
  const name = r.name ?? __store.teamMembers.find((m) => m.id === id)?.name ?? 'Member';
  if (prev) {
    recordInverse(
      `${name} role changed.`,
      'restoreStaffClinicalRole',
      [id, prev],
      'updateStaffClinicalRole',
      [id, role],
    );
  }
  refresh('/admin/team');
  refresh('/team');
}

export async function restoreStaffClinicalRole(
  id: string,
  prevRole: StaffRole,
): Promise<void> {
  await guardTeamTargetViaApi(id);
  await runSupabaseRpc(adminRpc.restoreStaffClinicalRole(id, prevRole), () =>
    apiPatch(`/admin/staff/${id}/clinical-role`, { role: prevRole }),
  );
  refresh('/admin/team');
  refresh('/team');
}

export async function savePermissions(
  input: Record<string, { vet?: boolean; staffGroomer?: boolean }>,
  opts?: { undo?: boolean },
): Promise<void> {
  const prevOverrides = structuredClone(__store.permissionOverrides);
  const body = { overrides: input, undo: opts?.undo };
  const r = await runSupabaseRpc<Row>(
    adminRpc.savePermissions(body as unknown as Row),
    () => apiPut<Row>('/admin/permissions', body),
  );
  __store.permissionOverrides = mapPermissionOverrides(r);
  recordInverse(
    'Permissions updated.',
    'savePermissions',
    [prevOverrides, { undo: true }],
    'savePermissions',
    [input, opts ?? null],
  );
  refresh('/admin/roles');
  refresh('/');
}

export async function createLeaveRequest(
  input: LeaveRequestInput,
): Promise<Result<{ request: LeaveRequest }>> {
  return result(async () => {
    const r = await runSupabaseRpc<Row>(
      adminRpc.createLeaveRequest(input as unknown as Row),
      () => apiPost<Row>('/admin/leave-requests', input),
    );
    if (r.ok === false) return { ok: false, error: r.error };
    const request = mapLeaveRequest(r.request);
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
  });
}

export async function deleteLeaveRequest(
  id: string,
): Promise<Result<Record<never, never>>> {
  return result(async () => {
    const r = await runSupabaseRpc<Row>(adminRpc.deleteLeaveRequest(id), () =>
      apiDelete<Row>(`/admin/leave-requests/${id}`),
    );
    if (r && r.ok === false) return { ok: false, error: r.error };
    refresh('/my-work');
    refresh('/admin/leave');
    return { ok: true };
  });
}

export async function decideLeaveRequest(
  id: string,
  decision: 'approved' | 'declined',
): Promise<Result<{ request: LeaveRequest }>> {
  return result(async () => {
    const r = await runSupabaseRpc<Row>(
      adminRpc.decideLeaveRequest(id, decision),
      () =>
        apiPost<Row>(`/admin/leave-requests/${id}/decide`, {
          decision,
        }),
    );
    if (r.ok === false) return { ok: false, error: r.error };
    recordInverse(
      `Leave request ${decision}.`,
      'restoreLeaveRequest',
      [id],
      'decideLeaveRequest',
      [id, decision],
    );
    refresh('/admin/leave');
    return { ok: true, request: mapLeaveRequest(r.request) };
  });
}

export async function restoreLeaveRequest(
  id: string,
): Promise<Result<{ request: LeaveRequest }>> {
  return result(async () => {
    const r = await runSupabaseRpc<Row>(adminRpc.restoreLeaveRequest(id), () =>
      apiPost<Row>(`/admin/leave-requests/${id}/restore`),
    );
    if (r.ok === false) return { ok: false, error: r.error };
    refresh('/admin/leave');
    return { ok: true, request: mapLeaveRequest(r.request) };
  });
}

export async function updateBranch(
  id: string,
  input: { phone: string; hours: string },
): Promise<Result<{ branch: Branch }>> {
  return result(async () => {
    const cur = __store.branches.find((b) => b.id === id);
    const r = await runSupabaseRpc<Row>(
      adminRpc.updateBranch(id, input as unknown as Row),
      () => apiPatch<Row>(`/admin/branches/${id}`, input),
    );
    if (r.ok === false) return { ok: false, error: r.error };
    const branch = mapBranch(r.branch);
    if (cur) {
      recordInverse(
        `${branch.name} updated.`,
        'restoreBranch',
        [id, cur.phone, cur.hours],
        'updateBranch',
        [id, input],
      );
    }
    refresh('/admin/branches');
    return { ok: true, branch };
  });
}

export async function restoreBranch(
  id: string,
  phone: string,
  hours: string,
): Promise<Result<{ branch: Branch }>> {
  return result(async () => {
    const r = await runSupabaseRpc<Row>(
      adminRpc.restoreBranch(id, { phone, hours }),
      () =>
        apiPost<Row>(`/admin/branches/${id}/restore`, {
          phone,
          hours,
        }),
    );
    if (r.ok === false) return { ok: false, error: r.error };
    refresh('/admin/branches');
    return { ok: true, branch: mapBranch(r.branch) };
  });
}

// ----------------------------------------------------------------- exports
// CSV exports read the hydrated store (live API data) — same rows the
// admin sees on screen. Admin-only enforced by the page/action caller
// in seed mode; here the audit-log read proves admin capability first.

async function assertAdminViaApi(): Promise<void> {
  // CSV rows come from the hydrated store either way; this probe only
  // proves auditLog capability (NestJS audit-log read / Supabase RPC).
  await runSupabaseRpc(adminRpc.auditLogAccess(), () =>
    apiGet('/admin/audit-log?limit=1'),
  );
}

export interface CsvExport {
  ok: true;
  filename: string;
  csv: string;
}

export async function exportClientsCsv(): Promise<CsvExport> {
  await assertAdminViaApi();
  const rows = getOwners().map((o) => [
    o.name,
    o.phone,
    [
      ...(o.petSummaries?.map((p) => p.name) ??
        o.petIds.map((id) => getPet(id)?.name ?? id)),
      ...o.unlinkedPets,
    ].join('; '),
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

export async function exportRevenueCsv(): Promise<CsvExport> {
  await assertAdminViaApi();
  const rows = getInvoices()
    .filter((i) => i.status === 'paid')
    .map((i) => [
      i.id,
      i.ownerId ? safeOwnerName(i.ownerId) : '',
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

function safeOwnerName(id: string): string {
  try {
    return getOwner(id).name;
  } catch {
    return '';
  }
}

export async function exportInventoryCsv(): Promise<CsvExport> {
  await assertAdminViaApi();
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

export { ApiError };
export type { Pet };

// ------------------------------------------------------------ Slice C

const SERVICE_ROLE_API: Record<StaffRole, string> = {
  vet: 'VET',
  vetAssistant: 'VET_ASSISTANT',
  groomer: 'GROOMER',
};

function serviceBody(input: Partial<ServiceInput>): Row {
  const body: Row = {};
  if (input.name !== undefined) body.name = input.name;
  if (input.durationMinutes !== undefined)
    body.durationMinutes = input.durationMinutes;
  if (input.price !== undefined)
    body.priceCentavos = Math.round(input.price * 100);
  if (input.role !== undefined) body.role = SERVICE_ROLE_API[input.role];
  if (input.sortOrder !== undefined) body.sortOrder = input.sortOrder;
  if (input.active !== undefined) body.active = input.active;
  return body;
}

export async function createService(
  input: ServiceInput,
): Promise<Result<{ service: Service }>> {
  return result(async () => {
    const service = mapService(
      await runSupabaseRpc<Row>(commerceRpc.createService(serviceBody(input)), () =>
        apiPost<Row>('/services', serviceBody(input)),
      ),
    );
    recordInverse(
      `Service ${service.name} added.`,
      'deleteService',
      [service.id],
      'createService',
      [service.id],
    );
    refresh('/admin/services');
    refresh('/appointments');
    refresh('/bookings');
    return { ok: true, service };
  });
}

export async function updateService(
  id: string,
  input: Partial<ServiceInput>,
): Promise<Result<{ service: Service }>> {
  return result(async () => {
    const cur = __store.services.find((x) => x.id === id);
    const prev: Partial<ServiceInput> = cur
      ? {
          name: cur.name,
          durationMinutes: cur.durationMinutes,
          price: cur.price,
          role: cur.role,
          sortOrder: cur.sortOrder,
          active: cur.active ?? true,
        }
      : {};
    const service = mapService(
      await runSupabaseRpc<Row>(
        commerceRpc.updateService(id, serviceBody(input)),
        () => apiPatch<Row>(`/services/${id}`, serviceBody(input)),
      ),
    );
    recordInverse(
      `Service ${service.name} updated.`,
      'updateService',
      [id, prev],
      'updateService',
      [id, input],
    );
    refresh('/admin/services');
    refresh('/appointments');
    refresh('/bookings');
    return { ok: true, service };
  });
}

export async function deleteService(
  id: string,
): Promise<Result<{ service: Service }>> {
  return result(async () => {
    const service = mapService(
      await runSupabaseRpc<Row>(commerceRpc.deleteService(id), () =>
        apiDelete<Row>(`/services/${id}`),
      ),
    );
    recordInverse(
      `Service ${service.name} deactivated.`,
      'updateService',
      [id, { active: true }],
      'deleteService',
      [id],
    );
    refresh('/admin/services');
    refresh('/appointments');
    refresh('/bookings');
    return { ok: true, service };
  });
}

export async function createSupplier(
  input: SupplierInput,
): Promise<Result<{ supplier: Supplier }>> {
  return result(async () => {
    const supplier = mapSupplier(
      await runSupabaseRpc<Row>(
        commerceRpc.createSupplier(input as unknown as Row),
        () => apiPost<Row>('/suppliers', input),
      ),
    );
    recordInverse(
      `Supplier ${supplier.name} added.`,
      'deleteSupplier',
      [supplier.id],
      'createSupplier',
      [supplier.id],
    );
    refresh('/inventory');
    return { ok: true, supplier };
  });
}

export async function updateSupplier(
  id: string,
  input: Partial<SupplierInput>,
): Promise<Result<{ supplier: Supplier }>> {
  return result(async () => {
    const cur = __store.suppliers.find((x) => x.id === id);
    const prev: Partial<SupplierInput> = cur
      ? {
          name: cur.name,
          contact: cur.contact,
          phone: cur.phone,
          email: cur.email,
          productIds: [...cur.productIds],
          active: cur.active ?? true,
        }
      : {};
    const supplier = mapSupplier(
      await runSupabaseRpc<Row>(
        commerceRpc.updateSupplier(id, input as unknown as Row),
        () => apiPatch<Row>(`/suppliers/${id}`, input),
      ),
    );
    recordInverse(
      `Supplier ${supplier.name} updated.`,
      'updateSupplier',
      [id, prev],
      'updateSupplier',
      [id, input],
    );
    refresh('/inventory');
    return { ok: true, supplier };
  });
}

export async function deleteSupplier(
  id: string,
): Promise<Result<{ supplier: Supplier }>> {
  return result(async () => {
    const supplier = mapSupplier(
      await runSupabaseRpc<Row>(commerceRpc.deleteSupplier(id), () =>
        apiDelete<Row>(`/suppliers/${id}`),
      ),
    );
    recordInverse(
      `Supplier ${supplier.name} deactivated.`,
      'updateSupplier',
      [id, { active: true }],
      'deleteSupplier',
      [id],
    );
    refresh('/inventory');
    return { ok: true, supplier };
  });
}

export async function updateClient(
  id: string,
  input: { name?: string; phone?: string; email?: string; address?: string },
): Promise<Result<{ owner: Owner }>> {
  return result(async () => {
    const cur = __store.owners.find((o) => o.id === id);
    const prev = cur
      ? {
          name: cur.name,
          phone: cur.phone,
          email: cur.email ?? '',
          address: cur.address ?? '',
        }
      : {};
    const owner = mapOwner(
      await runSupabaseRpc<Row>(clinicalRpc.updateClient(id, input), () =>
        apiPatch<Row>(`/clients/${id}`, input),
      ),
    );
    recordInverse(
      `Client ${owner.name} updated.`,
      'updateClient',
      [id, prev],
      'updateClient',
      [id, input],
    );
    refresh('/clients');
    refresh('/patients');
    return { ok: true, owner };
  });
}

/** Own-profile appearance write; no undo descriptor (instant preference). */
export async function updateAppearance(
  appearance: Appearance,
): Promise<{ ok: true; appearance: Appearance }> {
  const profile = mapProfile(
    await runSupabaseRpc<Row>(adminRpc.updateAppearance(appearance), () =>
      apiPatch<Row>('/admin/settings/profile', { appearance }),
    ),
  );
  refresh('/settings');
  return { ok: true, appearance: profile.appearance };
}

/** Presence heartbeat (Supabase mode): staff_heartbeat_me() keys
 *  presence off the caller's profile; clinic_online() in the mobile
 *  app reflects it. No-op on NestJS. */
export async function staffHeartbeat(): Promise<void> {
  if (backendFlag() !== 'supabase') return;
  await runSupabaseRpc(
    { name: 'staff_heartbeat_me', args: {} },
    async () => null,
  );
}
