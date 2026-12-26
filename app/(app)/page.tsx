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
import { ACCESS_ROLE_LABEL, can } from '@/lib/access';
import { pageGate } from '@/lib/page-gate';
import { pickDoNext } from '@/lib/doNext';
import { tasksFor } from './my-work/tasks';
import {
  ApptStatusBadge,
  FadeIn,
  StatStrip,
  UrgencyBadge,
  PetPhoto,
} from '@/components/ui';
import {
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
          {svc.name} · {peso(a.price)}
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
        a.start.slice(0, 10) >= today,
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
      ? 'Review triage'
      : doNext?.kind === 'booking'
        ? 'Review booking'
        : doNext?.kind === 'order'
          ? 'Open orders'
          : 'Open inbox';

  // .dayflow steps in the HTML's order, wired to live counts.
  const flowSteps = [
    { label: 'Requests', sub: 'Confirm new bookings', href: '/bookings', count: pending.length, unit: 'waiting' },
    ...(canTriage
      ? [{ label: 'Triage', sub: 'Give a verdict', href: '/triage', count: urgentTriage.length > 0 ? urgentTriage.length : newTriage.length, unit: urgentTriage.length > 0 ? 'urgent' : 'new' }]
      : []),
    { label: 'Check-in', sub: 'Arrivals & waiting room', href: '/checkin', count: waiting.length, unit: 'waiting' },
    { label: 'Messages', sub: 'Reply to families', href: '/inbox', count: unreadThreads.length, unit: 'new' },
    { label: 'Pickups', sub: 'Verify codes at handoff', href: '/orders', count: awaitingPickup.length, unit: 'ready' },
    { label: 'My work', sub: 'Your assigned actions', href: '/my-work', count: myWork.length, unit: 'open' },
  ].map((s, i) => ({ ...s, n: i + 1 }));

  return (
    <>
      {/* .hero */}
      <div className={HERO}>
        <div>
          <h1 className={HERO_TITLE}>Today</h1>
          <p className={HERO_SUB}>
            {formatDate(today)} · CarePaws Veterinary Clinic
          </p>
        </div>
        <span className={SNAPSHOT}>{ACCESS_ROLE_LABEL[user.role]} workspace</span>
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
                {doNext.urgent ? 'Urgent — do this next' : 'Do this next'}: {doNextName ?? doNext.kind}
                {doNextTriage ? ` · ${URGENCY_LABEL[doNextTriage.urgency]} urgency` : ''}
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
              aria-label={`Step ${s.n}: ${s.label}, ${s.count} ${s.unit}`}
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
              <span className="ml-auto whitespace-nowrap rounded-full bg-[var(--brand-soft)] px-2 py-[3px] text-[11px] font-[850] text-[var(--brand-strong)]">
                {s.count} {s.unit}
              </span>
            </Link>
          ))}
        </div>
      </FadeIn>

      {/* .stats */}
      <FadeIn index={0}>
        <StatStrip
          stats={[
            { icon: 'calendar', value: String(todays.length), label: "Today's appointments", href: '/appointments', hint: 'Tap to open Appointments' },
            { icon: 'clock', value: String(pending.length), label: 'Pending requests', href: '/bookings', hint: 'Tap to confirm or decline' },
            ...(canTriage
              ? [{ icon: 'alert' as const, value: String(newTriage.length), label: 'Triage queue', href: '/triage', hint: `${urgentTriage.length} high urgency · tap to review` }]
              : []),
            { icon: 'bag', value: String(awaitingPickup.length), label: 'Awaiting pickup', href: '/orders', hint: 'Tap to verify a pickup code' },
          ]}
        />
      </FadeIn>

      {/* .grid-main */}
      <div className="grid grid-cols-1 items-start gap-[11px] min-[901px]:grid-cols-[minmax(0,1.45fr)_minmax(300px,.78fr)] min-[901px]:gap-[17px]">
        <div className="grid gap-[11px] min-[901px]:gap-[17px]">
          <FadeIn index={1}>
            <article className={CARD_PAD}>
              <div className={SECTION_HEAD}>
                <div>
                  <h2 className={SECTION_TITLE}>Today&rsquo;s schedule</h2>
                  <p className={SECTION_SUB}>In time order · {todays.length} today</p>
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
                    Review all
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
                          className="block rounded-[14px] border border-[var(--line)] bg-[var(--raised,var(--surface-2))] p-[13px] transition-[border-color,transform] duration-150 hover:border-[var(--taupe)] active:scale-[.99]"
                        >
                          <span className="flex flex-wrap items-center gap-2">
                            <span className="mr-auto flex min-w-0 items-center gap-[10px]">
                              <PetPhoto name={pet?.name ?? 'Pet'} photoUrl={pet?.photoUrl} size={36} radius={11} decorative />
                              <strong className="min-w-0 text-[13px] font-[800] text-[var(--title,var(--ink))] [overflow-wrap:anywhere]">
                                {pet?.name} <span className="font-[650] text-[var(--taupe)]">· {pet?.petCode}</span>
                              </strong>
                            </span>
                            <UrgencyBadge urgency={t.urgency} />
                            <span className="inline-flex items-center rounded-full bg-[var(--blue-bg,var(--brand-softer))] px-[9px] py-[6px] text-[10px] font-[850] text-[var(--blue,var(--brand-strong))]">
                              {ROUTE_LABEL[t.route]}
                            </span>
                          </span>
                          <span className="mt-2 block text-[11px] text-[var(--muted)] [overflow-wrap:anywhere]">
                            {t.summary}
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

        <div className="grid gap-[11px] min-[901px]:gap-[17px]">
          <FadeIn index={2}>
            <article className={CARD_PAD}>
              <div className={SECTION_HEAD}>
                <div>
                  <h2 className={SECTION_TITLE}>Awaiting pickup</h2>
                  <p className={SECTION_SUB}>Verify the customer code at handoff</p>
                </div>
                <Link href="/orders" className={LINK_BTN}>
                  View all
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
                      aria-label={`Order ${o.pickupCode}, ${peso(orderTotal(o))}`}
                      className={`grid min-h-[44px] grid-cols-[minmax(0,1fr)_auto] items-center gap-2 py-[11px] transition-transform duration-150 active:scale-[.99] ${i < awaitingPickup.length - 1 ? 'border-b border-[var(--line)]' : 'pb-0'}`}
                    >
                      <span className="min-w-0">
                        <strong className="block truncate text-[12px] font-[800] text-[var(--title,var(--ink))]">
                          Pickup {o.pickupCode}
                        </strong>
                        <span className="mt-[2px] block text-[10px] text-[var(--muted)]">
                          {o.lines.length} items · {o.method}
                        </span>
                      </span>
                      <span className="rounded-full bg-[var(--brand-soft)] px-[9px] py-[6px] text-[10px] font-[850] tracking-[.12em] text-[var(--brand-strong)]">
                        {peso(orderTotal(o))}
                      </span>
                    </Link>
                  ))}
                </div>
              )}
            </article>
          </FadeIn>

          <FadeIn index={3}>
            <article className={CARD_PAD}>
              <div className={SECTION_HEAD}>
                <div>
                  <h2 className={SECTION_TITLE}>Upcoming</h2>
                  <p className={SECTION_SUB}>{upcoming.length} upcoming visits</p>
                </div>
                <Link href="/appointments" className={LINK_BTN}>
                  View all
                </Link>
              </div>
              {upcoming.length === 0 ? (
                <p className="m-0 text-[12px] text-[var(--muted)]">No upcoming visits booked.</p>
              ) : (
                <div className="grid gap-2">
                  {upcoming.slice(0, 3).map((a) => apptRow(a, true))}
                </div>
              )}
            </article>
          </FadeIn>
        </div>
      </div>
    </>
  );
}
