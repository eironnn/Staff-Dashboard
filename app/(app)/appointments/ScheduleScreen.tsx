'use client';

import { useEffect, useMemo, useState } from 'react';
import type { AccessRole } from '@/lib/access';
import {
  APPT_STATUS_LABEL,
  RECURRING_FREQUENCY_LABEL,
  WEEKDAY_LABEL,
  formatDateTime,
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
  DataRow,
  FadeIn,
  FilterPill,
  PrimaryButton,
  RowList,
  SecondaryButton,
  SectionHeader,
  PetPhoto,
} from '@/components/ui';
import { UndoToast } from '@/components/UndoToast';
import { undoBookingDecision } from '@/lib/actions';

type Filter = 'all' | 'upcoming' | 'past' | 'requests';

const ACTIVE = new Set(['confirmed', 'requestPending', 'booked', 'beingGroomed', 'readyForPickup']);

function apptRow(a: Appointment) {
  const pet = getPet(a.petId) ?? (a.petName ? { name: a.petName, photoUrl: a.petPhotoUrl, petCode: a.petCode ?? '' } : undefined);
  const svc = a.serviceName
    ? { name: a.serviceName, durationMinutes: a.durationMinutes, role: a.serviceRole ?? 'vet' as const }
    : getService(a.serviceId);
  const stf = { name: a.staffName ?? getStaffMember(a.staffId).name };
  return (
    <DataRow
      key={a.id}
      leading={<PetPhoto name={pet?.name ?? svc.name} photoUrl={pet?.photoUrl} decorative />}
      title={pet ? pet.name : svc.name}
      subtitle={`${svc.name} · ${formatDateTime(a.start)} · ${svc.durationMinutes} min · ${stf.name}`}
      label={`${APPT_STATUS_LABEL[a.status]}: ${pet?.name} ${svc.name}`}
      trailing={
        <span className="flex shrink-0 flex-col items-end gap-1">
          <span className="t-headline">{peso(a.price)}</span>
          <span className="flex flex-col items-end gap-1 min-[560px]:flex-row min-[560px]:items-center min-[560px]:gap-1.5">
            {a.recurringRuleId ? <Chip label="Recurring" compact icon="refresh" /> : null}
            <ApptStatusBadge status={a.status} />
          </span>
        </span>
      }
    />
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
    <div key={a.id} className="py-1">
      <DataRow
        leading={<PetPhoto name={pet?.name ?? svc.name} photoUrl={pet?.photoUrl} decorative />}
        title={pet ? pet.name : svc.name}
        subtitle={`${svc.name} · ${formatDateTime(a.start)} · ${svc.durationMinutes} min · ${stf.name}`}
        label={`Booking request: ${pet?.name} ${svc.name}`}
        trailing={
          <span className="flex shrink-0 flex-col items-end gap-1 min-[560px]:flex-row min-[560px]:items-center min-[560px]:gap-2">
            {pet ? <Chip label={pet.petCode} compact /> : null}
            <ApptStatusBadge status={a.status} />
          </span>
        }
      />
      <div className="px-4 min-[560px]:px-12 pb-1">
        {a.sickPet ? (
          <p className="t-body pb-1" style={{ color: 'var(--destructive)' }}>
            Sick-pet request — needs staff confirmation
          </p>
        ) : null}
        {a.triageSummary ? (
          <p className="t-body pb-2" style={{ color: 'var(--ink-soft)' }}>
            Triage: {a.triageSummary}
          </p>
        ) : null}
        {error ? (
          <p className="t-body pb-2" role="alert" style={{ color: 'var(--destructive)' }}>
            {error}
          </p>
        ) : null}
        {!canDecide ? (
          <p className="t-body pb-1" style={{ color: 'var(--ink-soft)' }}>
            Clinical booking — the doctor or admin decides this one.
          </p>
        ) : declining ? (
          <div className="flex flex-col gap-2">
            <div
              className="flex min-h-[48px] items-center px-4"
              style={{ background: 'var(--field-bg)', borderRadius: 14 }}
            >
              <input
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Reason for declining (optional)"
                aria-label="Reason for declining this booking"
                className="t-body w-full bg-transparent py-3 outline-none placeholder:text-[var(--taupe)]"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <PrimaryButton destructive label="Decline booking" compact onClick={doDecline} disabled={busy} />
              <SecondaryButton label="Cancel" compact onClick={() => setDeclining(false)} disabled={busy} />
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <PrimaryButton label="Confirm" compact onClick={doConfirm} disabled={busy} />
            <SecondaryButton label="Decline" compact onClick={() => setDeclining(true)} disabled={busy} />
          </div>
        )}
      </div>
    </div>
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

  const statusColor = active ? 'var(--success)' : 'var(--text-secondary)';

  return (
    <div className="py-1">
      <DataRow
        icon="refresh"
        title={rule.label}
        subtitle={`${WEEKDAY_LABEL[rule.weekday]}s · ${clockLabel(rule.time)} · ${RECURRING_FREQUENCY_LABEL[rule.frequency]} · ${svc.name} · ${stf.name} · ${pet?.name ?? ''}`}
        label={`Recurring rule: ${rule.label} for ${pet?.name}, ${rule.status}`}
        trailing={
          <span className="flex shrink-0 flex-col items-end gap-1 min-[560px]:flex-row min-[560px]:items-center min-[560px]:gap-2">
            <span
              className="inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-[12px] font-semibold"
              style={{ color: statusColor, border: `1.5px solid ${statusColor}` }}
            >
              {active ? 'Active' : 'Paused'}
            </span>
          </span>
        }
      />
      <div className="px-4 min-[560px]:px-12 pb-1">
        {error ? (
          <p className="t-body pb-2" role="alert" style={{ color: 'var(--destructive)' }}>
            {error}
          </p>
        ) : null}
        {canDecide ? (
          <SecondaryButton
            label={active ? 'Pause' : 'Resume'}
            icon={active ? 'minus' : 'refresh'}
            compact
            onClick={toggle}
            disabled={busy}
          />
        ) : (
          <p className="t-body pb-1" style={{ color: 'var(--ink-soft)' }}>
            Clinical schedule — the doctor or admin manages this one.
          </p>
        )}
      </div>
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
      <h1 className="t-large-title pb-2 pt-6">Appointments</h1>
      <div className="flex flex-wrap gap-2 pb-2 pt-2" role="group" aria-label="Filter appointments">
        <FilterPill label="All" selected={filter === 'all'} onSelect={() => setFilter('all')} />
        <FilterPill label="Upcoming" selected={filter === 'upcoming'} onSelect={() => setFilter('upcoming')} />
        <FilterPill label="Past" selected={filter === 'past'} onSelect={() => setFilter('past')} />
        <FilterPill
          label={`Requests${requests.length > 0 ? ` (${requests.length})` : ''}`}
          selected={filter === 'requests'}
          onSelect={() => setFilter('requests')}
        />
      </div>

      {filter === 'requests' ? (
        <>
          <h2 className="t-title2 pb-2 pt-4">Booking requests</h2>
          {requests.length === 0 ? (
            <p className="t-body pt-2" style={{ color: 'var(--ink-soft)' }}>
              No booking requests waiting — the queue is clear.
            </p>
          ) : (
            <FadeIn index={0}>
              <RowList>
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
              </RowList>
            </FadeIn>
          )}
        </>
      ) : (
        <>
          {(filter === 'all' || filter === 'upcoming') && (
            <>
              <h2 className="t-title2 pb-2 pt-4">Upcoming</h2>
              <FadeIn index={0}>
                <RowList>{upcomingWithRecurring.map(apptRow)}</RowList>
              </FadeIn>
            </>
          )}
          {(filter === 'all' || filter === 'past') && (
            <>
              <h2 className="t-title2 pb-2 pt-4">Past</h2>
              <FadeIn index={1}>
                <RowList>
                  {past.map((a) => (
                    <div key={a.id}>
                      {apptRow(a)}
                      {a.status === 'cancelled' && decidedIds.has(a.id) ? (
                        <div className="px-4 min-[560px]:px-12 pb-2">
                          <SecondaryButton compact label="Bring back" onClick={() => void bringBackRequest(a.id)} />
                        </div>
                      ) : null}
                    </div>
                  ))}
                </RowList>
              </FadeIn>
            </>
          )}

          <SectionHeader title="Recurring" icon="refresh" />
          <p className="t-footnote pb-2" style={{ color: 'var(--ink-soft)' }}>
            Templates that auto-fill the schedule — pausing one stops its future visits. Occurrences are generated from the schedule.
          </p>
          <FadeIn index={2}>
            <RowList>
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
            </RowList>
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
