// Per-request hydration (Module 7, performance pass): fetch every
// collection the signed-in role may read in ONE GET /bootstrap request
// (the backend aggregates server-side; previously ~42 HTTP calls per
// page load) and replace the seed store's contents, so
// the existing sync getters in lib/data.ts (and every page/screen built
// on them) serve live data. Collections the role cannot read (403, e.g.
// triage/billing for Staff & Groomer) hydrate as empty — the UI gates
// those surfaces by capability anyway. Nothing is fabricated: thin
// backend seed data shows as honest empty states.
//
// SERVER-ONLY.

import { cache } from 'react';
import { apiGet } from './api';
import { backendFlag, fetchSupabaseBootstrap } from './supabase-read';
import {
  ensureSupabaseAccessToken,
  refreshSupabaseSession,
} from './supabase-auth';
import {
  __store,
  NOTIFICATION_KINDS,
  type DemoUser,
  type NotificationPrefs,
  type Service,
} from './data';
import {
  derivedService,
  mapAnnouncement,
  mapAppointment,
  mapAuditEntry,
  mapBranch,
  mapDayClose,
  mapFeedback,
  mapInvoice,
  mapLeaveRequest,
  mapNotification,
  mapOrder,
  mapOwner,
  mapPermissionOverrides,
  mapPet,
  mapProduct,
  mapProductBatch,
  mapProfile,
  mapPromoCode,
  mapPurchaseOrder,
  mapRecurringRule,
  mapRefund,
  mapReminder,
  mapService,
  mapSettings,
  mapStaffMember,
  mapSupplier,
  mapTeamMember,
  mapTemplate,
  mapThread,
  mapThreadMessage,
  mapTriageCase,
  mapWaitingEntry,
  mapWaitlistEntry,
} from './mappers';

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function getOr<T>(path: string, fallback: T): Promise<T> {
  try {
    return await apiGet<T>(path);
  } catch {
    return fallback;
  }
}

const list = (path: string) => getOr<Row[]>(path, []);

interface BootstrapPayload {
  staff: Row[];
  pets: Row[];
  petRecords: (Row | null)[];
  appointments: Row[];
  queue: Row[];
  waitlist: Row[];
  recurringRules: Row[];
  clients: Row[];
  reminders: Row[];
  triage: Row[];
  threads: Row[];
  threadDetails: (Row | null)[];
  products: Row[];
  batches: Row[];
  suppliers: Row[];
  purchaseOrders: Row[];
  orders: Row[];
  invoices: Row[];
  refunds: Row[];
  dayClose: Row | null;
  announcements: Row[];
  notifications: Row[];
  templates: Row[];
  leaveRequests: Row[];
  branches: Row[];
  feedback: { feedback: Row[] } | Row[];
  audit: { entries: Row[] } | Row[];
  settings: Row | null;
  permissions: Row | null;
  notificationPrefs: Row | null;
  profile: Row | null;
  services: Row[];
  promoCodes: Row[];
  availability: { staffId: string; days: any[] }[]; // eslint-disable-line @typescript-eslint/no-explicit-any
}

/**
 * Legacy per-collection fan-out, kept only as a fallback while an older
 * backend (without /bootstrap) is still deployed. New backends answer
 * in one request.
 */
