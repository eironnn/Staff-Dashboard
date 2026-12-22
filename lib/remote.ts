// Per-request hydration (Module 7): fetch every collection the signed-in
// role may read from the API and replace the seed store's contents, so
// the existing sync getters in lib/data.ts (and every page/screen built
// on them) serve live data. Collections the role cannot read (403, e.g.
// triage/billing for Staff & Groomer) hydrate as empty — the UI gates
// those surfaces by capability anyway. Nothing is fabricated: thin
// backend seed data shows as honest empty states.
//
// SERVER-ONLY.

import { cache } from 'react';
import { apiGet } from './api';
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

/**
 * Hydrate once per request (React cache). Called from
 * getCurrentDemoUser() before any page reads the store.
 */
export const hydrateFromApi = cache(async (user: DemoUser): Promise<void> => {
  const [
    staffRows,
    petRows,
    appointmentRows,
    queueRows,
    waitlistRows,
    recurringRows,
    clientRows,
    reminderRows,
    triageRows,
    threadRows,
    productRows,
    batchRows,
    supplierRows,
    poRows,
    orderRows,
    invoiceRows,
    refundRows,
    dayCloseRow,
    announcementRows,
    notificationRows,
    templateRows,
    leaveRows,
    branchRows,
    feedbackRes,
    auditRes,
    settingsRow,
    permissionsRes,
    prefsRow,
    profileRow,
    serviceRows,
    promoRows,
  ] = await Promise.all([
    list('/staff'),
    list('/pets'),
    list('/appointments'),
    list('/appointments/queue'),
    list('/appointments/waitlist'),
    list('/appointments/recurring-rules'),
    list('/clients'),
    list('/reminders'),
    list('/triage'),
    list('/inbox'),
    list('/products'),
    list('/products/batches'),
    list('/suppliers'),
    list('/purchase-orders'),
    list('/orders'),
    list('/billing/invoices'),
    list('/billing/refunds'),
    getOr<Row | null>('/billing/day-close', null),
    list('/announcements'),
    list('/notifications'),
    list('/message-templates'),
    list('/admin/leave-requests'),
    list('/admin/branches'),
    getOr<{ feedback: Row[] } | Row[]>('/admin/feedback', []),
    getOr<{ entries: Row[] } | Row[]>('/admin/audit-log?limit=200', []),
    getOr<Row | null>('/admin/settings', null),
    getOr<Row | null>('/admin/permissions', null),
    getOr<Row | null>('/notifications/prefs', null),
    getOr<Row | null>('/admin/settings/profile', null),
    list('/services'),
    list('/billing/promo-codes'),
  ]);

  // Staff/team: backend includes the admin row; frontend excludes it.
  const clinical = staffRows.filter((r) => r.role !== 'ADMIN');
  __store.staff = clinical.map(mapStaffMember);
  __store.teamMembers = clinical.map(mapTeamMember);

  // Pets: list rows are scalars; fetch each record aggregate for the
  // medical sub-records (N+1, small clinic scale; documented gap).
  const records = await Promise.all(
    petRows.map((p) => getOr<Row | null>(`/pets/${p.id}/record`, null)),
  );
  __store.pets = petRows.map((p, i) => mapPet(records[i] ?? p));

  __store.appointments = appointmentRows.map(mapAppointment);
  __store.waitingEntries = queueRows.map(mapWaitingEntry);
  __store.waitlist = waitlistRows.map(mapWaitlistEntry);
  __store.recurringRules = recurringRows.map(mapRecurringRule);
  __store.owners = clientRows.map(mapOwner);
  __store.reminders = reminderRows.map(mapReminder);
  __store.triageQueue = triageRows.map(mapTriageCase);

  // Threads + their messages (detail per thread; inbox is small).
  __store.threads = threadRows.map(mapThread);
  const details = await Promise.all(
    threadRows.map((t) => getOr<Row | null>(`/inbox/${t.id}`, null)),
  );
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

  // Availability: one call per staff member; 404 -> empty week.
  const availability = await Promise.all(
    clinical.map(async (s) => {
      const row = await getOr<Row | null>(`/staff/${s.id}/availability`, null);
      return {
        staffId: s.id as string,
        days:
          row?.days ??
          Array.from({ length: 7 }, (_, day) => ({
            day,
            enabled: false,
            blocks: [] as { start: string; end: string }[],
          })),
      };
    }),
  );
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
