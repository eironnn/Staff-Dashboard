import { connection } from 'next/server';
import Link from 'next/link';

// The "Today" view renders on every request: it reads the clinic's current
// date at request time, so it opts out of instant-navigation prerendering.
export const instant = false;
import {
  APPT_STATUS_LABEL,
  ROUTE_LABEL,
  URGENCY_LABEL,
  formatDate,
  formatDateTime,
  formatTime,
  getActiveAppointments,
  getAppointments,
  getAppointmentsForDay,
  getOrdersForPickup,
  getPet,
  getService,
  getStaffMember,
  getThreads,
  getTriageQueue,
  getWaitingEntries,
  orderTotal,
  peso,
  todayISO,
  type Appointment,
} from '@/lib/data';
import { getCurrentDemoUser } from '@/lib/session';
import { ACCESS_ROLE_LABEL, can, type AccessRole } from '@/lib/access';
import { pageGate } from '@/lib/page-gate';
import { pickDoNext } from '@/lib/doNext';
import { tasksFor } from './my-work/tasks';
import { ApptStatusBadge, FadeIn, PetPhoto } from '@/components/ui';
import {
  BADGE,
  BADGE_TONE,
  BTN_PRIMARY,
  BTN_SECONDARY,
  CARD_PAD,
  HERO,
  HERO_SUB,
  HERO_TITLE,
  LINK_BTN,
  SECTION_HEAD,
  SECTION_SUB,
  SECTION_TITLE,
  SNAPSHOT,
} from '@/components/ui/html';

// Exact-HTML Today structure: .hero (+ .snapshot workspace label),
// .donext, .dayflow steps, .stats, then .grid-main with .card.pad
// stacks — Today's appointments (.appt rows) + Needs review
// (.review-card) on the left, Awaiting pickup (.order-compact) +
// Upcoming (.upcoming-item) on the right. Every number is a live
// aggregate from the store; nothing is faked to match the mock.

