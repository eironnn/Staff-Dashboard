import { can, type AccessRole } from '@/lib/access';
import {
  formatDateTime,
  getActiveAppointments,
  getAnnouncements,
  getOrdersForPickup,
  getPet,
  getService,
  getTeamMembers,
  getThreads,
  getTriageQueue,
  orderTotal,
  ORDER_STATUS_LABEL,
  peso,
  URGENCY_LABEL,
} from '@/lib/data';
import type { IconName } from '@/components/ui/icons';

// My Work task derivation (Phase H) — role-aware task list derived from the
// seed data. Server-safe: called per request from page.tsx so the queue
// reflects mutations made on other pages (booking decisions, triage verdicts,
// order advances, thread reads). Super Admin/Admin: approvals + team
// tasks; vet:
// triage/booking/inbox; staffGroomer: orders/inbox/grooming bookings.

export interface Task {
  id: string;
  icon: IconName;
  title: string;
  subtitle: string;
  href: string;
  statusLabel: string;
  statusColor: string;
}

const NEEDS_ACTION = { label: 'Action needed', color: 'var(--brand-strong)' };
const WAITING = { label: 'Waiting', color: 'var(--taupe)' };
const SCHEDULED = { label: 'Scheduled', color: 'var(--blue, var(--brand-strong))' };

function bookingTasks(role: AccessRole): Task[] {
  if (!can(role, 'bookings')) return [];
  const pending = getActiveAppointments().filter((a) => a.status === 'requestPending');
  return pending
    .filter((a) =>
      role === 'staffGroomer' ? getService(a.serviceId).role === 'groomer' : true,
    )
    .map((a) => {
      const pet = getPet(a.petId);
      const svc = getService(a.serviceId);
      return {
        id: `booking-${a.id}`,
        icon: 'clipboard' as IconName,
        title: `Decide booking: ${pet ? pet.name : svc.name}`,
        subtitle: `${svc.name} · ${formatDateTime(a.start)}`,
        href: '/bookings',
        statusLabel: NEEDS_ACTION.label,
        statusColor: NEEDS_ACTION.color,
      };
    });
}

function inboxTasks(role: AccessRole): Task[] {
  if (!can(role, 'inbox')) return [];
  return getThreads()
    .filter((t) => t.unread)
    .map((t) => ({
      id: `inbox-${t.id}`,
      icon: 'chat' as IconName,
      title: `Unread message: ${t.title}`,
      subtitle: t.subtitle,
      href: `/inbox/${t.id}`,
      statusLabel: NEEDS_ACTION.label,
      statusColor: NEEDS_ACTION.color,
    }));
}

export function tasksFor(role: AccessRole): Task[] {
  if (role === 'admin' || role === 'superAdmin') {
    const invites = getTeamMembers()
      .filter((m) => m.status === 'invited')
      .map((m) => ({
        id: `invite-${m.id}`,
        icon: 'person' as IconName,
        title: `Invite pending: ${m.name}`,
        subtitle: m.invitedAt ? `Invited ${formatDateTime(m.invitedAt)}` : 'Invite sent',
        href: '/admin/team',
        statusLabel: WAITING.label,
        statusColor: WAITING.color,
      }));
    const scheduled = getAnnouncements()
      .filter((a) => a.status === 'scheduled' && a.scheduledFor)
      .map((a) => ({
        id: `an-${a.id}`,
        icon: 'send' as IconName,
        title: `Announcement scheduled: ${a.title}`,
        subtitle: `Goes out ${formatDateTime(a.scheduledFor as string)}`,
        href: '/announcements',
        statusLabel: SCHEDULED.label,
        statusColor: SCHEDULED.color,
      }));
    return [...invites, ...bookingTasks(role), ...scheduled];
  }
  if (role === 'vet') {
    const triage = getTriageQueue()
      .filter((t) => t.reviewStatus === 'new')
      .map((t) => {
        const pet = getPet(t.petId);
        return {
          id: `triage-${t.id}`,
          icon: 'alert' as IconName,
          title: `Review triage: ${pet ? pet.name : 'case'}`,
          subtitle: `${URGENCY_LABEL[t.urgency]} urgency · ${t.summary}`,
          href: '/triage',
          statusLabel: NEEDS_ACTION.label,
          statusColor: NEEDS_ACTION.color,
        };
      });
    return [...(can(role, 'triageConfirm') ? triage : []), ...bookingTasks(role), ...inboxTasks(role)];
  }
  // staffGroomer: orders, inbox, and their own grooming bookings.
  const orders = (can(role, 'ordersAdvance') ? getOrdersForPickup() : []).map((o) => ({
    id: `order-${o.id}`,
    icon: 'bag' as IconName,
    title: `Order ${o.pickupCode}`,
    subtitle: `${ORDER_STATUS_LABEL[o.status]} · ${peso(orderTotal(o))}`,
    href: '/orders',
    statusLabel: NEEDS_ACTION.label,
    statusColor: NEEDS_ACTION.color,
  }));
  return [...orders, ...inboxTasks(role), ...bookingTasks(role)];
}

