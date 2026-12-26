import {
  APPT_STATUS_LABEL,
  INVOICE_STATUS_LABEL,
  ORDER_STATUS_LABEL,
  URGENCY_LABEL,
  type AnnouncementStatus,
  type ApptStatus,
  type InvoiceStatus,
  type OrderStatus,
  type Urgency,
} from '@/lib/data';
import { BADGE, BADGE_TONE, type BadgeTone } from './html';

// StatusBadge / UrgencyBadge — exact-HTML .badge: pill, 10px/850,
// padding 6/9, 6px currentColor dot, tone = green/amber/blue/red
// surface pair. Status stays TEXT, never color alone.
function Badge({ tone, label, outline = false }: { tone: BadgeTone; label: string; outline?: boolean }) {
  return (
    <span
      className={`${BADGE} ${BADGE_TONE[tone]}`}
      style={outline ? { border: '1px solid currentColor', background: 'transparent' } : undefined}
    >
      <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />
      <span className="min-w-0 truncate">{label}</span>
    </span>
  );
}

// HTML triage: moderate = amber, high = red, urgent = red outline
// (.urgent-triage .badge.red). Low reads green.
const URGENCY_TONE: Record<Urgency, BadgeTone> = {
  low: 'green',
  moderate: 'amber',
  high: 'red',
  urgent: 'red',
};

export function UrgencyBadge({ urgency }: { urgency: Urgency }) {
  return (
    <Badge
      tone={URGENCY_TONE[urgency]}
      label={`${URGENCY_LABEL[urgency]} urgency`}
      outline={urgency === 'urgent'}
    />
  );
}

// HTML schedule: confirmed/completed = green, in-progress = blue,
// awaiting action (request / pickup) = amber, cancelled = red.
const APPT_TONE: Record<ApptStatus, BadgeTone> = {
  confirmed: 'green',
  requestPending: 'amber',
  booked: 'green',
  beingGroomed: 'blue',
  readyForPickup: 'amber',
  completed: 'green',
  cancelled: 'red',
};

export function ApptStatusBadge({ status }: { status: ApptStatus }) {
  return <Badge tone={APPT_TONE[status]} label={APPT_STATUS_LABEL[status]} />;
}

const ORDER_TONE: Record<OrderStatus, BadgeTone> = {
  pendingPayment: 'amber',
  paid: 'green',
  preparing: 'blue',
  readyForPickup: 'amber',
  pickedUp: 'green',
  cancelled: 'red',
};

export function OrderStatusBadge({ status }: { status: OrderStatus }) {
  return <Badge tone={ORDER_TONE[status]} label={ORDER_STATUS_LABEL[status]} />;
}

const ANNOUNCEMENT_TONE: Record<AnnouncementStatus, BadgeTone> = {
  draft: 'amber',
  scheduled: 'blue',
  sent: 'green',
};

const ANNOUNCEMENT_LABEL: Record<AnnouncementStatus, string> = {
  draft: 'Draft',
  scheduled: 'Scheduled',
  sent: 'Sent',
};

/** Announcement status as text + color (never color alone). */
export function AnnouncementStatusBadge({ status }: { status: AnnouncementStatus }) {
  return <Badge tone={ANNOUNCEMENT_TONE[status]} label={ANNOUNCEMENT_LABEL[status]} />;
}

const INVOICE_TONE: Record<InvoiceStatus, BadgeTone> = {
  paid: 'green',
  unpaid: 'amber',
  overdue: 'red',
};

/** Invoice status as text + color (never color alone). */
export function InvoiceStatusBadge({ status }: { status: InvoiceStatus }) {
  return <Badge tone={INVOICE_TONE[status]} label={INVOICE_STATUS_LABEL[status]} />;
}
