// Check-in — client screen. Lists are seeded per request by page.tsx
// (server-wrapper pattern): waiting entries, waitlist and today's
// appointments are mutated here and on /appointments, so navigating away
// and back must show server truth, not the client bundle's stale seed
// copy. Own mutations still apply via action return values; the sync
// effects below re-apply fresh server props on navigation. advanceQueue
// already fails gracefully ({ ok: false, error } shown inline), so a stale
// "Mark done" can never become a raw server error page.
'use client';

import { useCallback, useState } from 'react';
import {
  QUEUE_STAGE_LABEL,
  formatTime,
  getStaffMember,
  peso,
  type Appointment,
  type Pet,
  type QueueStage,
  type Service,
  type WaitingEntry,
  type WaitlistEntry,
} from '@/lib/data';
import {
  advanceQueue,
  checkInAppointment,
  joinWaitlist,
  notifyWaitlist,
  removeWaitlistEntry,
  restoreWaitlistEntry,
  undoCheckIn,
  undoQueueAdvance,
  unnotifyWaitlist,
} from '@/lib/actions';
import { PrimaryButton, SecondaryButton, PetPhoto } from '@/components/ui';
import {
  BADGE,
  BADGE_TONE,
  CARD,
  CARD_PAD,
  EMPTY_STATE,
  HERO,
  HERO_SUB,
  HERO_TITLE,
  SECTION_HEAD,
  SECTION_SUB,
  SECTION_TITLE,
  SNAPSHOT,
} from '@/components/ui/html';
import { UndoToast } from '@/components/UndoToast';

// /checkin — arrivals check-in, live waiting-room board with queue numbers,
// and a waitlist for fully booked days. All roles (plan §1.2).

interface Toast {
  message: string;
  undo: (() => Promise<void>) | null;
}

function QueueNumber({ n }: { n: number }) {
  return (
    <span
      aria-hidden="true"
      className="text-[21px] font-[820] leading-none tracking-[-.02em] text-[var(--title)]"
    >
      Q{n}
    </span>
  );
}

/** HTML .field (10px/720) + .control (15px inherit, 44px target floor). */
const FIELD10 = 'grid gap-[5px] text-[10px] font-[720] text-[var(--muted)]';
const CONTROL15 =
  'min-h-[44px] w-full rounded-[12px] border border-[var(--line)] bg-[var(--field)] px-[10px] py-2 text-[15px] text-[var(--text)] outline-none transition-[border-color,box-shadow] duration-150 placeholder:text-[var(--muted)] focus:border-[var(--brand)] focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--brand)_15%,transparent)]';

/** HTML waitlist service options; stored as the entry note. */
const WAITLIST_SERVICES = [
  'Wellness check',
  'Grooming',
  'Vaccination',
  'Dental check',
  'Sick-pet consult',
];

const STAGE_TONE: Record<QueueStage, keyof typeof BADGE_TONE> = {
  waiting: 'amber',
  inRoom: 'blue',
  done: 'green',
};

const NEXT_STAGE_ACTION: Record<'waiting' | 'inRoom', { label: string; stage: QueueStage }> = {
  waiting: { label: 'Call to room', stage: 'inRoom' },
  inRoom: { label: 'Complete visit', stage: 'done' },
};

function petOf(pets: Pet[], petId: string): Pet | undefined {
  return pets.find((p) => p.id === petId);
}

