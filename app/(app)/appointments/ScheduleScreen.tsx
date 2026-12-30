'use client';

import { useEffect, useMemo, useState } from 'react';
import type { AccessRole } from '@/lib/access';
import {
  APPT_STATUS_LABEL,
  RECURRING_FREQUENCY_LABEL,
  WEEKDAY_LABEL,
  formatDateTime,
  formatTime,
  getPet,
  getServices,
  getStaff,
  peso,
  recurringOccurrences,
  SEED_TODAY,
  type Appointment,
  type Owner,
  type Pet,
  type RecurringFrequency,
  type RecurringRule,
  type Service,
  type StaffRole,
  type TeamMember,
} from '@/lib/data';
import {
  confirmBooking,
  createAppointment,
  createRecurring,
  declineBooking,
  deleteAppointment,
  deleteRecurring,
  markNoShow,
  pauseRecurring,
  rescheduleBooking,
  resumeRecurring,
  undoNoShow,
  undoRescheduleBooking,
} from '@/lib/actions';
import {
  ApptStatusBadge,
  FadeIn,
  FilterPill,
  PrimaryButton,
  SecondaryButton,
  PetPhoto,
} from '@/components/ui';
import {
  BADGE,
  BADGE_TONE,
  BTN_SECONDARY,
  CARD,
  CARD_PAD,
  EMPTY_STATE,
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

/** Live rows carry DB ids the client seed store doesn't know; lookups must
 *  never throw (one bad row used to crash the whole page). Denormalized
 *  names from the API are preferred, seed store is only a fallback. */
function serviceFor(a: { serviceId: string; serviceName?: string; serviceRole?: StaffRole; durationMinutes?: number }) {
  if (a.serviceName) return { name: a.serviceName, durationMinutes: a.durationMinutes ?? 30, role: a.serviceRole ?? ('vet' as const) };
  const svc = getServices().find((x) => x.id === a.serviceId);
  return svc ?? { name: 'Service', durationMinutes: a.durationMinutes ?? 30, role: a.serviceRole ?? ('vet' as const) };
}
function staffNameFor(a: { staffId: string; staffName?: string }): string {
  return a.staffName ?? getStaff().find((x) => x.id === a.staffId)?.name ?? 'Clinic staff';
}

/** HTML .field (10px/720) + .control (15px inherit, 44px target floor). */
const FIELD10 = 'grid flex-1 gap-[5px] text-[10px] font-[720] text-[var(--muted)]';
const CONTROL15 =
  'min-h-[44px] w-full rounded-[12px] border border-[var(--line)] bg-[var(--field)] px-[10px] py-2 text-[15px] text-[var(--text)] outline-none transition-[border-color,box-shadow] duration-150 placeholder:text-[var(--muted)] focus:border-[var(--brand)] focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--brand)_15%,transparent)]';

/** HTML hero snapshot date: "Thursday, October 16". */
function longDate(isoDay: string): string {
  return new Intl.DateTimeFormat('en-PH', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${isoDay}T12:00:00Z`));
}

/** HTML .rx allergy chips (red on red-bg, no icon). */
function allergyChips(petId: string) {
  const pet = getPet(petId);
  if (!pet || pet.allergyFlags.length === 0) return null;
  return pet.allergyFlags.map((f) => (
    <span
      key={f.allergen}
      title={f.note}
      className={`${BADGE} ${BADGE_TONE.red}`}
    >
      Allergy: {f.allergen}
    </span>
  ));
}

/** .schedule-row: time column, pet tile, who/service/detail, badge. */
function apptRow(a: Appointment) {
  const pet = getPet(a.petId) ?? (a.petName ? { name: a.petName, photoUrl: a.petPhotoUrl, petCode: a.petCode ?? '' } : undefined);
  const svc = serviceFor(a);
  const stf = { name: staffNameFor(a) };
  return (
    <div
      key={a.id}
      aria-label={`${APPT_STATUS_LABEL[a.status]}: ${pet?.name} ${svc.name}`}
      className="grid grid-cols-[53px_34px_minmax(0,1fr)] items-center gap-[14px] border-b border-[var(--line)] p-[14px] last:border-b-0 min-[621px]:grid-cols-[70px_36px_minmax(0,1fr)_auto]"
    >
      <div className="text-[11px] font-[820] text-[var(--text,var(--ink))]">
        {formatTime(a.start)}
        <span className="mt-[2px] block text-[9px] font-[650] text-[var(--taupe)]">
          {ACTIVE.has(a.status)
            ? `${svc.durationMinutes} min`
            : APPT_STATUS_LABEL[a.status]}
        </span>
      </div>
      <PetPhoto name={pet?.name ?? svc.name} photoUrl={pet?.photoUrl} size={36} radius={11} decorative />
      <div className="min-w-0">
        <strong className="block truncate text-[12px] font-[800] text-[var(--title,var(--ink))]">
          {pet ? pet.name : svc.name}
        </strong>
        <span className="mt-px block text-[10px] font-[720] text-[var(--text)] [overflow-wrap:anywhere]">
          {svc.name}
        </span>
        <span className="mt-[3px] block truncate text-[10px] text-[var(--muted)]">
          {stf.name}
          {a.recurringRuleId ? ' · Recurring' : ''}
        </span>
      </div>
      <span className="col-start-3 justify-self-start min-[621px]:col-start-auto min-[621px]:justify-self-end">
        <ApptStatusBadge status={a.status} />
      </span>
    </div>
  );
}

function RequestRow({
  a,
  canDecide,
  onDone,
  onRescheduled,
}: {
  a: Appointment;
  /** Server-computed: bookings capability + service-line rule. */
  canDecide: boolean;
  onDone: (id: string, status: 'confirmed' | 'cancelled', cancelNote?: string) => void;
  onRescheduled: (id: string, start: string, prevStart: string) => void;
}) {
  const [panel, setPanel] = useState<'none' | 'decline' | 'reschedule'>('none');
  const [reason, setReason] = useState('');
  const [newStart, setNewStart] = useState(() => a.start.slice(0, 16));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pet = getPet(a.petId) ?? (a.petName ? { name: a.petName, photoUrl: a.petPhotoUrl, petCode: a.petCode ?? '' } : undefined);
  const svc = serviceFor(a);
  const stf = { name: staffNameFor(a) };
  // HTML request cards: Reschedule appears on grooming requests.
  const canReschedule = svc.role === 'groomer';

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

  async function doReschedule() {
    setBusy(true);
    setError(null);
    try {
      const prevStart = a.start;
      await rescheduleBooking(a.id, `${newStart}:00`);
      setPanel('none');
      onRescheduled(a.id, `${newStart}:00`, prevStart);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not reschedule this booking.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <article key={a.id} className={REQUEST_CARD} aria-label={`Booking request: ${pet?.name} ${svc.name}`}>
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
            {a.triageSummary ?? a.notes ??
              `${svc.name} requested; assign to ${stf.name}.`}
          </p>
        </div>
        <div className="flex flex-wrap gap-[7px] min-[861px]:justify-end">
          {!canDecide ? (
            <p className="m-0 text-[11px] text-[var(--muted)]">
              Clinical booking — the doctor or admin decides this one.
            </p>
          ) : (
            <>
              <PrimaryButton label="Confirm" onClick={doConfirm} disabled={busy} />
              {canReschedule ? (
                <SecondaryButton
                  label="Reschedule"
                  disabled={busy}
                  onClick={() =>
                    setPanel(panel === 'reschedule' ? 'none' : 'reschedule')
                  }
                />
              ) : null}
              <PrimaryButton
                destructive
                label="Decline"
                disabled={busy}
                onClick={() =>
                  setPanel(panel === 'decline' ? 'none' : 'decline')
                }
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
      {canDecide && panel === 'reschedule' ? (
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
          <PrimaryButton
            label="Save new time"
            disabled={busy || !newStart}
            onClick={doReschedule}
          />
        </div>
      ) : null}
      {canDecide && panel === 'decline' ? (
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
          <PrimaryButton
            destructive
            label="Decline request"
            disabled={busy}
            onClick={doDecline}
          />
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

/** Manila wall-time ISO for a Date (appointment starts are wall time). */
function manilaWall(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
    .format(now)
    .replace(', ', 'T');
}

/** Staff pool for a service line: grooming -> groomers, clinical ->
 *  vet + vet assistant (backend assertAssignableStaff mirror). */
function staffForService(staff: TeamMember[], service?: Service): TeamMember[] {
  if (!service) return staff;
  return staff.filter((m) =>
    service.role === 'groomer' ? m.role === 'groomer' : m.role !== 'groomer',
  );
}

function ownerPets(owner: Owner | undefined, pets: Pet[]): Pet[] {
  if (!owner) return [];
  const ids = new Set([
    ...owner.petIds,
    ...(owner.petSummaries?.map((x) => x.id) ?? []),
  ]);
  return pets.filter((pet) => ids.has(pet.id));
}

/**
 * New-appointment form (Slice B): client -> pet, catalog service,
 * assignee by service line, date/time, notes. The booking starts as a
 * request needing a confirm/decline decision — creation is open to
 * every bookings role; deciding clinical bookings is doctor/admin.
 * Conflict and validation errors from the server surface inline.
 */
function NewAppointmentForm({
  pets,
  owners,
  services,
  staff,
  onCreated,
  onRemoved,
  notify,
}: {
  pets: Pet[];
  owners: Owner[];
  services: Service[];
  staff: TeamMember[];
  onCreated: (a: Appointment) => void;
  onRemoved: (id: string) => void;
  notify: (message: string, undo?: () => Promise<void>) => void;
}) {
  const [open, setOpen] = useState(false);
  const [clientId, setClientId] = useState('');
  const [petId, setPetId] = useState('');
  const [serviceId, setServiceId] = useState('');
  const [staffId, setStaffId] = useState('');
  const [start, setStart] = useState('');
  const [notes, setNotes] = useState('');
  const [promoCode, setPromoCode] = useState('');
  const [sickPet, setSickPet] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const client = owners.find((o) => o.id === clientId);
  const clientPetList = ownerPets(client, pets);
  const service = services.find((x) => x.id === serviceId);
  const staffPool = staffForService(staff, service);

  async function submit() {
    if (!clientId) return setError('Choose the client first.');
    if (!petId) return setError('Choose the pet.');
    if (!serviceId) return setError('Choose a service.');
    if (!staffId) return setError('Choose who will handle it.');
    if (!start) return setError('Pick a date and time.');
    setBusy(true);
    setError(null);
    const r = await createAppointment({
      petId,
      serviceId,
      staffId,
      start,
      notes: notes.trim() || undefined,
      sickPet,
      promoCode: promoCode.trim() || undefined,
    });
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    onCreated(r.appointment);
    setNotes('');
    setPromoCode('');
    setSickPet(false);
    setOpen(false);
    notify(
      `Booking request created for ${r.appointment.petName ?? 'the pet'}${
        r.appointment.promoCode
          ? ` — promo ${r.appointment.promoCode} applied: ${peso(r.appointment.discount ?? 0)} off, ${peso(r.appointment.price)} to pay`
          : ''
      }. It now needs a confirm/decline decision in Requests.`,
      async () => {
        const back = await deleteAppointment(r.appointment.id);
        if (!back.ok) throw new Error(back.error);
        onRemoved(r.appointment.id);
      },
    );
  }

  if (!open) {
    return (
      <div className="mb-4">
        <PrimaryButton label="New appointment" onClick={() => setOpen(true)} />
      </div>
    );
  }
  return (
    <article className={`${CARD_PAD} mb-4`} aria-label="New appointment">
      <div className={SECTION_HEAD}>
        <div>
          <h2 className={SECTION_TITLE}>New appointment</h2>
          <p className={SECTION_SUB}>
            For walk-in and phone bookings entered by staff. Price and
            duration come from the service catalog. The booking starts as
            a request — confirm or decline it in Requests (clinical
            bookings are decided by the doctor or admin).
          </p>
        </div>
      </div>
      <div className="flex flex-col gap-3">
        <div className="grid gap-3 min-[861px]:grid-cols-2">
          <label className={FIELD10} htmlFor="na-client">
            Client
            <select
              id="na-client"
              value={clientId}
              onChange={(e) => {
                setClientId(e.target.value);
                setPetId('');
              }}
              className={CONTROL15}
              aria-label="Client for the new appointment"
            >
              <option value="">Choose a client…</option>
              {owners.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name} · {o.phone}
                </option>
              ))}
            </select>
          </label>
          <label className={FIELD10} htmlFor="na-pet">
            Pet
            <select
              id="na-pet"
              value={petId}
              onChange={(e) => setPetId(e.target.value)}
              className={CONTROL15}
              aria-label="Pet for the new appointment"
              disabled={!clientId}
            >
              <option value="">
                {clientId ? 'Choose a pet…' : 'Choose a client first'}
              </option>
              {clientPetList.map((pet) => (
                <option key={pet.id} value={pet.id}>
                  {pet.name} · {pet.petCode}
                </option>
              ))}
            </select>
          </label>
          <label className={FIELD10} htmlFor="na-service">
            Service
            <select
              id="na-service"
              value={serviceId}
              onChange={(e) => {
                setServiceId(e.target.value);
                setStaffId('');
              }}
              className={CONTROL15}
              aria-label="Service for the new appointment"
            >
              <option value="">Choose a service…</option>
              {services
                .filter((svc) => svc.active !== false)
                .map((svc) => (
                  <option key={svc.id} value={svc.id}>
                    {svc.name} · {svc.durationMinutes} min · {peso(svc.price)}
                  </option>
                ))}
            </select>
          </label>
          <label className={FIELD10} htmlFor="na-staff">
            Assigned to
            <select
              id="na-staff"
              value={staffId}
              onChange={(e) => setStaffId(e.target.value)}
              className={CONTROL15}
              aria-label="Staff member assigned to the new appointment"
              disabled={!serviceId}
            >
              <option value="">
                {serviceId ? 'Choose staff…' : 'Choose a service first'}
              </option>
              {staffPool.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
          <label className={FIELD10} htmlFor="na-start">
            Date and time
            <input
              id="na-start"
              type="datetime-local"
              value={start}
              onChange={(e) => setStart(e.target.value)}
              className={CONTROL15}
              style={{ colorScheme: 'light dark' }}
              aria-label="Date and time of the new appointment"
            />
          </label>
          <label className="flex min-h-[44px] items-center gap-2 self-end text-[11px] font-[720] text-[var(--muted)]">
            <input
              type="checkbox"
              checked={sickPet}
              onChange={(e) => setSickPet(e.target.checked)}
              className="accent-[var(--brand)]"
            />
            Sick pet — flag for triage attention
          </label>
        </div>
        <label className={FIELD10} htmlFor="na-promo">
          Promo code (optional)
          <input
            id="na-promo"
            type="text"
            value={promoCode}
            onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
            placeholder="e.g. PAWELCOME10 — discount is computed on save"
            autoComplete="off"
            className={CONTROL15}
          />
        </label>
        <label className={FIELD10} htmlFor="na-notes">
          Notes (optional)
          <textarea
            id="na-notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Anything the assigned staff should know"
            className={`${CONTROL15} min-h-[60px] resize-y`}
          />
        </label>
        {error ? (
          <p className="m-0 text-[11px] font-[700] text-[var(--red)]" role="alert">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-[7px]">
          <PrimaryButton label="Create booking request" onClick={submit} disabled={busy} />
          <SecondaryButton label="Cancel" onClick={() => setOpen(false)} disabled={busy} />
        </div>
      </div>
    </article>
  );
}

/**
 * New recurring-rule form (Slice B), in the recurring section.
 * Staff & Groomer see grooming services only (clinical schedules are
 * doctor/admin — same rule as pause/resume).
 */
function NewRecurringForm({
  pets,
  owners,
  services,
  staff,
  canDecideClinical,
  onCreated,
  onRemoved,
  notify,
}: {
  pets: Pet[];
  owners: Owner[];
  services: Service[];
  staff: TeamMember[];
  canDecideClinical: boolean;
  onCreated: (rule: RecurringRule) => void;
  onRemoved: (id: string) => void;
  notify: (message: string, undo?: () => Promise<void>) => void;
}) {
  const [open, setOpen] = useState(false);
  const [petId, setPetId] = useState('');
  const [serviceId, setServiceId] = useState('');
  const [staffId, setStaffId] = useState('');
  const [weekday, setWeekday] = useState('0');
  const [time, setTime] = useState('10:00');
  const [frequency, setFrequency] = useState<RecurringFrequency>('weekly');
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const serviceOptions = services.filter(
    (svc) =>
      svc.active !== false && (canDecideClinical || svc.role === 'groomer'),
  );
  const service = services.find((x) => x.id === serviceId);
  const staffPool = staffForService(staff, service);
  const ownerName = (pet: Pet) =>
    owners.find(
      (o) => o.petIds.includes(pet.id) || o.petSummaries?.some((x) => x.id === pet.id),
    )?.name;

  async function submit() {
    if (!petId) return setError('Choose the pet first.');
    if (!serviceId) return setError('Choose a service.');
    if (!staffId) return setError('Choose who will handle it.');
    if (!time) return setError('Pick a time.');
    setBusy(true);
    setError(null);
    const r = await createRecurring({
      petId,
      serviceId,
      staffId,
      weekday: Number(weekday),
      time,
      frequency,
      label: label.trim() || undefined,
    });
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    onCreated(r.rule);
    setLabel('');
    setOpen(false);
    notify(`${r.rule.label} created — occurrences now show in the schedule.`, async () => {
      const back = await deleteRecurring(r.rule.id);
      if (!back.ok) throw new Error(back.error);
      onRemoved(r.rule.id);
    });
  }

  if (!open) {
    return (
      <div className="mt-3">
        <SecondaryButton label="New recurring rule" onClick={() => setOpen(true)} />
      </div>
    );
  }
  return (
    <div className="mt-3 border-t border-[var(--line)] pt-3" aria-label="New recurring rule">
      <div className="grid gap-3 min-[861px]:grid-cols-2">
        <label className={FIELD10} htmlFor="nr-pet">
          Pet (client)
          <select
            id="nr-pet"
            value={petId}
            onChange={(e) => setPetId(e.target.value)}
            className={CONTROL15}
            aria-label="Pet for the new recurring rule"
          >
            <option value="">Choose a pet…</option>
            {pets.map((pet) => (
              <option key={pet.id} value={pet.id}>
                {pet.name} · {pet.petCode}
                {ownerName(pet) ? ` · ${ownerName(pet)}` : ''}
              </option>
            ))}
          </select>
        </label>
        <label className={FIELD10} htmlFor="nr-service">
          Service
          <select
            id="nr-service"
            value={serviceId}
            onChange={(e) => {
              setServiceId(e.target.value);
              setStaffId('');
            }}
            className={CONTROL15}
            aria-label="Service for the new recurring rule"
          >
            <option value="">Choose a service…</option>
            {serviceOptions.map((svc) => (
              <option key={svc.id} value={svc.id}>
                {svc.name} · {svc.durationMinutes} min · {peso(svc.price)}
              </option>
            ))}
          </select>
        </label>
        <label className={FIELD10} htmlFor="nr-staff">
          Assigned to
          <select
            id="nr-staff"
            value={staffId}
            onChange={(e) => setStaffId(e.target.value)}
            className={CONTROL15}
            aria-label="Staff member assigned to the new recurring rule"
            disabled={!serviceId}
          >
            <option value="">
              {serviceId ? 'Choose staff…' : 'Choose a service first'}
            </option>
            {staffPool.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
        <label className={FIELD10} htmlFor="nr-label">
          Label (optional)
          <input
            id="nr-label"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="e.g. Weekly joint check"
            className={CONTROL15}
          />
        </label>
        <label className={FIELD10} htmlFor="nr-weekday">
          Weekday
          <select
            id="nr-weekday"
            value={weekday}
            onChange={(e) => setWeekday(e.target.value)}
            className={CONTROL15}
            aria-label="Weekday for the new recurring rule"
          >
            {WEEKDAY_LABEL.map((d, i) => (
              <option key={d} value={i}>
                {d}
              </option>
            ))}
          </select>
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className={FIELD10} htmlFor="nr-time">
            Time
            <input
              id="nr-time"
              type="time"
              value={time}
              onChange={(e) => setTime(e.target.value)}
              className={CONTROL15}
              style={{ colorScheme: 'light dark' }}
              aria-label="Time for the new recurring rule"
            />
          </label>
          <label className={FIELD10} htmlFor="nr-frequency">
            Cadence
            <select
              id="nr-frequency"
              value={frequency}
              onChange={(e) => setFrequency(e.target.value as RecurringFrequency)}
              className={CONTROL15}
              aria-label="Cadence for the new recurring rule"
            >
              <option value="weekly">Weekly</option>
              <option value="biweekly">Every 2 weeks</option>
            </select>
          </label>
        </div>
      </div>
      {error ? (
        <p className="mb-0 mt-3 text-[11px] font-[700] text-[var(--red)]" role="alert">
          {error}
        </p>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-[7px]">
        <PrimaryButton label="Create recurring rule" onClick={submit} disabled={busy} />
        <SecondaryButton label="Cancel" onClick={() => setOpen(false)} disabled={busy} />
      </div>
    </div>
  );
}

/** Mark/undo no-show for a due confirmed/booked visit (Slice B
 *  counters). Checked-in visits are refused by the server. */
function NoShowActions({
  a,
  nowWall,
  onChanged,
  notify,
}: {
  a: Appointment;
  nowWall: string | null;
  onChanged: (a: Appointment) => void;
  notify: (message: string, undo?: () => Promise<void>) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (a.recurringRuleId) return null;
  const marked = !!a.noShowAt;
  const eligible =
    (a.status === 'confirmed' || a.status === 'booked') &&
    nowWall !== null &&
    a.start <= nowWall;
  if (!marked && !eligible) return null;

  async function toggle() {
    setBusy(true);
    setError(null);
    const r = marked ? await undoNoShow(a.id) : await markNoShow(a.id);
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    onChanged(r.appointment);
    if (!marked) {
      notify('Marked no-show — the client’s no-show count went up by one.', async () => {
        const back = await undoNoShow(a.id);
        if (back.ok) onChanged(back.appointment);
      });
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-[var(--line)] px-[14px] pb-3">
      {marked ? (
        <span className={`${BADGE} ${BADGE_TONE.red}`}>No-show</span>
      ) : null}
      <button
        type="button"
        className={BTN_SECONDARY}
        onClick={toggle}
        disabled={busy}
        aria-label={
          marked
            ? `Undo no-show mark for appointment ${a.id}`
            : `Mark appointment ${a.id} as no-show`
        }
      >
        {marked ? 'Undo no-show' : 'Mark no-show'}
      </button>
      {error ? (
        <span className="text-[11px] font-[700] text-[var(--red)]" role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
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
  const svc = serviceFor(rule);
  const stf = { name: staffNameFor(rule) };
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
        <strong className="block text-[11.5px] font-[700] text-[var(--title)] [overflow-wrap:anywhere]">
          {pet?.name ? `${pet.name} · ` : ''}
          {rule.label}
        </strong>
        <span className="mt-[2px] block text-[9.5px] text-[var(--muted)] [overflow-wrap:anywhere]">
          {RECURRING_FREQUENCY_LABEL[rule.frequency]} · {WEEKDAY_LABEL[rule.weekday]}s{' '}
          {clockLabel(rule.time)} · {svc.name} · {stf.name}
          {active ? '' : ' · Paused'}
        </span>
        {error ? (
          <p className="mb-0 mt-2 text-[11px] font-[700] text-[var(--red)]" role="alert">
            {error}
          </p>
        ) : null}
        {!canDecide ? (
          <p className="mb-0 mt-2 text-[11px] text-[var(--muted)]">
            Clinical schedule — the doctor or admin manages this one.
          </p>
        ) : null}
      </div>
      {canDecide ? (
        <SecondaryButton
          label={active ? 'Pause' : 'Resume'}
          onClick={toggle}
          disabled={busy}
        />
      ) : null}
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
  pets: Pet[];
  owners: Owner[];
  services: Service[];
  staff: TeamMember[];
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
  pets,
  owners,
  services,
  staff,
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
  const [toast, setToast] = useState<{
    message: string;
    undo?: () => Promise<void>;
  } | null>(null);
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

  const visibleRows =
    filter === 'upcoming'
      ? upcomingWithRecurring
      : filter === 'past'
        ? [...past].sort((a, b) => a.start.localeCompare(b.start))
        : [...items, ...occurrences].sort((a, b) =>
            a.start.localeCompare(b.start),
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

  function notify(message: string, undo?: () => Promise<void>) {
    setToast({
      message,
      undo: undo
        ? async () => {
            try {
              await undo();
            } catch (e) {
              setToast({
                message:
                  e instanceof Error ? e.message : 'That undo is no longer available.',
              });
            }
          }
        : undefined,
    });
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
        <span className={SNAPSHOT}>{longDate(SEED_TODAY)}</span>
      </div>
      {canBookings ? (
        <NewAppointmentForm
          pets={pets}
          owners={owners}
          services={services}
          staff={staff}
          onCreated={(a) =>
            setItems((prev) =>
              [...prev, a].sort((x, y) => x.start.localeCompare(y.start)),
            )
          }
          onRemoved={(id) =>
            setItems((prev) => prev.filter((x) => x.id !== id))
          }
          notify={notify}
        />
      ) : null}
      <div className={TOOLBAR}>
        <div className={SEGMENTED} role="group" aria-label="Filter appointments">
          <FilterPill label="All" selected={filter === 'all'} onSelect={() => setFilter('all')} />
          <FilterPill label="Upcoming" selected={filter === 'upcoming'} onSelect={() => setFilter('upcoming')} />
          <FilterPill label="Past" selected={filter === 'past'} onSelect={() => setFilter('past')} />
          <FilterPill
            label={`Requests ${requests.length}`}
            selected={filter === 'requests'}
            onSelect={() => setFilter('requests')}
          />
        </div>
      </div>

      {filter === 'requests' ? (
        <>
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
                  <RequestRow
                    key={a.id}
                    a={a}
                    canDecide={
                      canBookings &&
                      (canDecideClinical || serviceFor(a).role === 'groomer')
                    }
                    onDone={handleDone}
                    onRescheduled={(id, start, prevStart) => {
                      setItems((prev) =>
                        prev.map((x) => (x.id === id ? { ...x, start } : x)),
                      );
                      setToast({
                        message: 'Booking moved to the new time.',
                        undo: async () => {
                          await undoRescheduleBooking(id, prevStart);
                          setItems((prev) =>
                            prev.map((x) =>
                              x.id === id ? { ...x, start: prevStart } : x,
                            ),
                          );
                        },
                      });
                    }}
                  />
                ))}
              </div>
            </FadeIn>
          )}
        </>
      ) : (
        <>
          <FadeIn index={0}>
            <article className={`${CARD} overflow-hidden`}>
              {visibleRows.length === 0 ? (
                <p className="m-0 p-5 text-[12px] text-[var(--muted)]">
                  {filter === 'past'
                    ? 'No past appointments.'
                    : 'No upcoming appointments.'}
                </p>
              ) : (
                <div>
                  {visibleRows.map((a) => (
                    <div key={a.id}>
                      {apptRow(a)}
                      <NoShowActions
                        a={a}
                        nowWall={now ? manilaWall(now) : null}
                        onChanged={(next) =>
                          setItems((prev) =>
                            prev.map((x) => (x.id === next.id ? { ...x, ...next } : x)),
                          )
                        }
                        notify={notify}
                      />
                      {a.status === 'cancelled' && decidedIds.has(a.id) ? (
                        <div className="border-b border-[var(--line)] px-[14px] pb-3">
                          <SecondaryButton
                            label="Bring back this request"
                            onClick={() => void bringBackRequest(a.id)}
                          />
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </article>
          </FadeIn>

          <FadeIn index={2}>
            <article className={`${CARD_PAD} mt-[17px]`}>
              <div className={SECTION_HEAD}>
                <div>
                  <h2 className={SECTION_TITLE}>Recurring appointments</h2>
                  <p className={SECTION_SUB}>
                    Standing bookings that repeat on a set cadence.
                  </p>
                </div>
              </div>
              <div>
                {rules.length === 0 ? (
                  <p className="m-0 py-2 text-[12px] text-[var(--muted)]">
                    No recurring rules yet.
                  </p>
                ) : null}
                {rules.map((r) => (
                  <RecurringRuleRow
                    key={r.id}
                    rule={r}
                    canDecide={
                      canBookings &&
                      (canDecideClinical || serviceFor(r).role === 'groomer')
                    }
                    onChanged={handleRuleChanged}
                    notify={(message, undo) => setToast({ message, undo })}
                  />
                ))}
              </div>
              {canBookings ? (
                <NewRecurringForm
                  pets={pets}
                  owners={owners}
                  services={services}
                  staff={staff}
                  canDecideClinical={canDecideClinical}
                  onCreated={(rule) => setRules((prev) => [...prev, rule])}
                  onRemoved={(id) =>
                    setRules((prev) => prev.filter((r) => r.id !== id))
                  }
                  notify={notify}
                />
              ) : null}
            </article>
          </FadeIn>
        </>
      )}
      {toast ? (
        <UndoToast
          message={toast.message}
          onUndo={
            toast.undo
              ? () => {
                  toast.undo?.();
                  setToast(null);
                }
              : undefined
          }
          onDone={() => setToast(null)}
        />
      ) : null}
    </>
  );
}
