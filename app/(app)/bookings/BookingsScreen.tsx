'use client';

import { useState } from 'react';
import {
  formatDateTime,
  getPet,
  getService,
  getStaffMember,
  type Appointment,
} from '@/lib/data';
import { confirmBooking, declineBooking, rescheduleBooking, undoBookingDecision, undoRescheduleBooking } from '@/lib/actions';
import { FadeIn, PrimaryButton, SecondaryButton } from '@/components/ui';
import {
  BADGE,
  BADGE_TONE,
  CARD_PAD,
  EMPTY_STATE,
  HERO,
  HERO_SUB,
  HERO_TITLE,
  REQUEST_CARD,
  SECTION_HEAD,
  SECTION_SUB,
  SECTION_TITLE,
  SNAPSHOT,
} from '@/components/ui/html';
import { UndoToast } from '@/components/UndoToast';


function toLocalInput(iso: string): string {
  return iso.slice(0, 16);
}

/** HTML .field (10px/720) + .control (15px inherit, 44px target floor). */
const FIELD10 = 'grid flex-1 gap-[5px] text-[10px] font-[720] text-[var(--muted)]';
const CONTROL15 =
  'min-h-[44px] w-full rounded-[12px] border border-[var(--line)] bg-[var(--field)] px-[10px] py-2 text-[15px] text-[var(--text)] outline-none transition-[border-color,box-shadow] duration-150 placeholder:text-[var(--muted)] focus:border-[var(--brand)] focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--brand)_15%,transparent)]';

/** HTML .rx allergy chips (red on red-bg, no icon). */
function allergyChips(petId: string) {
  const pet = getPet(petId);
  if (!pet || pet.allergyFlags.length === 0) return null;
  return pet.allergyFlags.map((f) => (
    <span key={f.allergen} title={f.note} className={`${BADGE} ${BADGE_TONE.red}`}>
      Allergy: {f.allergen}
    </span>
  ));
}

