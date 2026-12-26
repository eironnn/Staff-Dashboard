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
  APPT_STATUS_LABEL,
  QUEUE_STAGE_LABEL,
  formatTime,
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
import {
  Chip,
  PrimaryButton,
  SecondaryButton,
  StatStrip,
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
      className="text-[21px] font-[820] leading-none tracking-[-.02em] text-[var(--title,var(--ink))]"
    >
      #{n}
    </span>
  );
}

const STAGE_TONE: Record<QueueStage, keyof typeof BADGE_TONE> = {
  waiting: 'amber',
  inRoom: 'blue',
  done: 'green',
};

const NEXT_STAGE_ACTION: Record<'waiting' | 'inRoom', { label: string; stage: QueueStage }> = {
  waiting: { label: 'Call in', stage: 'inRoom' },
  inRoom: { label: 'Mark done', stage: 'done' },
};

function petOf(pets: Pet[], petId: string): Pet | undefined {
  return pets.find((p) => p.id === petId);
}

function apptLine(pets: Pet[], services: Service[], a: Appointment): string {
  const pet = petOf(pets, a.petId);
  const service = services.find((x) => x.id === a.serviceId);
  return `${formatTime(a.start)} · ${service?.name ?? 'Visit'}${pet ? ` · ${pet.name}` : ''}`;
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
  const [wlNote, setWlNote] = useState('');
  const [wlBusy, setWlBusy] = useState(false);
  const [wlError, setWlError] = useState<string | null>(null);

  const checkedInIds = new Set(entries.map((e) => e.appointmentId));
  const arrivals = todayAppts.filter((a) => !checkedInIds.has(a.id));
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
        message: `${petOf(pets, a.petId)?.name ?? 'Pet'} checked in — queue #${r.entry.queueNumber}.`,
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
      const r = await joinWaitlist({ petName: wlPet, contact: wlContact, note: wlNote });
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
      setWlNote('');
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

      <StatStrip
        stats={[
          { icon: 'clock', value: String(arrivals.length), label: 'Arrivals today', hint: 'Confirmed, not checked in yet' },
          { icon: 'checkCircle', value: String(waitingCount), label: 'In the clinic', hint: 'Waiting or in a room' },
          { icon: 'bell', value: String(waitlist.filter((w) => !w.notified).length), label: 'On waitlist', hint: 'Not notified yet' },
        ]}
      />

      <div className="grid grid-cols-1 items-start gap-[11px] min-[901px]:grid-cols-[minmax(0,1.45fr)_minmax(300px,.78fr)] min-[901px]:gap-[17px]">
        <article className={`${CARD} overflow-hidden`}>
          <div className="px-5 pt-5">
            <div className={SECTION_HEAD}>
              <div>
                <h2 className={SECTION_TITLE}>Arriving today</h2>
                <p className={SECTION_SUB}>Confirmed appointments that have not checked in yet.</p>
              </div>
            </div>
          </div>
          {arrivals.length === 0 ? (
            <p className="m-0 px-5 pb-5 text-[12px] text-[var(--muted)]">
              No more arrivals today — everyone expected is checked in.
            </p>
          ) : (
            <div>
              {todayAppts.map((a) =>
                checkedInIds.has(a.id) ? null : (
                  <div
                    key={a.id}
                    aria-label={`Check in ${petOf(pets, a.petId)?.name ?? 'pet'}, ${apptLine(pets, services, a)}`}
                    className="grid grid-cols-[53px_34px_minmax(0,1fr)] items-center gap-[14px] border-b border-[var(--line)] p-[14px] last:border-b-0 min-[621px]:grid-cols-[70px_36px_minmax(0,1fr)_auto]"
                  >
                    <div className="text-[11px] font-[820] text-[var(--text,var(--ink))]">
                      {formatTime(a.start)}
                      <span className="mt-[2px] block text-[9px] font-[650] text-[var(--taupe)]">
                        {APPT_STATUS_LABEL[a.status]}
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
                      <strong className="block truncate text-[12px] font-[800] text-[var(--title,var(--ink))]">
                        {petOf(pets, a.petId)?.name ?? 'Pet'}
                      </strong>
                      <span className="mt-px block text-[11px] font-[720] text-[var(--text,var(--ink))] [overflow-wrap:anywhere]">
                        {services.find((x) => x.id === a.serviceId)?.name ?? 'Visit'}
                      </span>
                      <span className="mt-[3px] block truncate text-[10px] text-[var(--muted)]">
                        {apptLine(pets, services, a)}
                      </span>
                    </div>
                    <span className="col-start-3 justify-self-start min-[621px]:col-start-auto min-[621px]:justify-self-end">
                      <PrimaryButton
                        compact
                        label="Check in"
                        disabled={busyId === a.id}
                        onClick={() => doCheckIn(a)}
                      />
                    </span>
                  </div>
                ),
              )}
            </div>
          )}
        </article>

        <article className={CARD_PAD}>
          <div className={SECTION_HEAD}>
            <div>
              <h2 className={SECTION_TITLE}>Waitlist</h2>
              <p className={SECTION_SUB}>
                For fully booked days — join the waitlist and we will call if a slot opens.
              </p>
            </div>
            <span className={`${BADGE} ${BADGE_TONE.amber} shrink-0`}>
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
              {waitlist.filter((w) => !w.notified).length} waiting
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
                    <strong className="block text-[11.5px] font-[800] text-[var(--title,var(--ink))] [overflow-wrap:anywhere]">
                      {w.petName}
                    </strong>
                    <span className="mt-[2px] block text-[10px] text-[var(--muted)] [overflow-wrap:anywhere]">
                      {w.contact}
                      {w.note ? ` · ${w.note}` : ''}
                    </span>
                  </div>
                  <span className="flex shrink-0 flex-col items-end gap-2">
                    {w.notified ? (
                      <>
                        <Chip label="Notified" />
                        <SecondaryButton
                          compact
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
                        compact
                        label="Notify"
                        disabled={busyId === `notify-${w.id}`}
                        onClick={() => doNotify(w)}
                      />
                    )}
                    <SecondaryButton
                      compact
                      label="Remove"
                      disabled={busyId === `remove-${w.id}`}
                      onClick={() => doRemoveWaitlist(w)}
                    />
                  </span>
                </div>
              ))}
              <p className="mb-0 mt-2 text-[11px] text-[var(--taupe)]">Notifying is recorded here.</p>
            </div>
          ) : null}
          <div className="mt-[14px] grid gap-3">
            <label className={FIELD} htmlFor="wl-pet">
              Pet&apos;s name
              <input
                id="wl-pet"
                type="text"
                value={wlPet}
                onChange={(e) => setWlPet(e.target.value)}
                className={CONTROL}
                autoComplete="off"
                placeholder="e.g. Rocky"
              />
            </label>
            <label className={FIELD} htmlFor="wl-contact">
              Contact number
              <input
                id="wl-contact"
                type="tel"
                value={wlContact}
                onChange={(e) => setWlContact(e.target.value)}
                className={CONTROL}
                autoComplete="tel"
              />
            </label>
            <label className={FIELD} htmlFor="wl-note">
              Note (optional)
              <input
                id="wl-note"
                type="text"
                value={wlNote}
                onChange={(e) => setWlNote(e.target.value)}
                className={CONTROL}
                autoComplete="off"
              />
            </label>
            {wlError ? (
              <p role="alert" className="m-0 text-[12px] font-[700] text-[var(--red,var(--destructive))]">
                {wlError}
              </p>
            ) : null}
            <div>
              <PrimaryButton label="Join waitlist" disabled={wlBusy} onClick={doJoinWaitlist} />
            </div>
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
          <div className={EMPTY_STATE}>
            <strong className="text-[var(--title,var(--ink))]">The waiting room is clear.</strong>
            <br />
            Checked-in pets will appear here.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 min-[621px]:grid-cols-2 min-[901px]:grid-cols-3">
            {entries.map((e) => {
              const a = todayAppts.find((x) => x.id === e.appointmentId);
              const petName = a ? (petOf(pets, a.petId)?.name ?? 'Pet') : 'Pet';
              const line = a ? apptLine(pets, services, a) : 'Checked in';
              const next =
                e.stage === 'waiting' || e.stage === 'inRoom' ? NEXT_STAGE_ACTION[e.stage] : null;
              return (
                <article
                  key={e.id}
                  aria-label={`${petName}, queue number ${e.queueNumber}, ${QUEUE_STAGE_LABEL[e.stage]}`}
                  className={`${CARD} p-[15px] ${e.stage === 'done' ? 'opacity-60' : ''}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <QueueNumber n={e.queueNumber} />
                    <span className={`${BADGE} ${BADGE_TONE[STAGE_TONE[e.stage]]}`}>
                      <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
                      {QUEUE_STAGE_LABEL[e.stage]}
                    </span>
                  </div>
                  <div className="mt-2 flex items-center gap-[10px]">
                    <PetPhoto
                      name={petName}
                      photoUrl={a ? petOf(pets, a.petId)?.photoUrl : undefined}
                      size={36}
                      radius={11}
                      decorative
                    />
                    <h3 className="m-0 min-w-0 text-[15px] font-[700] leading-[1.25] text-[var(--title,var(--ink))] [overflow-wrap:anywhere]">
                      {petName}
                    </h3>
                  </div>
                  <p className="mb-0 mt-2 text-[12px] text-[var(--muted)] [overflow-wrap:anywhere]">{line}</p>
                  <div className="mt-3 flex flex-wrap gap-[7px]">
                    {next ? (
                      <SecondaryButton
                        compact
                        label={next.label}
                        disabled={busyId === e.id}
                        onClick={() => doAdvance(e)}
                      />
                    ) : (
                      <SecondaryButton
                        compact
                        label="Undo completion"
                        disabled={busyId === e.id}
                        onClick={() =>
                          run(`undo-${e.id}`, () => undoQueueAdvance(e.id), (back) => {
                            if (back.ok) setEntries((prev) => prev.map((x) => (x.id === back.entry.id ? back.entry : x)));
                            else setError(back.error);
                          })
                        }
                      />
                    )}
                    {e.stage === 'inRoom' ? (
                      <SecondaryButton
                        compact
                        label="Back to waiting"
                        disabled={busyId === e.id}
                        onClick={() =>
                          run(`undo-${e.id}`, () => undoQueueAdvance(e.id), (back) => {
                            if (back.ok) setEntries((prev) => prev.map((x) => (x.id === back.entry.id ? back.entry : x)));
                            else setError(back.error);
                          })
                        }
                      />
                    ) : null}
                  </div>
                </article>
              );
            })}
          </div>
        )}
        <p className="mb-0 mt-3 text-[11px] text-[var(--taupe)]">
          Queue numbers are handed out in check-in order. Waiting → In room → Done.
        </p>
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
