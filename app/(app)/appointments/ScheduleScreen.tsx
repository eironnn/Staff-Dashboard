'use client';

import { useEffect, useMemo, useState } from 'react';
import type { AccessRole } from '@/lib/access';
import {
  APPT_STATUS_LABEL,
  RECURRING_FREQUENCY_LABEL,
  WEEKDAY_LABEL,
  formatDate,
  formatDateTime,
  formatTime,
  getPet,
  getService,
  getStaffMember,
  peso,
  recurringOccurrences,
  type Appointment,
  type RecurringRule,
} from '@/lib/data';
import { confirmBooking, declineBooking, pauseRecurring, resumeRecurring } from '@/lib/actions';
import {
  ApptStatusBadge,
  Chip,
  FadeIn,
  FilterPill,
  PrimaryButton,
  SecondaryButton,
  PetPhoto,
} from '@/components/ui';
import {
  BADGE,
  BADGE_TONE,
  CARD,
  CARD_PAD,
  CONTROL,
  EMPTY_STATE,
  FIELD,
  HERO,
  HERO_SUB,
  HERO_TITLE,
  REQUEST_CARD,
  SECTION_HEAD,
  SECTION_SUB,
  SECTION_TITLE,
  SEGMENTED,
  SNAPSHOT,
  TOOLBAR,
} from '@/components/ui/html';
import { UndoToast } from '@/components/UndoToast';
import { undoBookingDecision } from '@/lib/actions';

type Filter = 'all' | 'upcoming' | 'past' | 'requests';

const ACTIVE = new Set(['confirmed', 'requestPending', 'booked', 'beingGroomed', 'readyForPickup']);

/** .schedule-row: time column, pet tile, who/service/detail, badge. */
function apptRow(a: Appointment) {
  const pet = getPet(a.petId) ?? (a.petName ? { name: a.petName, photoUrl: a.petPhotoUrl, petCode: a.petCode ?? '' } : undefined);
  const svc = a.serviceName
    ? { name: a.serviceName, durationMinutes: a.durationMinutes, role: a.serviceRole ?? 'vet' as const }
    : getService(a.serviceId);
  const stf = { name: a.staffName ?? getStaffMember(a.staffId).name };
  return (
    <div
      key={a.id}
      aria-label={`${APPT_STATUS_LABEL[a.status]}: ${pet?.name} ${svc.name}`}
      className="grid grid-cols-[53px_34px_minmax(0,1fr)] items-center gap-[14px] border-b border-[var(--line)] p-[14px] last:border-b-0 min-[621px]:grid-cols-[70px_36px_minmax(0,1fr)_auto]"
    >
      <div className="text-[11px] font-[820] text-[var(--text,var(--ink))]">
        {formatTime(a.start)}
        <span className="mt-[2px] block text-[9px] font-[650] text-[var(--taupe)]">
          {formatDate(a.start)} · {svc.durationMinutes} min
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
      <span className="col-start-3 flex flex-wrap items-center gap-1.5 justify-self-start min-[621px]:col-start-auto min-[621px]:justify-self-end">
        {a.recurringRuleId ? <Chip label="Recurring" compact icon="refresh" /> : null}
        <ApptStatusBadge status={a.status} />
      </span>
    </div>
  );
}