function BookingRow({
  a,
  canDecide,
  onChanged,
  notify,
}: {
  a: Appointment;
  /** Server-computed: bookings capability + service-line rule
   *  (Staff & Groomer decide grooming bookings only). */
  canDecide: boolean;
  onChanged: (id: string, patch: Partial<Appointment>) => void;
  notify: (message: string, undo: () => Promise<void>) => void;
}) {
  const [declining, setDeclining] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const [reason, setReason] = useState('');
  const [newStart, setNewStart] = useState(() => toLocalInput(a.start));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pet = getPet(a.petId) ?? (a.petName ? { name: a.petName, photoUrl: a.petPhotoUrl, petCode: a.petCode ?? '' } : undefined);
  const svc = a.serviceName
    ? { name: a.serviceName, durationMinutes: a.durationMinutes, role: a.serviceRole ?? 'vet' as const }
    : getService(a.serviceId);
  const stf = { name: a.staffName ?? getStaffMember(a.staffId).name };

  async function run(fn: () => Promise<void>, done: () => void) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      done();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className={REQUEST_CARD} aria-label={`Booking request: ${pet?.name} ${svc.name}`}>
      <div className="grid grid-cols-1 items-center gap-[18px] min-[861px]:grid-cols-[minmax(170px,.7fr)_minmax(0,1.4fr)_auto]">
        <div className="min-w-0">
          <h3 className="m-0 font-[family-name:var(--font-display)] text-[15px] font-[700] leading-[1.25] text-[var(--title)] [overflow-wrap:anywhere]">
            {pet ? pet.name : svc.name} · {svc.name}
          </h3>
          <p className="mb-0 mt-[7px] text-[11px] text-[var(--muted)]">
            Requested {formatDateTime(a.start)}
          </p>
          {allergyChips(a.petId) || a.sickPet ? (
            <span className="mt-2 flex flex-wrap gap-1.5">
              {allergyChips(a.petId)}
              {a.sickPet ? (
                <span className={`${BADGE} ${BADGE_TONE.red}`}>Sick-pet request</span>
              ) : null}
            </span>
          ) : null}
        </div>
        <div className="rounded-[11px] bg-[var(--field)] px-3 py-[10px]">
          <strong className="text-[15px] text-[var(--title)]">
            {a.triageSummary ? 'Triage summary' : 'Service note'}
          </strong>
          <p className="mb-0 mt-[7px] text-[11px] text-[var(--muted)] [overflow-wrap:anywhere]">
            {a.triageSummary ?? a.notes ?? `${svc.name} requested; assign to ${stf.name}.`}
          </p>
        </div>
        <div className="flex flex-wrap gap-[7px] min-[861px]:justify-end">
          {!canDecide ? (
            <p className="m-0 text-[11px] text-[var(--muted)]">
              Clinical booking — the doctor or admin decides this one.
            </p>
          ) : (
            <>
              <PrimaryButton
                label="Confirm"
                disabled={busy}
                onClick={() =>
                  run(() => confirmBooking(a.id), () => {
                    onChanged(a.id, { status: 'confirmed' });
                    notify(`Booking for ${pet?.name ?? 'pet'} confirmed.`, async () => {
                      await undoBookingDecision(a.id);
                      onChanged(a.id, { status: 'requestPending', cancelNote: undefined });
                    });
                  })
                }
              />
              <SecondaryButton
                label="Reschedule"
                disabled={busy}
                onClick={() => {
                  setScheduling(!scheduling);
                  setDeclining(false);
                }}
              />
              <PrimaryButton
                destructive
                label="Decline"
                disabled={busy}
                onClick={() => {
                  setDeclining(!declining);
                  setScheduling(false);
                }}
              />
            </>
          )}
        </div>
      </div>
      {error ? (
        <p className="mb-0 mt-3 text-[11px] font-[700] text-[var(--red)]" role="alert">
          {error}
        </p>
      ) : null}
      {canDecide && declining ? (
        <div className="mt-3 flex flex-col gap-2 border-t border-[var(--line)] pt-3 min-[621px]:flex-row min-[621px]:items-end">
          <label className={FIELD10}>
            Reason for declining
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Add a clear reason for the family"
              aria-label="Reason for declining this booking"
              className={`${CONTROL15} min-h-[70px] resize-y`}
            />
          </label>
          <div className="flex flex-wrap gap-[7px]">
            <PrimaryButton
              destructive
              label="Decline request"
              disabled={busy}
              onClick={() =>
                run(() => declineBooking(a.id, reason.trim() || undefined), () => {
                  onChanged(a.id, {
                    status: 'cancelled',
                    cancelNote: reason.trim() || undefined,
                  });
                  setDeclining(false);
                  notify(`Booking for ${pet?.name ?? 'pet'} declined.`, async () => {
                    await undoBookingDecision(a.id);
                    onChanged(a.id, { status: 'requestPending', cancelNote: undefined });
                  });
                })
              }
            />
          </div>
        </div>
      ) : null}
      {canDecide && scheduling ? (
        <div className="mt-3 flex flex-col gap-2 border-t border-[var(--line)] pt-3 min-[621px]:flex-row min-[621px]:items-end">
          <label className={FIELD10}>
            New appointment time
            <input
              type="datetime-local"
              value={newStart}
              onChange={(e) => setNewStart(e.target.value)}
              aria-label="New date and time"
              className={CONTROL15}
              style={{ colorScheme: 'light dark' }}
            />
          </label>
          <div className="flex flex-wrap gap-[7px]">
            <PrimaryButton
              label="Save new time"
              disabled={busy || !newStart}
              onClick={() =>
                run(() => rescheduleBooking(a.id, `${newStart}:00`), () => {
                  const prevStart = a.start;
                  onChanged(a.id, { start: `${newStart}:00` });
                  setScheduling(false);
                  notify(`Booking for ${pet?.name ?? 'pet'} moved.`, async () => {
                    await undoRescheduleBooking(a.id, prevStart);
                    onChanged(a.id, { start: prevStart });
                  });
                })
              }
            />
          </div>
        </div>
      ) : null}
    </article>
  );
}