async function fetchLegacy(): Promise<BootstrapPayload> {
  const [
    staff, pets, appointments, queue, waitlist, recurringRules, clients,
    reminders, triage, threads, products, batches, suppliers,
    purchaseOrders, orders, invoices, refunds, dayClose, announcements,
    notifications, templates, leaveRequests, branches, feedback, audit,
    settings, permissions, notificationPrefs, profile, services, promoCodes,
  ] = await Promise.all([
    list('/staff'), list('/pets'), list('/appointments'),
    list('/appointments/queue'), list('/appointments/waitlist'),
    list('/appointments/recurring-rules'), list('/clients'),
    list('/reminders'), list('/triage'), list('/inbox'), list('/products'),
    list('/products/batches'), list('/suppliers'), list('/purchase-orders'),
    list('/orders'), list('/billing/invoices'), list('/billing/refunds'),
    getOr<Row | null>('/billing/day-close', null), list('/announcements'),
    list('/notifications'), list('/message-templates'),
    list('/admin/leave-requests'), list('/admin/branches'),
    getOr<{ feedback: Row[] } | Row[]>('/admin/feedback', []),
    getOr<{ entries: Row[] } | Row[]>('/admin/audit-log?limit=200', []),
    getOr<Row | null>('/admin/settings', null),
    getOr<Row | null>('/admin/permissions', null),
    getOr<Row | null>('/notifications/prefs', null),
    getOr<Row | null>('/admin/settings/profile', null),
    list('/services'), list('/billing/promo-codes'),
  ]);
  const clinical = staff.filter((r) => r.role !== 'ADMIN' && r.role !== 'SUPER_ADMIN');
  const [petRecords, threadDetails, availability] = await Promise.all([
    Promise.all(pets.map((pet) => getOr<Row | null>(`/pets/${pet.id}/record`, null))),
    Promise.all(threads.map((t) => getOr<Row | null>(`/inbox/${t.id}`, null))),
    Promise.all(
      clinical.map(async (member) => {
        const row = await getOr<Row | null>(`/staff/${member.id}/availability`, null);
        return {
          staffId: member.id as string,
          days:
            row?.days ??
            Array.from({ length: 7 }, (_, day) => ({
              day, enabled: false, blocks: [] as { start: string; end: string }[],
            })),
        };
      }),
    ),
  ]);
  return {
    staff, pets, petRecords, appointments, queue, waitlist, recurringRules,
    clients, reminders, triage, threads, threadDetails, products, batches,
    suppliers, purchaseOrders, orders, invoices, refunds, dayClose,
    announcements, notifications, templates, leaveRequests, branches,
    feedback, audit, settings, permissions, notificationPrefs, profile,
    services, promoCodes, availability,
  };
}

/**
 * Hydrate once per request (React cache). Called from
 * getCurrentDemoUser() before any page reads the store.
 */