/** HTML hero date: "Thursday, October 16" (long weekday + month). */
function longDate(isoDay: string): string {
  return new Intl.DateTimeFormat('en-PH', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${isoDay}T12:00:00Z`));
}

/** HTML .role-scope copy per role (profiles.scope in the source file). */
const ROLE_SCOPE: Record<AccessRole, string> = {
  superAdmin:
    'Full clinic oversight above the single Admin: every operational workspace, team access (including the Admin account), settings, announcements, and analytics. Your Super Admin account is protected.',
  admin:
    'Full clinic oversight, team access, settings, announcements, analytics, and every operational workspace.',
  vet: 'Clinical decisions plus the full staff toolkit: inbox, order handoffs, inventory, reminders, grooming service tools, announcements, clinic analytics, and your own availability.',
  staffGroomer:
    'One combined operations and grooming workspace for bookings, inbox, orders, inventory, reminders, announcements, and your own availability.',
};

/** HTML review-card urgency badge: "High urgency" / "Moderate" (no
 *  suffix on moderate), dot + tone pair, outline on the urgent ring. */
function urgencyBadge(urgency: string) {
  const tone =
    urgency === 'low' ? 'green' : urgency === 'moderate' ? 'amber' : 'red';
  const label =
    urgency === 'moderate'
      ? 'Moderate'
      : `${URGENCY_LABEL[urgency as keyof typeof URGENCY_LABEL]} urgency`;
  const urgent = urgency === 'high' || urgency === 'urgent';
  return (
    <span
      className={`${BADGE} ${BADGE_TONE[tone as keyof typeof BADGE_TONE]}`}
      style={
        urgent
          ? { border: '1px solid var(--red)', background: 'transparent' }
          : undefined
      }
    >
      <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />
      {label}
    </span>
  );
}

/** .appt row: time + duration, pet tile, name/service/staff, badge. */
function apptRow(a: Appointment, showDate = false) {
  const pet = getPet(a.petId);
  const svc = getService(a.serviceId);
  const stf = getStaffMember(a.staffId);
  return (
    <div
      key={a.id}
      aria-label={`${APPT_STATUS_LABEL[a.status]}: ${pet?.name ?? svc.name}, ${svc.name}, ${formatDateTime(a.start)}, ${peso(a.price)}`}
      className="grid grid-cols-[53px_34px_minmax(0,1fr)] items-center gap-[10px] rounded-[13px] border border-[var(--line)] bg-[var(--raised,var(--surface-2))] px-3 py-[11px] min-[621px]:grid-cols-[58px_36px_minmax(0,1fr)_auto]"
    >
      <div className="text-[11px] font-[820] text-[var(--text,var(--ink))]">
        {formatTime(a.start)}
        <span className="mt-[2px] block text-[9px] font-[650] text-[var(--taupe)]">
          {showDate ? formatDate(a.start) : `${svc.durationMinutes} min`}
        </span>
      </div>
      <PetPhoto name={pet?.name ?? svc.name} photoUrl={pet?.photoUrl} size={36} radius={11} decorative />
      <div className="min-w-0">
        <strong className="block truncate text-[12px] font-[800] text-[var(--title,var(--ink))]">
          {pet ? pet.name : svc.name}
        </strong>
        <span className="mt-px block text-[11px] font-[720] text-[var(--text,var(--ink))] [overflow-wrap:anywhere]">
          {svc.name}
        </span>
        <span className="mt-[3px] block truncate text-[10px] text-[var(--muted)]">{stf.name}</span>
      </div>
      <span className="col-start-3 justify-self-start min-[621px]:col-start-auto min-[621px]:justify-self-end">
        <ApptStatusBadge status={a.status} />
      </span>
    </div>
  );
}

export default async function OverviewPage() {
  // Dynamic at request time: "today" is always the clinic's today.
  await connection();
  const denied = await pageGate('overview', 'Today is for clinic staff.');
  if (denied) return denied;
  const user = await getCurrentDemoUser();
  // Triage is hidden for Staff & Groomer (Oct 17 decision): no Do-next
  // push, no day-flow step, no stat, no Needs-review section.
  const canTriage = can(user.role, 'triageConfirm');
  const today = todayISO(new Date());
  const todays = getAppointmentsForDay(today);
  const pending = getActiveAppointments().filter((a) => a.status === 'requestPending');
  const triage = getTriageQueue();
  const newTriage = triage.filter((t) => t.reviewStatus === 'new');
  const urgentTriage = newTriage.filter((t) => t.urgency === 'urgent' || t.urgency === 'high');
  const awaitingPickup = getOrdersForPickup();
  const waiting = getWaitingEntries();
  const unreadThreads = getThreads().filter((t) => t.unread);
  const myWork = tasksFor(user.role);
  const upcoming = getAppointments()
    .filter(
      (a) =>
        ['confirmed', 'booked'].includes(a.status) &&
        a.start.slice(0, 10) > today,
    )
    .sort((a, b) => a.start.localeCompare(b.start));

  const doNext = pickDoNext({
    triage: canTriage ? triage : [],
    // Staff & Groomer decide grooming bookings only — don't push them
    // at a clinical request they cannot decide.
    bookings: getActiveAppointments().filter(
      (a) =>
        user.role !== 'staffGroomer' ||
        getService(a.serviceId).role === 'groomer',
    ),
    orders: awaitingPickup,
    threads: getThreads(),
  });
  // Display name + detail for the picked item (resolved here, not in the
  // pure picker, so pickDoNext stays store-free and unit-testable).
  const doNextTriage = doNext?.kind === 'triage' ? triage.find((t) => t.id === doNext.id) : undefined;
  const doNextBooking = doNext?.kind === 'booking' ? pending.find((a) => a.id === doNext.id) : undefined;
  const doNextOrder = doNext?.kind === 'order' ? awaitingPickup.find((o) => o.id === doNext.id) : undefined;
  const doNextThread = doNext?.kind === 'inbox' ? getThreads().find((t) => t.id === doNext.id) : undefined;
  const doNextPet =
    doNextTriage ? getPet(doNextTriage.petId) : doNextBooking ? getPet(doNextBooking.petId) : undefined;
  const doNextName =
    doNextPet?.name ?? (doNextOrder ? `Order ${doNextOrder.pickupCode}` : doNextThread?.title);
  const doNextDetail =
    doNextTriage != null
      ? `${URGENCY_LABEL[doNextTriage.urgency]} urgency · ${doNextTriage.summary}`
      : doNextBooking != null
        ? `${getService(doNextBooking.serviceId).name} · ${formatDateTime(doNextBooking.start)}`
        : doNextThread?.subtitle;
  const doNextTarget =
    doNext?.kind === 'triage'
      ? doNext.urgent
        ? 'Review urgent triage'
        : 'Review triage'
      : doNext?.kind === 'booking'
        ? 'Review booking'
        : doNext?.kind === 'order'
          ? 'Open orders'
          : 'Open inbox';

  // .dayflow steps in the HTML's order, wired to live counts. Check-in
  // counts arrivals still to arrive; step 6 is Close the day for roles
  // with billing access (Staff & Groomer get My work instead).
  const checkedInIds = new Set(waiting.map((w) => w.appointmentId));
  const toArrive = todays.filter(
    (a) =>
      (a.status === 'confirmed' || a.status === 'booked') &&
      !checkedInIds.has(a.id),
  ).length;
  const canBilling = can(user.role, 'billing');
  const flowSteps = [
    { label: 'Requests', sub: 'Confirm new bookings', href: '/bookings', count: pending.length as number | null, unit: 'waiting' },
    ...(canTriage
      ? [{ label: 'Triage', sub: 'Give a verdict', href: '/triage', count: (urgentTriage.length > 0 ? urgentTriage.length : newTriage.length) as number | null, unit: urgentTriage.length > 0 ? 'urgent' : 'new' }]
      : []),
    { label: 'Check-in', sub: 'Arrivals & waiting room', href: '/checkin', count: toArrive as number | null, unit: 'to arrive' },
    { label: 'Messages', sub: 'Reply to families', href: '/inbox', count: unreadThreads.length as number | null, unit: 'new' },
    { label: 'Pickups', sub: 'Verify codes at handoff', href: '/orders', count: awaitingPickup.length as number | null, unit: 'ready' },
    canBilling
      ? { label: 'Close the day', sub: 'Billing & reconciliation', href: '/billing', count: null as number | null, unit: '' }
      : { label: 'My work', sub: 'Your assigned actions', href: '/my-work', count: myWork.length as number | null, unit: 'open' },
  ].map((s, i) => ({ ...s, n: i + 1 }));

  return (
    <>
      {/* .hero */}
      <div className={HERO}>
        <div>
          <h1 className={HERO_TITLE}>Today</h1>
          <p className={HERO_SUB}>
            {longDate(today)} · {user.name}
          </p>
        </div>
        <span className={SNAPSHOT}>{ACCESS_ROLE_LABEL[user.role]} workspace</span>
      </div>

      {/* .role-scope */}
      <div className="-mt-[6px] mb-4 rounded-[12px] bg-[var(--blue-bg)] px-3 py-[10px] text-[10px] text-[var(--blue)]">
        <strong>{ACCESS_ROLE_LABEL[user.role]} access:</strong>{' '}
        {ROLE_SCOPE[user.role]}
      </div>

      {/* .donext */}
      <FadeIn index={0}>
        {doNext ? (
          <div
            className="mb-4 grid grid-cols-1 items-center gap-[14px] rounded-[20px] border p-[18px_20px] shadow-[var(--glass-sheen),var(--shadow)] [backdrop-filter:var(--glass-blur)] min-[621px]:grid-cols-[minmax(0,1fr)_auto]"
            style={{
              borderColor: doNext.urgent
                ? 'color-mix(in srgb, var(--red, var(--destructive)) 38%, var(--line))'
                : 'color-mix(in srgb, var(--brand) 38%, var(--line))',
              background: doNext.urgent
                ? 'linear-gradient(135deg, var(--red-bg, var(--brand-soft)), var(--card, var(--surface)) 65%)'
                : 'linear-gradient(135deg, var(--brand-soft), var(--card, var(--surface)) 65%)',
            }}
          >
            <div className="min-w-0">
              <h2 className="m-0 font-[family-name:var(--font-display)] text-[17px] font-[700] leading-[1.2] tracking-[-.018em] text-[var(--title,var(--ink))] [overflow-wrap:anywhere]">
                Do this next: {doNextName ?? doNext.kind}
              </h2>
              <p className="mb-0 mt-[5px] text-[12px] text-[var(--muted)] [overflow-wrap:anywhere]">
                {doNext.reason}
                {doNextDetail ? ` ${doNextDetail}` : ''}
              </p>
            </div>
            <div className="mt-1 flex flex-wrap gap-[7px] min-[621px]:mt-0">
              <Link
                href={doNext.href}
                aria-label={`Do this next: ${doNextName ?? doNext.kind}. ${doNext.reason}`}
                className={BTN_PRIMARY}
              >
                {doNextTarget}
              </Link>
              <Link href="/checkin" className={BTN_SECONDARY}>
                Open check-in
              </Link>
            </div>
          </div>
        ) : (
          <div className={`${CARD_PAD} mb-4`}>
            <h2 className="m-0 font-[family-name:var(--font-display)] text-[17px] font-[700] leading-[1.2] tracking-[-.018em] text-[var(--title,var(--ink))]">
              All caught up
            </h2>
            <p className="mb-0 mt-[5px] text-[12px] text-[var(--muted)]">
              {canTriage
                ? 'No triage cases, booking requests, pickups, or unread messages waiting.'
                : 'No booking requests, pickups, or unread messages waiting.'}
            </p>
          </div>
        )}
      </FadeIn>

      {/* .dayflow */}
      <FadeIn index={0}>
        <div className="mb-4 flex flex-wrap gap-2" role="list" aria-label="Your day, in order">
          {flowSteps.map((s) => (
            <Link
              key={s.href}
              href={s.href}
              role="listitem"
              aria-label={
                s.count === null
                  ? `Step ${s.n}: ${s.label}`
                  : `Step ${s.n}: ${s.label}, ${s.count} ${s.unit}`
              }
              className="flex min-h-[52px] flex-[1_1_calc(50%-8px)] items-center gap-[9px] rounded-[14px] border border-[var(--line)] bg-[var(--card,var(--surface))] px-3 py-[11px] text-left shadow-[var(--glass-sheen)] transition-[border-color,transform] duration-150 hover:border-[var(--taupe)] active:scale-[.99] min-[621px]:flex-[1_1_140px]"
            >
              <span
                aria-hidden="true"
                className="grid h-[26px] w-[26px] shrink-0 place-items-center rounded-full bg-[image:var(--grad-brand,linear-gradient(135deg,var(--brand),var(--brand-strong)))] text-[12px] font-[850] text-white"
              >
                {s.n}
              </span>
              <span className="min-w-0">
                <strong className="block text-[12px] leading-[1.2] text-[var(--title,var(--ink))]">{s.label}</strong>
                <span className="mt-px block text-[10px] text-[var(--muted)]">{s.sub}</span>
              </span>
              {s.count !== null ? (
                <span className="ml-auto whitespace-nowrap rounded-full bg-[var(--brand-soft)] px-2 py-[3px] text-[11px] font-[850] text-[var(--brand-strong)]">
                  {s.count} {s.unit}
                </span>
              ) : null}
            </Link>
          ))}
        </div>
      </FadeIn>

      {/* .stats — HTML-exact local markup (no icon; shared StatStrip
          adds one). Grid 4 cols, 2 cols <=1120px, gap 12 (8 mobile). */}
      <FadeIn index={0}>
        <div className="mb-5 grid grid-cols-2 gap-2 min-[621px]:gap-3 min-[1121px]:grid-cols-4">
          {[
            {
              label: "Today's appointments",
              value: todays.length,
              hint: 'Tap to open Appointments',
              href: '/appointments',
            },
            {
              label: 'Pending requests',
              value: pending.length,
              hint: 'Tap to confirm or decline',
              href: '/bookings',
            },
            ...(canTriage
              ? [
                  {
                    label: 'Triage queue',
                    value: newTriage.length,
                    hint: `${urgentTriage.length} high urgency · tap to review`,
                    href: '/triage',
                  },
                ]
              : []),
            {
              label: 'Awaiting pickup',
              value: awaitingPickup.length,
              hint: 'Tap to verify a pickup code',
              href: '/orders',
            },
          ].map((st) => (
            <Link
              key={st.label}
              href={st.href}
              aria-label={`${st.label}: ${st.value}`}
              className="block w-full rounded-[14px] border border-[var(--line)] bg-[linear-gradient(165deg,var(--card)_52%,color-mix(in_srgb,var(--brand-soft)_68%,var(--card)))] p-[14px] text-left shadow-[var(--glass-sheen),var(--shadow)] transition-[border-color] duration-150 [backdrop-filter:var(--glass-blur)] hover:border-[var(--taupe)] min-[621px]:rounded-[20px] min-[621px]:p-[17px]"
            >
              <span className="text-[11px] font-[720] text-[var(--muted)]">
                {st.label}
              </span>
              <strong className="mt-3 block font-[family-name:var(--font-display)] text-[25px] font-[700] leading-[1] tracking-[-.04em] text-[var(--title)] min-[621px]:text-[29px]">
                {st.value}
              </strong>
              <small className="mt-[7px] block text-[10px] text-[var(--taupe)]">
                {st.hint}
              </small>
            </Link>
          ))}
        </div>
      </FadeIn>

      {/* .grid-main — 1.45fr / minmax(300px,.78fr), 1 col <=1120px */}
      <div className="grid grid-cols-1 items-start gap-[11px] min-[621px]:gap-[17px] min-[1121px]:grid-cols-[minmax(0,1.45fr)_minmax(300px,.78fr)]">
        <div className="grid gap-[11px] min-[621px]:gap-[17px]">
          <FadeIn index={1}>
            <article className={CARD_PAD}>
              <div className={SECTION_HEAD}>
                <div>
                  <h2 className={SECTION_TITLE}>Today&rsquo;s appointments</h2>
                  <p className={SECTION_SUB}>
                    Clinic hours 9:00 AM–6:00 PM · in time order
                  </p>
                </div>
                <Link href="/appointments" className={LINK_BTN}>
                  View all
                </Link>
              </div>
              {todays.length === 0 ? (
                <p className="m-0 text-[12px] text-[var(--muted)]">Nothing scheduled today.</p>
              ) : (
                <div className="grid gap-2">{todays.map((a) => apptRow(a))}</div>
              )}
            </article>
          </FadeIn>

          {canTriage ? (
            <FadeIn index={2}>
              <article className={CARD_PAD}>
                <div className={SECTION_HEAD}>
                  <div>
                    <h2 className={SECTION_TITLE}>Needs review</h2>
                    <p className={SECTION_SUB}>Triage submissions awaiting a staff verdict</p>
                  </div>
                  <Link href="/triage" className={LINK_BTN}>
                    Open queue
                  </Link>
                </div>
                {newTriage.length === 0 ? (
                  <p className="m-0 text-[12px] text-[var(--muted)]">No triage cases awaiting review.</p>
                ) : (
                  <div className="grid gap-2">
                    {newTriage.slice(0, 3).map((t) => {
                      const pet = getPet(t.petId);
                      return (
                        <Link
                          key={t.id}
                          href="/triage"
                          aria-label={`Review triage for ${pet?.name}`}
                          className="block rounded-[14px] border border-[var(--line)] bg-[var(--raised)] p-[13px] transition-[border-color] duration-150 hover:border-[var(--taupe)]"
                        >
                          <span className="flex flex-wrap items-center gap-2">
                            <strong className="mr-auto min-w-0 font-[family-name:var(--font-display)] text-[15px] font-[700] leading-[1.25] text-[var(--title)] [overflow-wrap:anywhere]">
                              {pet?.name}
                            </strong>
                            {urgencyBadge(t.urgency)}
                            <span className="inline-flex items-center rounded-full bg-[var(--blue-bg)] px-[9px] py-[6px] text-[10px] font-[850] text-[var(--blue)]">
                              {ROUTE_LABEL[t.route]}
                            </span>
                          </span>
                          <span className="mt-2 block text-[11px] text-[var(--muted)] [overflow-wrap:anywhere]">
                            {t.summary}
                          </span>
                          <span className="mt-2 block text-[10px] text-[var(--taupe)]">
                            Submitted {formatDateTime(t.createdAt)}
                            {pet?.petCode ? ` · ${pet.petCode}` : ''}
                          </span>
                        </Link>
                      );
                    })}
                  </div>
                )}
              </article>
            </FadeIn>
          ) : null}
        </div>

        <div className="grid gap-[11px] min-[621px]:gap-[17px]">
          <FadeIn index={2}>
            <article className={CARD_PAD}>
              <div className={SECTION_HEAD}>
                <div>
                  <h2 className={SECTION_TITLE}>Awaiting pickup</h2>
                  <p className={SECTION_SUB}>Verify the customer code at handoff</p>
                </div>
                <Link href="/orders" className={LINK_BTN}>
                  All orders
                </Link>
              </div>
              {awaitingPickup.length === 0 ? (
                <p className="m-0 text-[12px] text-[var(--muted)]">No orders awaiting pickup.</p>
              ) : (
                <div>
                  {awaitingPickup.map((o, i) => (
                    <Link
                      key={o.id}
                      href="/orders"
                      aria-label={`Order ${o.id}, pickup code ${o.pickupCode}, ${peso(orderTotal(o))}`}
                      className={`grid min-h-[44px] grid-cols-[minmax(0,1fr)_auto] items-center gap-2 py-[11px] ${i < awaitingPickup.length - 1 ? 'border-b border-[var(--line)]' : 'pb-0'}`}
                    >
                      <span className="min-w-0">
                        <strong className="block truncate text-[12px] font-[700] text-[var(--title)]">
                          Order {o.id}
                        </strong>
                        <span className="mt-[2px] block text-[10px] text-[var(--muted)]">
                          {o.lines.length} {o.lines.length === 1 ? 'item' : 'items'} ·{' '}
                          {o.method} · {peso(orderTotal(o))}
                        </span>
                      </span>
                      <span className="rounded-full bg-[var(--brand-soft)] px-[9px] py-[6px] text-[10px] font-[850] tracking-[.12em] text-[var(--brand-strong)]">
                        {o.pickupCode}
                      </span>
                    </Link>
                  ))}
                </div>
              )}
            </article>
          </FadeIn>

          <FadeIn index={3}>
            <details className="overflow-hidden rounded-[20px] border border-[var(--line)] bg-[var(--card)] shadow-[var(--glass-sheen),var(--shadow)] [backdrop-filter:var(--glass-blur)]">
              <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-3 px-5 py-[17px] text-[12px] font-[820] text-[var(--title)] [&::-webkit-details-marker]:hidden">
                <span>
                  Later this week{' '}
                  <span className="mt-[2px] font-[500] text-[var(--muted)]">
                    {upcoming.length} upcoming {upcoming.length === 1 ? 'visit' : 'visits'}
                  </span>
                </span>
                <span aria-hidden="true" className="text-[18px] leading-none text-[var(--brand)]">
                  +
                </span>
              </summary>
              <div className="px-5 pb-5">
                {upcoming.length === 0 ? (
                  <p className="m-0 text-[12px] text-[var(--muted)]">No upcoming visits booked.</p>
                ) : (
                  <div className="grid grid-cols-1 gap-[9px] min-[621px]:grid-cols-2">
                    {upcoming.slice(0, 6).map((a) => {
                      const pet = getPet(a.petId);
                      const svc = getService(a.serviceId);
                      return (
                        <div
                          key={a.id}
                          className="rounded-[13px] bg-[var(--field)] p-3"
                        >
                          <span className="block text-[10px] text-[var(--muted)]">
                            {formatDate(a.start)} · {formatTime(a.start)}
                          </span>
                          <strong className="mt-[3px] block text-[12px] font-[700] text-[var(--title)] [overflow-wrap:anywhere]">
                            {pet?.name ?? svc.name} · {svc.name}
                          </strong>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </details>
          </FadeIn>
        </div>
      </div>
    </>
  );
}
