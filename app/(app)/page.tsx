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
import { can } from '@/lib/access';
import { pageGate } from '@/lib/page-gate';
import { pickDoNext } from '@/lib/doNext';
import { tasksFor } from './my-work/tasks';
import {
  ApptStatusBadge,
  Chip,
  DataRow,
  FadeIn,
  RowList,
  SectionHeader,
  SoftCard,
  StatStrip,
  UrgencyBadge,
  PetPhoto,
} from '@/components/ui';

function apptRow(a: Appointment) {
  const pet = getPet(a.petId);
  const svc = getService(a.serviceId);
  const stf = getStaffMember(a.staffId);
  return (
    <DataRow
      key={a.id}
      leading={<PetPhoto name={pet?.name ?? svc.name} photoUrl={pet?.photoUrl} decorative />}
      title={pet ? pet.name : svc.name}
      subtitle={`${svc.name} · ${formatDateTime(a.start)} · ${stf.name}`}
      label={`${APPT_STATUS_LABEL[a.status]}: ${pet?.name} ${svc.name}`}
      trailing={
        <span className="flex shrink-0 flex-col items-end gap-1">
          <span className="t-headline">{peso(a.price)}</span>
          <ApptStatusBadge status={a.status} />
        </span>
      }
    />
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

  const flowSteps = [
    { label: 'Appointments', href: '/appointments', count: todays.length, unit: 'today' },
    { label: 'Check-in', href: '/checkin', count: waiting.length, unit: 'waiting' },
    ...(canTriage
      ? [{ label: 'Triage', href: '/triage', count: newTriage.length, unit: 'new' }]
      : []),
    { label: 'Inbox', href: '/inbox', count: unreadThreads.length, unit: 'unread' },
    { label: 'Orders', href: '/orders', count: awaitingPickup.length, unit: 'awaiting pickup' },
    { label: 'My work', href: '/my-work', count: myWork.length, unit: 'open' },
  ].map((s, i) => ({ ...s, n: i + 1 }));

  return (
    <>
      <h1 className="t-large-title pt-6">Today</h1>
      <p className="t-body pb-4" style={{ color: 'var(--ink-soft)' }}>
        {formatDate(today)} · CarePaws Veterinary Clinic
      </p>

      <FadeIn index={0}>
        {doNext ? (
          <Link
            href={doNext.href}
            aria-label={`Do this next: ${doNextName ?? doNext.kind}. ${doNext.reason}`}
            className="pressable block"
          >
            <SoftCard
              className=""
            >
              <div
                className="flex flex-col gap-1"
                style={
                  doNext.urgent
                    ? { borderLeft: '4px solid var(--destructive)', paddingLeft: 12, marginLeft: -4 }
                    : undefined
                }
              >
                <p
                  className="t-footnote-emph uppercase tracking-wide"
                  style={{ color: doNext.urgent ? 'var(--destructive)' : 'var(--terracotta-deep)' }}
                >
                  {doNext.urgent ? 'Urgent — do this next' : 'Do this next'}
                </p>
                <p className="t-headline">
                  {doNextName ?? doNext.kind}
                  {doNextTriage ? (
                    <span className="t-footnote"> · {URGENCY_LABEL[doNextTriage.urgency]} urgency</span>
                  ) : null}
                </p>
                <p className="t-body">{doNext.reason}</p>
                {doNextDetail ? (
                  <p className="t-footnote" style={{ color: 'var(--ink-soft)' }}>
                    {doNextDetail}
                  </p>
                ) : null}
                <p className="t-footnote font-semibold" style={{ color: 'var(--terracotta-text)' }}>
                  Open {doNext.kind === 'triage' ? 'Triage' : doNext.kind === 'booking' ? 'Bookings' : doNext.kind === 'order' ? 'Orders' : 'Inbox'} →
                </p>
              </div>
            </SoftCard>
          </Link>
        ) : (
          <SoftCard>
            <p className="t-headline">All caught up</p>
            <p className="t-body" style={{ color: 'var(--ink-soft)' }}>
              {canTriage
                ? 'No triage cases, booking requests, pickups, or unread messages waiting.'
                : 'No booking requests, pickups, or unread messages waiting.'}
            </p>
          </SoftCard>
        )}
      </FadeIn>

      <SectionHeader title="Day flow" actionLabel="My work" actionHref="/my-work" />
      <FadeIn index={0}>
        <div className="flex flex-col gap-2">
          {flowSteps.map((s) => (
            <Link
              key={s.href}
              href={s.href}
              aria-label={`Step ${s.n}: ${s.label}, ${s.count} ${s.unit}`}
              className="pressable"
            >
              <SoftCard className="">
                <div className="flex items-center gap-3">
                  <span
                    className="brand-fill flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[14px] font-bold"
                    aria-hidden="true"
                  >
                    {s.n}
                  </span>
                  <span className="t-headline flex-1">{s.label}</span>
                  <span className="t-footnote-emph shrink-0">
                    {s.count} {s.unit}
                  </span>
                </div>
              </SoftCard>
            </Link>
          ))}
        </div>
      </FadeIn>

      <FadeIn index={0}>
        <StatStrip
          stats={[
            { icon: 'calendar', value: String(todays.length), label: "Today's appointments", href: '/appointments' },
            { icon: 'clock', value: String(pending.length), label: 'Pending requests', href: '/bookings' },
            ...(canTriage
              ? [{ icon: 'alert' as const, value: String(newTriage.length), label: 'Triage queue', href: '/triage' }]
              : []),
            { icon: 'bag', value: String(awaitingPickup.length), label: 'Orders awaiting pickup', href: '/orders' },
          ]}
        />
      </FadeIn>

      <SectionHeader title="Today's schedule" actionLabel="View all" actionHref="/appointments" />
      {todays.length === 0 ? (
        <p className="t-body pt-1" style={{ color: 'var(--ink-soft)' }}>
          Nothing scheduled today.
        </p>
      ) : (
        <FadeIn index={1}>
          <RowList>{todays.map((a) => apptRow(a))}</RowList>
        </FadeIn>
      )}

      {canTriage ? (
        <>
      <SectionHeader title="Needs review" actionLabel="Review all" actionHref="/triage" />
      <div className="flex flex-col gap-3">
        {newTriage.slice(0, 2).map((t, i) => {
          const pet = getPet(t.petId);
          return (
            <FadeIn key={t.id} index={i}>
              <Link href="/triage" aria-label={`Review triage for ${pet?.name}`}>
                <SoftCard className="pressable">
                  <div className="flex flex-wrap items-center gap-2">
                    <UrgencyBadge urgency={t.urgency} />
                    <Chip label={ROUTE_LABEL[t.route]} compact />
                  </div>
                  <div className="mt-2 flex items-center gap-3">
                    <PetPhoto name={pet?.name ?? 'Pet'} photoUrl={pet?.photoUrl} decorative />
                    <p className="t-headline">
                      {pet?.name} <span className="t-footnote">· {pet?.petCode}</span>
                    </p>
                  </div>
                  <p className="t-footnote mt-1">{t.summary}</p>
                </SoftCard>
              </Link>
            </FadeIn>
          );
        })}
      </div>
        </>
      ) : null}

      <SectionHeader title="Awaiting pickup" actionLabel="View all" actionHref="/orders" />
      <FadeIn index={2}>
        <RowList>
          {awaitingPickup.map((o) => (
            <DataRow
              key={o.id}
              icon="bag"
              title={`Pickup ${o.pickupCode}`}
              subtitle={`${o.lines.length} items · ${o.method}`}
              trailing={<span className="t-headline shrink-0">{peso(orderTotal(o))}</span>}
              href="/orders"
              label={`Order ${o.pickupCode}, ${peso(orderTotal(o))}`}
            />
          ))}
        </RowList>
      </FadeIn>

      <SectionHeader title="Upcoming" actionLabel="View all" actionHref="/appointments" />
      <FadeIn index={3}>
        <RowList>{upcoming.slice(0, 3).map((a) => apptRow(a))}</RowList>
      </FadeIn>
    </>
  );
}