export default function CheckinScreen({
  initialEntries,
  initialWaitlist,
  initialTodayAppts,
  pets,
  services,
}: {
  initialEntries: WaitingEntry[];
  initialWaitlist: WaitlistEntry[];
  initialTodayAppts: Appointment[];
  pets: Pet[];
  services: Service[];
}) {
  const [entries, setEntries] = useState<WaitingEntry[]>(initialEntries);
  const [waitlist, setWaitlist] = useState<WaitlistEntry[]>(initialWaitlist);
  const [todayAppts, setTodayAppts] = useState<Appointment[]>(initialTodayAppts);
  // Fresh server props on navigation / revalidation replace local state
  // (own mutations already match server truth via return values).
  // Render-phase adjustment (React's documented prop-change pattern):
  // an effect-based sync trips the set-state-in-effect lint rule.
  const [prevEntries, setPrevEntries] = useState(initialEntries);
  if (prevEntries !== initialEntries) {
    setPrevEntries(initialEntries);
    setEntries(initialEntries);
  }
  const [prevWaitlist, setPrevWaitlist] = useState(initialWaitlist);
  if (prevWaitlist !== initialWaitlist) {
    setPrevWaitlist(initialWaitlist);
    setWaitlist(initialWaitlist);
  }
  const [prevTodayAppts, setPrevTodayAppts] = useState(initialTodayAppts);
  if (prevTodayAppts !== initialTodayAppts) {
    setPrevTodayAppts(initialTodayAppts);
    setTodayAppts(initialTodayAppts);
  }
  const [toast, setToast] = useState<Toast | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [wlPet, setWlPet] = useState('');
  const [wlContact, setWlContact] = useState('');
  const [wlService, setWlService] = useState(WAITLIST_SERVICES[0]);
  const [wlBusy, setWlBusy] = useState(false);
  const [wlError, setWlError] = useState<string | null>(null);

  const checkedInIds = new Set(entries.map((e) => e.appointmentId));
  const waitingCount = entries.filter((e) => e.stage !== 'done').length;

  async function run<T>(id: string, fn: () => Promise<T>, done: (value: T) => void) {
    setBusyId(id);
    setError(null);
    try {
      done(await fn());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setBusyId(null);
    }
  }

  const doCheckIn = async (a: Appointment) => {
    setBusyId(a.id);
    setError(null);
    try {
      const r = await checkInAppointment(a.id);
      // Validation failures come back as { ok: false, error } — server
      // action throws are redacted in production, so actions never throw
      // for validation. Surface the message inline (role="alert").
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setEntries((prev) =>
        [...prev, r.entry].sort((x, y) => x.queueNumber - y.queueNumber),
      );
      setToast({
        message: `${petOf(pets, a.petId)?.name ?? 'Pet'} checked in — queue Q${r.entry.queueNumber}.`,
        undo: () =>
          undoCheckIn(a.id).then(() => {
            setEntries((prev) => prev.filter((e) => e.appointmentId !== a.id));
          }),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setBusyId(null);
    }
  };

  const doAdvance = async (e: WaitingEntry) => {
    setBusyId(e.id);
    setError(null);
    try {
      const wasStage = e.stage;
      const r = await advanceQueue(e.id, NEXT_STAGE_ACTION[e.stage as 'waiting' | 'inRoom'].stage);
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setEntries((prev) => prev.map((x) => (x.id === r.entry.id ? r.entry : x)));
      setToast({
        message:
          wasStage === 'waiting'
            ? `Called in.`
            : r.invoice
              ? `Visit complete — invoice ${r.invoice.id} created, Unpaid ${peso(r.invoice.amount)}.`
              : 'Visit complete.',
        undo: () =>
          undoQueueAdvance(e.id).then((back) => {
            if (back.ok) setEntries((prev) => prev.map((x) => (x.id === back.entry.id ? back.entry : x)));
          }),
      });
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : 'Something went wrong.');
    } finally {
      setBusyId(null);
    }
  };

  const clearToast = useCallback(() => setToast(null), []);

  const doJoinWaitlist = async () => {
    setWlBusy(true);
    setWlError(null);
    try {
      const r = await joinWaitlist({ petName: wlPet, contact: wlContact, note: wlService });
      if (!r.ok) {
        setWlError(r.error);
        return;
      }
      setWaitlist((prev) => [...prev, r.entry]);
      setToast({
        message: `${r.entry.petName} joined the waitlist.`,
        undo: () =>
          removeWaitlistEntry(r.entry.id).then(() => {
            setWaitlist((prev) => prev.filter((x) => x.id !== r.entry.id));
          }),
      });
      setWlPet('');
      setWlContact('');
      setWlService(WAITLIST_SERVICES[0]);
    } catch (e) {
      setWlError(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setWlBusy(false);
    }
  };

  const doNotify = (e: WaitlistEntry) =>
    run(`notify-${e.id}`, () => notifyWaitlist(e.id), (next) => {
      setWaitlist((prev) => prev.map((x) => (x.id === next.id ? next : x)));
      setToast({
        message: `${e.petName} notified.`,
        undo: () =>
          unnotifyWaitlist(e.id).then((back) => {
            setWaitlist((prev) => prev.map((x) => (x.id === back.id ? back : x)));
          }),
      });
    });

  const doRemoveWaitlist = (e: WaitlistEntry) =>
    run(`remove-${e.id}`, () => removeWaitlistEntry(e.id), () => {
      setWaitlist((prev) => prev.filter((x) => x.id !== e.id));
      setToast({
        message: `${e.petName} removed from the waitlist.`,
        // Exact restore (same id/notified/addedAt), audit item 5.
        undo: () =>
          restoreWaitlistEntry(e).then((back) => {
            if (back.ok) setWaitlist((prev) => [...prev, back.entry]);
          }),
      });
    });

  return (
    <div>
      <div className={HERO}>
        <div>
          <h1 className={HERO_TITLE}>Check-in &amp; waiting</h1>
          <p className={HERO_SUB}>
            Check families in, run the waiting-room board, and hold a waitlist for fully booked days.
          </p>
        </div>
        <span className={SNAPSHOT}>Live board</span>
      </div>
      {error ? (
        <p role="alert" className="mb-4 text-[12px] font-[700] text-[var(--red,var(--destructive))]">
          {error}
        </p>
      ) : null}

      <div className="grid grid-cols-1 items-start gap-[11px] min-[621px]:gap-[17px] min-[1121px]:grid-cols-[minmax(0,1.45fr)_minmax(300px,.78fr)]">
        <article className={`${CARD} overflow-hidden`}>
          <div className="px-5 pt-5">
            <div className={SECTION_HEAD}>
              <div>
                <h2 className={SECTION_TITLE}>Arriving today</h2>
                <p className={SECTION_SUB}>Confirmed appointments that have not checked in yet.</p>
              </div>
            </div>
          </div>
          {todayAppts.length === 0 ? (
            <p className="m-0 px-5 pb-5 text-[12px] text-[var(--muted)]">
              No arrivals expected today.
            </p>
          ) : (
            <div>
              {todayAppts.map((a) => {
                const svc = services.find((x) => x.id === a.serviceId);
                const staffName =
                  a.staffName ??
                  (() => {
                    try {
                      return getStaffMember(a.staffId).name;
                    } catch {
                      return '';
                    }
                  })();
                const checkedIn = checkedInIds.has(a.id);
                return (
                  <div
                    key={a.id}
                    aria-label={`${petOf(pets, a.petId)?.name ?? 'Pet'}, ${svc?.name ?? 'Visit'}, ${formatTime(a.start)}${checkedIn ? ', checked in' : ''}`}
                    className="grid grid-cols-[53px_34px_minmax(0,1fr)] items-center gap-[14px] border-b border-[var(--line)] p-[14px] last:border-b-0 min-[621px]:grid-cols-[70px_36px_minmax(0,1fr)_auto]"
                  >
                    <div className="text-[11px] font-[820] text-[var(--text)]">
                      {formatTime(a.start)}
                      <span className="mt-[2px] block text-[9px] font-[650] text-[var(--taupe)]">
                        {a.durationMinutes} min
                      </span>
                    </div>
                    <PetPhoto
                      name={petOf(pets, a.petId)?.name ?? 'Pet'}
                      photoUrl={petOf(pets, a.petId)?.photoUrl}
                      size={36}
                      radius={11}
                      decorative
                    />
                    <div className="min-w-0">
                      <strong className="block truncate text-[12px] font-[800] text-[var(--title)]">
                        {petOf(pets, a.petId)?.name ?? 'Pet'}
                      </strong>
                      <span className="mt-px block text-[10px] font-[720] text-[var(--text)] [overflow-wrap:anywhere]">
                        {a.serviceName ?? svc?.name ?? 'Visit'}
                      </span>
                      <span className="mt-[3px] block truncate text-[10px] text-[var(--muted)]">
                        {staffName}
                      </span>
                    </div>
                    <span className="col-start-3 justify-self-start min-[621px]:col-start-auto min-[621px]:justify-self-end">
                      {checkedIn ? (
                        <span className={`${BADGE} ${BADGE_TONE.green}`}>
                          <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
                          Checked in
                        </span>
                      ) : (
                        <PrimaryButton
                          label="Check in"
                          disabled={busyId === a.id}
                          onClick={() => doCheckIn(a)}
                        />
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </article>

        <article className={CARD_PAD}>
          <div className={SECTION_HEAD}>
            <div>
              <h2 className={SECTION_TITLE}>Waitlist</h2>
              <p className={SECTION_SUB}>
                Today is fully booked — families waiting for a slot to open.
              </p>
            </div>
            <span className={`${BADGE} ${BADGE_TONE.amber} shrink-0`}>
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
              {waitlist.length} waiting
            </span>
          </div>
          {waitlist.length > 0 ? (
            <div>
              {waitlist.map((w) => (
                <div
                  key={w.id}
                  aria-label={`${w.petName} on the waitlist${w.notified ? ', notified' : ''}`}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-[10px] border-b border-[var(--line)] py-[10px] last:border-b-0"
                >
                  <div className="min-w-0">
                    <strong className="block text-[11.5px] font-[700] text-[var(--title)] [overflow-wrap:anywhere]">
                      {w.petName}
                    </strong>
                    <span className="mt-[2px] block text-[9.5px] text-[var(--muted)] [overflow-wrap:anywhere]">
                      {w.contact}
                      {w.note ? ` · ${w.note}` : ''}
                    </span>
                  </div>
                  <span className="flex shrink-0 flex-wrap items-center justify-end gap-[7px]">
                    {w.notified ? (
                      <>
                        <span className={`${BADGE} ${BADGE_TONE.green}`}>
                          <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
                          Notified
                        </span>
                        <SecondaryButton
                          label="Undo notify"
                          disabled={busyId === `notify-${w.id}`}
                          onClick={() =>
                            run(`notify-${w.id}`, () => unnotifyWaitlist(w.id), (back) => {
                              setWaitlist((prev) => prev.map((x) => (x.id === back.id ? back : x)));
                            })
                          }
                        />
                      </>
                    ) : (
                      <SecondaryButton
                        label="Notify"
                        disabled={busyId === `notify-${w.id}`}
                        onClick={() => doNotify(w)}
                      />
                    )}
                    <SecondaryButton
                      label="Remove"
                      disabled={busyId === `remove-${w.id}`}
                      onClick={() => doRemoveWaitlist(w)}
                    />
                  </span>
                </div>
              ))}
            </div>
          ) : null}
          <div className="mt-[14px] grid grid-cols-1 gap-3 min-[621px]:grid-cols-2">
            <label className={FIELD10} htmlFor="wl-pet">
              Pet name
              <input
                id="wl-pet"
                type="text"
                value={wlPet}
                onChange={(e) => setWlPet(e.target.value)}
                className={CONTROL15}
                autoComplete="off"
                placeholder="e.g. Rocky"
              />
            </label>
            <label className={FIELD10} htmlFor="wl-service">
              Service
              <select
                id="wl-service"
                value={wlService}
                onChange={(e) => setWlService(e.target.value)}
                className={CONTROL15}
              >
                {WAITLIST_SERVICES.map((svc) => (
                  <option key={svc}>{svc}</option>
                ))}
              </select>
            </label>
            <label className={`${FIELD10} min-[621px]:col-span-2`} htmlFor="wl-contact">
              Contact number
              <input
                id="wl-contact"
                type="tel"
                value={wlContact}
                onChange={(e) => setWlContact(e.target.value)}
                className={CONTROL15}
                autoComplete="tel"
              />
            </label>
          </div>
          {wlError ? (
            <p role="alert" className="mb-0 mt-3 text-[11px] font-[700] text-[var(--red)]">
              {wlError}
            </p>
          ) : null}
          <div className="mt-3 flex flex-wrap gap-[7px]">
            <PrimaryButton label="Add to waitlist" disabled={wlBusy} onClick={doJoinWaitlist} />
          </div>
        </article>
      </div>

      <article className={`${CARD_PAD} mt-[17px]`}>
        <div className={SECTION_HEAD}>
          <div>
            <h2 className={SECTION_TITLE}>Waiting room board</h2>
            <p className={SECTION_SUB}>Everyone checked in, in the order they arrived.</p>
          </div>
          <span className={`${BADGE} ${BADGE_TONE.blue} shrink-0`}>
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
            {waitingCount} {waitingCount === 1 ? 'pet' : 'pets'} in the room flow
          </span>
        </div>
        {entries.length === 0 ? (
          <div className={`${EMPTY_STATE} text-[15px]`}>
            <strong className="text-[var(--title,var(--ink))]">The waiting room is clear.</strong>
            <br />
            Checked-in pets will appear here.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 min-[621px]:grid-cols-2 min-[861px]:grid-cols-3">
            {entries.map((e) => {
              const a = todayAppts.find((x) => x.id === e.appointmentId);
              const petName = a ? (petOf(pets, a.petId)?.name ?? 'Pet') : 'Pet';
              const svcName = a
                ? (a.serviceName ??
                  services.find((x) => x.id === a.serviceId)?.name ??
                  'Visit')
                : 'Visit';
              const staffName = a
                ? (a.staffName ??
                  (() => {
                    try {
                      return getStaffMember(a.staffId).name;
                    } catch {
                      return '';
                    }
                  })())
                : '';
              const next =
                e.stage === 'waiting' || e.stage === 'inRoom' ? NEXT_STAGE_ACTION[e.stage] : null;
              return (
                <article
                  key={e.id}
                  aria-label={`${petName}, queue Q${e.queueNumber}, ${QUEUE_STAGE_LABEL[e.stage]}`}
                  className={`${CARD} p-[15px] ${e.stage === 'done' ? 'opacity-65' : ''}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <QueueNumber n={e.queueNumber} />
                    <span className={`${BADGE} ${BADGE_TONE[STAGE_TONE[e.stage]]}`}>
                      <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
                      {QUEUE_STAGE_LABEL[e.stage]}
                    </span>
                  </div>
                  <h3 className="mb-0 mt-2 font-[family-name:var(--font-display)] text-[15px] font-[700] leading-[1.25] text-[var(--title)] [overflow-wrap:anywhere]">
                    {petName}
                  </h3>
                  <p className="mb-0 mt-1 text-[12px] text-[var(--muted)] [overflow-wrap:anywhere]">
                    {svcName}
                    {staffName ? ` · ${staffName}` : ''}
                  </p>
                  <p className="mb-0 mt-1 text-[12px] text-[var(--muted)]">
                    {e.stage === 'inRoom'
                      ? `In progress · checked in ${formatTime(e.checkedInAt)}`
                      : e.stage === 'done'
                        ? `Completed · checked in ${formatTime(e.checkedInAt)}`
                        : `Checked in ${formatTime(e.checkedInAt)}`}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-[7px]">
                    {next ? (
                      e.stage === 'waiting' ? (
                        <PrimaryButton
                          label={next.label}
                          disabled={busyId === e.id}
                          onClick={() => doAdvance(e)}
                        />
                      ) : (
                        <SecondaryButton
                          label={next.label}
                          disabled={busyId === e.id}
                          onClick={() => doAdvance(e)}
                        />
                      )
                    ) : (
                      <SecondaryButton
                        label="Bring back"
                        disabled={busyId === e.id}
                        onClick={() =>
                          run(`undo-${e.id}`, () => undoQueueAdvance(e.id), (back) => {
                            if (back.ok) setEntries((prev) => prev.map((x) => (x.id === back.entry.id ? back.entry : x)));
                            else setError(back.error);
                          })
                        }
                      />
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </article>

      {toast ? (
        <UndoToast
          message={toast.message}
          onUndo={() => {
            const undo = toast.undo;
            setToast(null);
            if (undo) void undo();
          }}
          onDone={clearToast}
        />
      ) : null}
    </div>
  );
}
