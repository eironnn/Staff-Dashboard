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

// StatusBadge / UrgencyBadge — status as TEXT, never color alone.
// Urgency pairs a text label with a colored border; the label carries meaning.
const URGENCY_STYLE: Record<Urgency, { border: string; color: string }> = {
  low: { border: 'var(--taupe)', color: 'var(--text-secondary)' },
  moderate: { border: 'var(--amber)', color: 'var(--espresso)' },
  high: { border: 'var(--terracotta)', color: 'var(--terracotta-deep)' },
  urgent: { border: 'var(--destructive)', color: 'var(--destructive)' },
};

export function UrgencyBadge({ urgency }: { urgency: Urgency }) {
  const s = URGENCY_STYLE[urgency];
  return (
    <span
      className="inline-flex max-w-full items-center rounded-full border-2 text-center leading-tight bg-[var(--card)] px-3 py-1 text-[13px] font-semibold"
      style={{ borderColor: s.border, color: s.color }}
    >
      {URGENCY_LABEL[urgency]} urgency
    </span>
  );
}

const APPT_TONE: Record<ApptStatus, string> = {
  confirmed: 'var(--espresso)',
  requestPending: 'var(--terracotta-deep)',
  booked: 'var(--espresso)',
  beingGroomed: 'var(--espresso)',
  readyForPickup: 'var(--terracotta-deep)',
  completed: 'var(--text-secondary)',
  cancelled: 'var(--destructive)',
};

export function ApptStatusBadge({ status }: { status: ApptStatus }) {
  return (
    <span className="text-right text-[15px] font-semibold leading-tight" style={{ color: APPT_TONE[status] }}>
      {APPT_STATUS_LABEL[status]}
    </span>
  );
}

const ORDER_TONE: Record<OrderStatus, string> = {
  pendingPayment: 'var(--terracotta-deep)',
  paid: 'var(--espresso)',
  preparing: 'var(--terracotta-deep)',
  readyForPickup: 'var(--terracotta-deep)',
  pickedUp: 'var(--text-secondary)',
  cancelled: 'var(--destructive)',
};

export function OrderStatusBadge({ status }: { status: OrderStatus }) {
  return (
    <span className="text-right text-[15px] font-semibold leading-tight" style={{ color: ORDER_TONE[status] }}>
      {ORDER_STATUS_LABEL[status]}
    </span>
  );
}

const ANNOUNCEMENT_TONE: Record<AnnouncementStatus, string> = {
  draft: 'var(--text-secondary)',
  scheduled: 'var(--terracotta-deep)',
  sent: 'var(--espresso)',
};

const ANNOUNCEMENT_LABEL: Record<AnnouncementStatus, string> = {
  draft: 'Draft',
  scheduled: 'Scheduled',
  sent: 'Sent',
};

/** Announcement status as text + color (never color alone). */
export function AnnouncementStatusBadge({ status }: { status: AnnouncementStatus }) {
  return (
    <span
      className="inline-flex shrink-0 items-center rounded-full px-3 py-1 text-[13px] font-semibold"
      style={{ color: ANNOUNCEMENT_TONE[status], border: `1.5px solid ${ANNOUNCEMENT_TONE[status]}` }}
    >
      {ANNOUNCEMENT_LABEL[status]}
    </span>
  );
}

const INVOICE_TONE: Record<InvoiceStatus, string> = {
  paid: 'var(--espresso)',
  unpaid: 'var(--terracotta-deep)',
  overdue: 'var(--destructive)',
};

/** Invoice status as text + color (never color alone). */
export function InvoiceStatusBadge({ status }: { status: InvoiceStatus }) {
  return (
    <span
      className="inline-flex shrink-0 items-center rounded-full px-3 py-1 text-[13px] font-semibold"
      style={{ color: INVOICE_TONE[status], border: `1.5px solid ${INVOICE_TONE[status]}` }}
    >
      {INVOICE_STATUS_LABEL[status]}
    </span>
  );
}
