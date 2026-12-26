'use client';

import { useState } from 'react';
import {
  APPT_STATUS_LABEL,
  formatDateTime,
  getPet,
  getService,
  getStaffMember,
  type Appointment,
} from '@/lib/data';
import { confirmBooking, declineBooking, rescheduleBooking, undoBookingDecision, undoRescheduleBooking } from '@/lib/actions';
import {
  ApptStatusBadge,
  Chip,
  DataRow,
  FadeIn,
  PrimaryButton,
  RowList,
  SecondaryButton,
  SectionHeader,
  PetPhoto,
} from '@/components/ui';
import { UndoToast } from '@/components/UndoToast';
import { PetAllergyFlag } from '@/components/PetAllergyFlag';

function toLocalInput(iso: string): string {
  return iso.slice(0, 16);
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

  const fieldStyle = { background: 'var(--field-bg)', borderRadius: 14 } as const;

  return (
    <div className="py-1">
      <DataRow
        leading={<PetPhoto name={pet?.name ?? svc.name} photoUrl={pet?.photoUrl} decorative />}
        title={pet ? pet.name : svc.name}
        wrapTitle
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
        <div className="pb-1">
          <PetAllergyFlag petId={a.petId} />
        </div>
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
            <div className="flex min-h-[48px] items-center px-4" style={fieldStyle}>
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
              <PrimaryButton
                destructive
                label="Decline booking"
                compact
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
              <SecondaryButton label="Cancel" compact disabled={busy} onClick={() => setDeclining(false)} />
            </div>
          </div>
        ) : scheduling ? (
          <div className="flex flex-col gap-2">
            <div className="flex min-h-[48px] items-center px-4" style={fieldStyle}>
              <input
                type="datetime-local"
                value={newStart}
                onChange={(e) => setNewStart(e.target.value)}
                aria-label="New date and time"
                className="t-body w-full bg-transparent py-3 outline-none"
                style={{ colorScheme: 'light dark' }}
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <PrimaryButton
                label="Save new time"
                compact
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
              <SecondaryButton label="Cancel" compact disabled={busy} onClick={() => setScheduling(false)} />
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <PrimaryButton
              label="Confirm"
              compact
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
            <SecondaryButton label="Reschedule" compact disabled={busy} onClick={() => setScheduling(true)} />
            <SecondaryButton label="Decline" compact disabled={busy} onClick={() => setDeclining(true)} />
          </div>
        )}
      </div>
    </div>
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
      <h1 className="t-large-title pb-2 pt-6">Booking requests</h1>
      <p className="t-footnote pb-2" style={{ color: 'var(--ink-soft)' }}>
        Requests from the customer app. Confirming moves a booking into the schedule.
      </p>
      <SectionHeader title={requests.length > 0 ? `${requests.length} waiting` : 'Queue'} />
      {requests.length === 0 ? (
        <p className="t-body pt-2" style={{ color: 'var(--ink-soft)' }}>
          No booking requests waiting — the queue is clear.
        </p>
      ) : (
        <FadeIn index={0}>
          <RowList>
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
          </RowList>
        </FadeIn>
      )}
      {decided.length > 0 ? (
        <>
          <SectionHeader title="Recently decided" />
          <RowList>
            {decided.map((d) => (
              <DataRow
                key={d.id}
                title={d.name}
                subtitle={d.status === 'confirmed' ? 'Confirmed — now in Appointments' : 'Declined'}
                wrapTitle
                label={`${d.name}, ${d.status}, bring back`}
                trailing={
                  <SecondaryButton compact label="Bring back" onClick={() => void bringBack(d)} />
                }
              />
            ))}
          </RowList>
        </>
      ) : null}
      {toast ? (
        <UndoToast message={toast.message} onUndo={undo} onDone={() => setToast(null)} />
      ) : null}
      <p className="t-caption pt-4">{APPT_STATUS_LABEL.requestPending} requests appear here until decided.</p>
    </>
  );
}