export const hydrateFromApi = cache(async (user: DemoUser): Promise<void> => {
  let payload: BootstrapPayload;
  if (backendFlag() === 'supabase') {
    // Phase 3/5 read path: bootstrap() RPC with a fresh access token
    // (refresh rotation when the cookie JWT is expired/near expiry).
    // No NestJS fallback anymore: after the Phase 5 login swap there
    // is no NestJS session to fall back to, and silently hydrating an
    // empty store would mask a real failure. A 401 (revoked token)
    // retries once through refresh; anything else propagates.
    const accessToken = await ensureSupabaseAccessToken();
    try {
      payload = await fetchSupabaseBootstrap<BootstrapPayload>({
        accessToken,
      });
    } catch (err) {
      const status = (err as { status?: unknown })?.status;
      if (status !== 401) throw err;
      const session = await refreshSupabaseSession();
      if (!session) throw err;
      payload = await fetchSupabaseBootstrap<BootstrapPayload>({
        accessToken: session.accessToken,
      });
    }
  } else {
    try {
      payload = await apiGet<BootstrapPayload>('/bootstrap');
    } catch {
      payload = await fetchLegacy();
    }
  }
  const {
    staff: staffRows, pets: petRows, petRecords: records,
    appointments: appointmentRows, queue: queueRows, waitlist: waitlistRows,
    recurringRules: recurringRows, clients: clientRows,
    reminders: reminderRows, triage: triageRows, threads: threadRows,
    threadDetails: details, products: productRows, batches: batchRows,
    suppliers: supplierRows, purchaseOrders: poRows, orders: orderRows,
    invoices: invoiceRows, refunds: refundRows, dayClose: dayCloseRow,
    announcements: announcementRows, notifications: notificationRows,
    templates: templateRows, leaveRequests: leaveRows, branches: branchRows,
    feedback: feedbackRes, audit: auditRes, settings: settingsRow,
    permissions: permissionsRes, notificationPrefs: prefsRow,
    profile: profileRow, services: serviceRows, promoCodes: promoRows,
    availability,
  } = payload;

  // Staff/team: backend includes the Super Admin/Admin rows. Clinical
  // staff excludes both (never assignable/bookable); the team roster
  // keeps them as protected rows so team/admin screens can show them
  // distinctly (getActiveTeamMembers excludes them from clinical pools).
  const clinical = staffRows.filter(
    (r) => r.role !== 'ADMIN' && r.role !== 'SUPER_ADMIN',
  );
  __store.staff = clinical.map(mapStaffMember);
  __store.teamMembers = staffRows.map(mapTeamMember);

  // Pets: record aggregates arrive with the bootstrap payload.
  __store.pets = petRows.map((p, i) => mapPet(records[i] ?? p));

  __store.appointments = appointmentRows.map(mapAppointment);
  __store.waitingEntries = queueRows.map(mapWaitingEntry);
  __store.waitlist = waitlistRows.map(mapWaitlistEntry);
  __store.recurringRules = recurringRows.map(mapRecurringRule);
  __store.owners = clientRows.map(mapOwner);
  __store.reminders = reminderRows.map(mapReminder);
  __store.triageQueue = triageRows.map(mapTriageCase);

  // Threads + their messages (details arrive with the payload).
  __store.threads = threadRows.map(mapThread);
  __store.threadMessages = details.flatMap((d) =>
    d ? (d.messages ?? []).map(mapThreadMessage) : [],
  );
  // Backfill lastMessage/pet display from detail when list lacked it.
  for (const d of details) {
    if (!d) continue;
    const t = __store.threads.find((x) => x.id === d.id);
    if (t) {
      const mapped = mapThread(d);
      t.lastMessage = mapped.lastMessage;
      t.petName = mapped.petName ?? t.petName;
      t.petCode = mapped.petCode ?? t.petCode;
    }
  }

  __store.products = productRows.map(mapProduct);
  __store.productBatches = batchRows.map(mapProductBatch);
  __store.suppliers = supplierRows.map(mapSupplier);
  __store.purchaseOrders = poRows.map(mapPurchaseOrder);
  __store.orders = orderRows.map(mapOrder);
  __store.invoices = invoiceRows.map(mapInvoice);
  __store.refunds = refundRows.map(mapRefund);
  __store.dayClose = mapDayClose(
    dayCloseRow && 'dayClose' in dayCloseRow
      ? (dayCloseRow.dayClose as Row | null)
      : dayCloseRow,
  );
  // Promo codes from the API (billing capability); a 403/error hydrates
  // as empty via list(), matching the capability-gated billing surface.
  __store.promoCodes = promoRows.map(mapPromoCode);

  __store.announcements = announcementRows.map(mapAnnouncement);
  __store.notifications = notificationRows.map(mapNotification);
  __store.messageTemplates = templateRows.map(mapTemplate);
  __store.leaveRequests = leaveRows.map(mapLeaveRequest);
  __store.branches = branchRows.map(mapBranch);
  __store.feedbacks = (
    Array.isArray(feedbackRes) ? feedbackRes : (feedbackRes.feedback ?? [])
  ).map(mapFeedback);
  __store.auditLog = (
    Array.isArray(auditRes) ? auditRes : (auditRes.entries ?? [])
  ).map(mapAuditEntry);

  if (settingsRow) {
    const mapped = mapSettings(settingsRow);
    __store.settings.notifications = mapped.notifications;
    __store.settings.clinic = mapped.clinic;
    __store.settings.booking = mapped.booking;
    __store.settings.appearance = mapped.appearance;
  }
  __store.permissionOverrides = mapPermissionOverrides(permissionsRes);

  // Notification prefs are per-user on the backend; the frontend store
  // keys them by role — fill the signed-in role's slot.
  if (prefsRow) {
    const prefs = {} as NotificationPrefs[typeof user.role];
    for (const kind of NOTIFICATION_KINDS) {
      prefs[kind] = prefsRow[kind] !== false;
    }
    __store.notificationPrefs[user.role] = prefs;
  }
  if (profileRow) {
    __store.userProfiles[user.role] = mapProfile(profileRow);
  }

  // Availability arrives with the payload (empty week when unset).
  __store.availability.splice(0, __store.availability.length, ...availability);

  // Services catalog from the API when it returns rows. On fetch error
  // or an empty catalog, fall back to the seed catalog (ids sv1–sv7) so
  // the UI never renders with no services — a deliberate resilience
  // fallback, not fabricated data: prices/names match the seeded
  // catalog. Either way, merge derived entries for any unknown service
  // id seen on appointments/rules (historical snapshots).
  const catalog =
    serviceRows.length > 0 ? serviceRows.map(mapService) : __store.services;
  const known = new Map<string, Service>(catalog.map((s) => [s.id, s]));
  for (const a of appointmentRows) {
    if (!known.has(a.serviceId)) {
      known.set(
        a.serviceId,
        derivedService(
          a.serviceId,
          a.serviceName,
          a.serviceKind,
          a.durationMinutes,
          a.price,
        ),
      );
    }
  }
  for (const r of recurringRows) {
    if (!known.has(r.serviceId)) {
      known.set(
        r.serviceId,
        derivedService(r.serviceId, r.serviceName, r.serviceKind, 30, 0),
      );
    }
  }
  __store.services = [...known.values()];

  __store.currentUser = user;
});