function RequestRow({
  a,
  canDecide,
  onDone,
}: {
  a: Appointment;
  /** Server-computed: bookings capability + service-line rule. */
  canDecide: boolean;
  onDone: (id: string, status: 'confirmed' | 'cancelled', cancelNote?: string) => void;
}) {
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pet = getPet(a.petId) ?? (a.petName ? { name: a.petName, photoUrl: a.petPhotoUrl, petCode: a.petCode ?? '' } : undefined);
  const svc = a.serviceName
    ? { name: a.serviceName, durationMinutes: a.durationMinutes, role: a.serviceRole ?? 'vet' as const }
    : getService(a.serviceId);
  const stf = { name: a.staffName ?? getStaffMember(a.staffId).name };

  async function doConfirm() {
    setBusy(true);
    setError(null);
    try {
      await confirmBooking(a.id);
      onDone(a.id, 'confirmed');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not confirm this booking.');
    } finally {
      setBusy(false);
    }
  }

  async function doDecline() {
    setBusy(true);
    setError(null);
    try {
      await declineBooking(a.id, reason.trim() || undefined);
      onDone(a.id, 'cancelled', reason.trim() || undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not decline this booking.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <article key={a.id} className={REQUEST_CARD} aria-label={`Booking request: ${pet?.name} ${svc.name}`}>
      <div className="grid grid-cols-1 items-center gap-[18px] min-[861px]:grid-cols-[minmax(170px,.7fr)_minmax(0,1.4fr)_auto]">
        <div className="flex min-w-0 items-start gap-[10px]">
          <PetPhoto name={pet?.name ?? svc.name} photoUrl={pet?.photoUrl} size={36} radius={11} decorative />
          <div className="min-w-0">
            <h3 className="m-0 text-[15px] font-[700] leading-[1.25] text-[var(--title,var(--ink))] [overflow-wrap:anywhere]">
              {pet ? pet.name : svc.name} · {svc.name}
            </h3>
            <p className="mb-0 mt-[7px] text-[11px] text-[var(--muted)]">
              Requested {formatDateTime(a.start)} · {svc.durationMinutes} min · {stf.name}
            </p>
            <span className="mt-2 flex flex-wrap gap-1.5">
              {pet ? <Chip label={pet.petCode} compact /> : null}
              <ApptStatusBadge status={a.status} />
              {a.sickPet ? (
                <span className={`${BADGE} ${BADGE_TONE.red}`}>Sick-pet request — needs staff confirmation</span>
              ) : null}
            </span>
          </div>
        </div>
        {a.triageSummary ? (
          <div className="rounded-[11px] bg-[var(--field,var(--field-bg))] px-3 py-[10px]">
            <strong className="text-[12px] text-[var(--title,var(--ink))]">Triage summary</strong>
            <p className="mb-0 mt-[7px] text-[11px] text-[var(--muted)] [overflow-wrap:anywhere]">{a.triageSummary}</p>
          </div>
        ) : (
          <div className="rounded-[11px] bg-[var(--field,var(--field-bg))] px-3 py-[10px]">
            <strong className="text-[12px] text-[var(--title,var(--ink))]">Service note</strong>
            <p className="mb-0 mt-[7px] text-[11px] text-[var(--muted)]">
              {svc.name} with {stf.name} · {peso(a.price)}
            </p>
          </div>
        )}
        <div className="flex flex-wrap gap-[7px] min-[861px]:justify-end">
          {!canDecide ? (
            <p className="m-0 text-[11px] text-[var(--muted)]">
              Clinical booking — the doctor or admin decides this one.
            </p>
          ) : declining ? null : (
            <>
              <PrimaryButton label="Confirm" compact onClick={doConfirm} disabled={busy} />
              <SecondaryButton label="Decline" compact onClick={() => setDeclining(true)} disabled={busy} />
            </>
          )}
        </div>
      </div>
      {error ? (
        <p className="mb-0 mt-3 text-[12px] font-[700] text-[var(--red,var(--destructive))]" role="alert">
          {error}
        </p>
      ) : null}
      {canDecide && declining ? (
        <div className="mt-3 flex flex-col gap-2 border-t border-[var(--line)] pt-3 min-[621px]:flex-row min-[621px]:items-end">
          <label className={`${FIELD} flex-1`}>
            Reason for declining
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Add a clear reason for the family (optional)"
              aria-label="Reason for declining this booking"
              className={CONTROL}
            />
          </label>
          <div className="flex flex-wrap gap-[7px]">
            <PrimaryButton destructive label="Decline booking" compact onClick={doDecline} disabled={busy} />
            <SecondaryButton label="Cancel" compact onClick={() => setDeclining(false)} disabled={busy} />
          </div>
        </div>
      ) : null}
    </article>
  );
}

/** '14:00' → '2:00 PM'. */
function clockLabel(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  const ap = h >= 12 ? 'PM' : 'AM';
  const hh = h % 12 === 0 ? 12 : h % 12;
  return `${hh}:${String(m).padStart(2, '0')} ${ap}`;
}

function RecurringRuleRow({
  rule,
  canDecide,
  onChanged,
  notify,
}: {
  rule: RecurringRule;
  /** Server-computed: bookings capability + service-line rule. */
  canDecide: boolean;
  onChanged: (rule: RecurringRule) => void;
  notify: (message: string, undo: () => Promise<void>) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pet = getPet(rule.petId) ?? (rule.petName ? { name: rule.petName } : undefined);
  const svc = rule.serviceName ? { name: rule.serviceName } : getService(rule.serviceId);
  const stf = { name: rule.staffName ?? getStaffMember(rule.staffId).name };
  const active = rule.status === 'active';

  async function toggle() {
    setBusy(true);
    setError(null);
    let r;
    try {
      r = active ? await pauseRecurring(rule.id) : await resumeRecurring(rule.id);
    } catch (e) {
      setBusy(false);
      setError(e instanceof Error ? e.message : 'Something went wrong.');
      return;
    }
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    onChanged(r.rule);
    if (active) {
      notify(`${rule.label} paused — no new visits will generate.`, async () => {
        const back = await resumeRecurring(rule.id);
        if (back.ok) onChanged(back.rule);
      });
    } else {
      notify(`${rule.label} resumed.`, async () => {
        const back = await pauseRecurring(rule.id);
        if (back.ok) onChanged(back.rule);
      });
    }
  }

  return (
    <div
      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-[10px] border-b border-[var(--line)] py-[10px] last:border-b-0"
      aria-label={`Recurring rule: ${rule.label} for ${pet?.name}, ${rule.status}`}
    >
      <div className="min-w-0">
        <strong className="block text-[11.5px] font-[800] text-[var(--title,var(--ink))] [overflow-wrap:anywhere]">
          {rule.label}
        </strong>
        <span className="mt-[2px] block text-[10px] text-[var(--muted)] [overflow-wrap:anywhere]">
          {WEEKDAY_LABEL[rule.weekday]}s · {clockLabel(rule.time)} · {RECURRING_FREQUENCY_LABEL[rule.frequency]} · {svc.name} · {stf.name} · {pet?.name ?? ''}
        </span>
        {error ? (
          <p className="mb-0 mt-2 text-[12px] font-[700] text-[var(--red,var(--destructive))]" role="alert">
            {error}
          </p>
        ) : null}
        {!canDecide ? (
          <p className="mb-0 mt-2 text-[11px] text-[var(--muted)]">
            Clinical schedule — the doctor or admin manages this one.
          </p>
        ) : null}
      </div>
      <span className="flex shrink-0 flex-col items-end gap-2">
        <span className={`${BADGE} ${active ? BADGE_TONE.green : BADGE_TONE.amber}`}>
          <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
          {active ? 'Active' : 'Paused'}
        </span>
        {canDecide ? (
          <SecondaryButton
            label={active ? 'Pause' : 'Resume'}
            icon={active ? 'minus' : 'refresh'}
            compact
            onClick={toggle}
            disabled={busy}
          />
        ) : null}
      </span>
    </div>
  );
}

export interface ScheduleScreenProps {
  role: AccessRole;
  /** Server-computed capability booleans (overrides included). */
  canBookings: boolean;
  canDecideClinical: boolean;
  initialAppointments: Appointment[];
  initialRules: RecurringRule[];
}

// Client screen for the schedule. Appointments and recurring rules are read
// per request on the server (see page.tsx) so cross-page mutations and
// reloads show server-fresh data; the return-value pattern keeps this
// page's own mutations (confirm / decline / pause / resume) instant.
export default function ScheduleScreen({
  canBookings,
  canDecideClinical,
  initialAppointments,
  initialRules,
}: ScheduleScreenProps) {
  const [filter, setFilter] = useState<Filter>('all');
  // Local copy of the server-fresh seed: server actions mutate the
  // server-side store and revalidate this path; local state applies the
  // change immediately so the queue responds without a round trip.
  const [items, setItems] = useState<Appointment[]>(initialAppointments);
  // Fresh server props on navigation / revalidation replace local state
  // (own mutations already match server truth via return values).
  // Render-phase adjustment (React's documented prop-change pattern):
  // an effect-based sync trips the set-state-in-effect lint rule.
  const [prevItems, setPrevItems] = useState(initialAppointments);
  if (prevItems !== initialAppointments) {
    setPrevItems(initialAppointments);
    setItems(initialAppointments);
  }
  const [decidedIds, setDecidedIds] = useState<Set<string>>(new Set());
  const [rules, setRules] = useState<RecurringRule[]>(initialRules);
  const [prevRules, setPrevRules] = useState(initialRules);
  if (prevRules !== initialRules) {
    setPrevRules(initialRules);
    setRules(initialRules);
  }
  const [toast, setToast] = useState<{ message: string; undo: () => Promise<void> } | null>(null);
  // Client-only "today" for occurrence generation — set after mount so
  // server and first client render match (no hydration mismatch, no
  // new Date() in prerender paths).
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setNow(new Date()), 0);
    return () => clearTimeout(t);
  }, []);

  const upcoming = items.filter((a) => ACTIVE.has(a.status));
  const past = items.filter((a) => !ACTIVE.has(a.status));
  const requests = items.filter((a) => a.status === 'requestPending');

  // Generated ~4-week occurrences from active rules, inline in the schedule.
  const occurrences = useMemo(() => {
    if (!now) return [];
    return rules
      .filter((r) => r.status === 'active')
      .flatMap((r) => recurringOccurrences(r, now))
      .sort((a, b) => a.start.localeCompare(b.start));
  }, [rules, now]);
  const upcomingWithRecurring = useMemo(
    () => [...upcoming, ...occurrences].sort((a, b) => a.start.localeCompare(b.start)),
    [upcoming, occurrences],
  );

  function handleDone(id: string, status: 'confirmed' | 'cancelled', cancelNote?: string) {
    setItems((prev) => prev.map((a) => (a.id === id ? { ...a, status, cancelNote } : a)));
    setDecidedIds((prev) => new Set(prev).add(id));
    // Layer 1: toast Undo returns the request to the queue (layer 2 via
    // the shell control is automatic through UndoToast registration).
    setToast({
      message: status === 'confirmed' ? 'Booking confirmed — now in the schedule.' : 'Booking declined.',
      undo: async () => {
        await undoBookingDecision(id);
        setItems((prev) =>
          prev.map((a) => (a.id === id ? { ...a, status: 'requestPending' as const, cancelNote: undefined } : a)),
        );
        setDecidedIds((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      },
    });
  }

  // Layer 3: a decided booking keeps a Bring-back button in the Past list
  // (declined) even after the toast expires.
  async function bringBackRequest(id: string) {
    try {
      await undoBookingDecision(id);
    } catch {
      /* already handled */
    }
    setItems((prev) =>
      prev.map((a) => (a.id === id ? { ...a, status: 'requestPending' as const, cancelNote: undefined } : a)),
    );
    setDecidedIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }

  function handleRuleChanged(next: RecurringRule) {
    setRules((prev) => prev.map((r) => (r.id === next.id ? next : r)));
  }

  return (
    <>
      <div className={HERO}>
        <div>
          <h1 className={HERO_TITLE}>Appointments</h1>
          <p className={HERO_SUB}>
            Start with Requests — those families are waiting for an answer. Then work through today in time order.
          </p>
        </div>
        <span className={SNAPSHOT}>{upcoming.length} upcoming · {requests.length} requests waiting</span>
      </div>
      <div className={TOOLBAR}>
        <div className={SEGMENTED} role="group" aria-label="Filter appointments">
          <FilterPill label="All" selected={filter === 'all'} onSelect={() => setFilter('all')} />
          <FilterPill label="Upcoming" selected={filter === 'upcoming'} onSelect={() => setFilter('upcoming')} />
          <FilterPill label="Past" selected={filter === 'past'} onSelect={() => setFilter('past')} />
          <FilterPill
            label={`Requests${requests.length > 0 ? ` (${requests.length})` : ''}`}
            selected={filter === 'requests'}
            onSelect={() => setFilter('requests')}
          />
        </div>
      </div>

      {filter === 'requests' ? (
        <>
          {requests.length === 0 ? (
            <div className={EMPTY_STATE}>
              <strong className="text-[var(--title,var(--ink))]">All booking requests are reviewed.</strong>
              <br />
              New appointment requests from the customer app will appear here.
            </div>
          ) : (
            <FadeIn index={0}>
              <div className="grid gap-[10px]">
                {requests.map((a) => (
                  <RequestRow
                    key={a.id}
                    a={a}
                    canDecide={
                      canBookings &&
                      (canDecideClinical || (a.serviceRole ?? getService(a.serviceId).role) === 'groomer')
                    }
                    onDone={handleDone}
                  />
                ))}
              </div>
            </FadeIn>
          )}
        </>
      ) : (
        <>
          {(filter === 'all' || filter === 'upcoming') && (
            <FadeIn index={0}>
              <article className={`${CARD} overflow-hidden`}>
                <div className="px-5 pt-5">
                  <div className={SECTION_HEAD}>
                    <div>
                      <h2 className={SECTION_TITLE}>Upcoming</h2>
                      <p className={SECTION_SUB}>Confirmed visits and generated recurring occurrences, in time order</p>
                    </div>
                  </div>
                </div>
                {upcomingWithRecurring.length === 0 ? (
                  <p className="m-0 px-5 pb-5 text-[12px] text-[var(--muted)]">No upcoming appointments.</p>
                ) : (
                  <div>{upcomingWithRecurring.map(apptRow)}</div>
                )}
              </article>
            </FadeIn>
          )}
          {(filter === 'all' || filter === 'past') && (
            <FadeIn index={1}>
              <article className={`${CARD} mt-[17px] overflow-hidden`}>
                <div className="px-5 pt-5">
                  <div className={SECTION_HEAD}>
                    <div>
                      <h2 className={SECTION_TITLE}>Past</h2>
                      <p className={SECTION_SUB}>Completed and cancelled visits</p>
                    </div>
                  </div>
                </div>
                {past.length === 0 ? (
                  <p className="m-0 px-5 pb-5 text-[12px] text-[var(--muted)]">No past appointments.</p>
                ) : (
                  <div>
                    {past.map((a) => (
                      <div key={a.id}>
                        {apptRow(a)}
                        {a.status === 'cancelled' && decidedIds.has(a.id) ? (
                          <div className="border-b border-[var(--line)] px-[14px] pb-3">
                            <SecondaryButton compact label="Bring back" onClick={() => void bringBackRequest(a.id)} />
                          </div>
                        ) : null}
                      </div>
                    ))}
                  </div>
                )}
              </article>
            </FadeIn>
          )}

          <FadeIn index={2}>
            <article className={`${CARD_PAD} mt-[17px]`}>
              <div className={SECTION_HEAD}>
                <div>
                  <h2 className={SECTION_TITLE}>Recurring appointments</h2>
                  <p className={SECTION_SUB}>
                    Standing bookings that repeat on a set cadence. Templates that auto-fill the schedule — pausing one stops its future visits. Occurrences are generated from the schedule.
                  </p>
                </div>
              </div>
              <div>
                {rules.map((r) => (
                  <RecurringRuleRow
                    key={r.id}
                    rule={r}
                    canDecide={
                      canBookings &&
                      (canDecideClinical || (r.serviceRole ?? getService(r.serviceId).role) === 'groomer')
                    }
                    onChanged={handleRuleChanged}
                    notify={(message, undo) => setToast({ message, undo })}
                  />
                ))}
              </div>
            </article>
          </FadeIn>
        </>
      )}
      {toast ? (
        <UndoToast
          message={toast.message}
          onUndo={() => {
            toast.undo();
            setToast(null);
          }}
          onDone={() => setToast(null)}
        />
      ) : null}
    </>
  );
}