export default function BookingsScreen({
  initialAppointments,
  canBookings,
  canDecideClinical,
}: {
  initialAppointments: Appointment[];
  /** Server-computed capability booleans (overrides included). */
  canBookings: boolean;
  canDecideClinical: boolean;
}) {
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
  const [toast, setToast] = useState<{ message: string; undo: () => Promise<void> } | null>(null);
  const [decided, setDecided] = useState<{ id: string; name: string; status: string }[]>([]);
  const requests = items.filter((a) => a.status === 'requestPending');

  // Apply this page's own mutations to local state (the server action is
  // the source of truth; the client bundle's copy is only a snapshot).
  function applyChange(id: string, patch: Partial<Appointment>) {
    setItems((prev) => prev.map((a) => (a.id === id ? { ...a, ...patch } : a)));
  }

  async function undo() {
    if (!toast) return;
    try {
      await toast.undo();
    } catch {
      /* already handled server-side */
    }
    setToast(null);
  }

  // Layer 3: decided requests stay bring-backable from this page even
  // after the toast expires (they live on in Appointments meanwhile).
  function markDecided(a: Appointment, status: 'confirmed' | 'cancelled') {
    setDecided((prev) => [
      ...prev.filter((d) => d.id !== a.id),
      { id: a.id, name: a.petName ?? getPet(a.petId)?.name ?? 'Pet', status },
    ]);
  }

  async function bringBack(d: { id: string }) {
    try {
      await undoBookingDecision(d.id);
    } catch {
      /* already handled server-side */
    }
    applyChange(d.id, { status: 'requestPending', cancelNote: undefined });
    setDecided((prev) => prev.filter((x) => x.id !== d.id));
  }

  return (
    <>
      <div className={HERO}>
        <div>
          <h1 className={HERO_TITLE}>Booking requests</h1>
          <p className={HERO_SUB}>
            Start with Requests — those families are waiting for an answer.
          </p>
        </div>
        <span className={SNAPSHOT}>
          {requests.length > 0 ? `${requests.length} waiting` : 'Queue clear'}
        </span>
      </div>
      {requests.length === 0 ? (
        <div className={`${EMPTY_STATE} text-[15px]`}>
          <strong className="text-[var(--title,var(--ink))]">All booking requests are reviewed.</strong>
          <br />
          New appointment requests from the customer app will appear here.
        </div>
      ) : (
        <FadeIn index={0}>
          <div className="grid gap-[10px]">
            {requests.map((a) => (
              <BookingRow
                key={a.id}
                a={a}
                canDecide={
                  canBookings &&
                  (canDecideClinical || (a.serviceRole ?? getService(a.serviceId).role) === 'groomer')
                }
                onChanged={(id, patch) => {
                  applyChange(id, patch);
                  if (patch.status === 'confirmed' || patch.status === 'cancelled') {
                    const a = items.find((x) => x.id === id);
                    if (a) markDecided(a, patch.status);
                  }
                }}
                notify={(message, undo) => setToast({ message, undo })}
              />
            ))}
          </div>
        </FadeIn>
      )}
      {decided.length > 0 ? (
        <FadeIn index={1}>
          <article className={`${CARD_PAD} mt-[17px]`}>
            <div className={SECTION_HEAD}>
              <div>
                <h2 className={SECTION_TITLE}>Recently decided</h2>
                <p className={SECTION_SUB}>Bring a decision back if it was made by mistake.</p>
              </div>
            </div>
            <div>
              {decided.map((d) => (
                <div
                  key={d.id}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-[10px] border-b border-[var(--line)] py-[10px] last:border-b-0"
                  aria-label={`${d.name}, ${d.status}, bring back`}
                >
                  <div className="min-w-0">
                    <strong className="block text-[11.5px] font-[700] text-[var(--title)] [overflow-wrap:anywhere]">
                      {d.name}
                    </strong>
                    <span className="mt-[2px] block text-[9.5px] text-[var(--muted)]">
                      {d.status === 'confirmed' ? 'Confirmed — now in Appointments' : 'Declined'}
                    </span>
                  </div>
                  <SecondaryButton label="Bring back this request" onClick={() => void bringBack(d)} />
                </div>
              ))}
            </div>
          </article>
        </FadeIn>
      ) : null}
      {toast ? (
        <UndoToast message={toast.message} onUndo={undo} onDone={() => setToast(null)} />
      ) : null}
    </>
  );
}
