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
  DataRow,
  PrimaryButton,
  RowList,
  SecondaryButton,
  SectionHeader,
  SoftCard,
  StatStrip,
  PetPhoto,
} from '@/components/ui';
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
      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[17px] font-bold"
      style={{ background: 'var(--chip-bg)', color: 'var(--terracotta-deep)' }}
    >
      {n}
    </span>
  );
}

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

  const inputCls =
    't-body mt-1 block min-h-[44px] w-full px-3 outline-none';
  const inputStyle = { background: 'var(--field-bg)', borderRadius: 12 } as const;

  return (
    <div>
      <h1 className="t-large-title pb-2 pt-6">Check-in</h1>
      {error ? (
        <p role="alert" className="t-footnote pb-2 font-semibold" style={{ color: 'var(--destructive)' }}>
          {error}
        </p>
      ) : null}

      <StatStrip
        stats={[
          { icon: 'clock', value: String(arrivals.length), label: 'Arrivals today' },
          { icon: 'checkCircle', value: String(waitingCount), label: 'In the clinic' },
          { icon: 'bell', value: String(waitlist.filter((w) => !w.notified).length), label: 'On waitlist' },
        ]}
      />

      <SectionHeader title="Arrivals" icon="clipboard" />
      {arrivals.length === 0 ? (
        <SoftCard>
          <p className="t-body" style={{ color: 'var(--ink-soft)' }}>
            No more arrivals today — everyone expected is checked in.
          </p>
        </SoftCard>
      ) : (
        <RowList>
          {todayAppts.map((a) =>
            checkedInIds.has(a.id) ? null : (
              <DataRow
                key={a.id}
                leading={<PetPhoto name={petOf(pets, a.petId)?.name ?? 'Pet'} photoUrl={petOf(pets, a.petId)?.photoUrl} decorative />}
                title={petOf(pets, a.petId)?.name ?? 'Pet'}
                subtitle={`${apptLine(pets, services, a)} · ${APPT_STATUS_LABEL[a.status]}`}
                wrapTitle
                label={`Check in ${petOf(pets, a.petId)?.name ?? 'pet'}, ${apptLine(pets, services, a)}`}
                trailing={
                  <PrimaryButton
                    compact
                    label="Check in"
                    disabled={busyId === a.id}
                    onClick={() => doCheckIn(a)}
                  />
                }
              />
            ),
          )}
        </RowList>
      )}

      <SectionHeader title="Waiting room" icon="checkCircle" />
      {entries.length === 0 ? (
        <SoftCard>
          <p className="t-body" style={{ color: 'var(--ink-soft)' }}>
            The waiting room is empty.
          </p>
        </SoftCard>
      ) : (
        <div className="card divide-y divide-[color-mix(in_srgb,var(--taupe)_45%,transparent)] overflow-hidden">
          {entries.map((e) => {
            const a = todayAppts.find((x) => x.id === e.appointmentId);
            const petName = a ? (petOf(pets, a.petId)?.name ?? 'Pet') : 'Pet';
            const line = a ? apptLine(pets, services, a) : 'Checked in';
            const next =
              e.stage === 'waiting' || e.stage === 'inRoom' ? NEXT_STAGE_ACTION[e.stage] : null;
            return (
              <div
                key={e.id}
                className="pressable flex min-h-[48px] w-full flex-wrap items-center gap-3 px-4 py-3"
                aria-label={`${petName}, queue number ${e.queueNumber}, ${QUEUE_STAGE_LABEL[e.stage]}`}
              >
                <QueueNumber n={e.queueNumber} />
                <PetPhoto
                  name={petName}
                  photoUrl={a ? petOf(pets, a.petId)?.photoUrl : undefined}
                  size={36}
                  radius={12}
                  decorative
                />
                <span className="min-w-0 flex-1">
                  <span className="t-headline block">{petName}</span>
                  <span className="t-footnote mt-0.5 block">
                    {line} · {QUEUE_STAGE_LABEL[e.stage]}
                  </span>
                </span>
                <span className="flex w-full shrink-0 flex-row flex-wrap items-center justify-end gap-2 min-[560px]:w-auto min-[560px]:flex-col min-[560px]:items-end">
                  {next ? (
                    <SecondaryButton
                      compact
                      label={next.label}
                      disabled={busyId === e.id}
                      onClick={() => doAdvance(e)}
                    />
                  ) : (
                    <>
                      <Chip label={QUEUE_STAGE_LABEL[e.stage]} />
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
                    </>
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
                </span>
              </div>
            );
          })}
        </div>
      )}
      <p className="t-caption pt-2" style={{ color: 'var(--ink-soft)' }}>
        Queue numbers are handed out in check-in order. Waiting → In room → Done.
      </p>

      <SectionHeader title="Waitlist" icon="bell" />
      <SoftCard>
        <p className="t-body pb-3" style={{ color: 'var(--ink-soft)' }}>
          For fully booked days — join the waitlist and we will call if a slot opens.
        </p>
        <div className="flex flex-col gap-3">
          <div>
            <label className="t-caption font-semibold" htmlFor="wl-pet">
              Pet&apos;s name
            </label>
            <input
              id="wl-pet"
              type="text"
              value={wlPet}
              onChange={(e) => setWlPet(e.target.value)}
              className={inputCls}
              style={inputStyle}
              autoComplete="off"
            />
          </div>
          <div>
            <label className="t-caption font-semibold" htmlFor="wl-contact">
              Contact number
            </label>
            <input
              id="wl-contact"
              type="tel"
              value={wlContact}
              onChange={(e) => setWlContact(e.target.value)}
              className={inputCls}
              style={inputStyle}
              autoComplete="tel"
            />
          </div>
          <div>
            <label className="t-caption font-semibold" htmlFor="wl-note">
              Note (optional)
            </label>
            <input
              id="wl-note"
              type="text"
              value={wlNote}
              onChange={(e) => setWlNote(e.target.value)}
              className={inputCls}
              style={inputStyle}
              autoComplete="off"
            />
          </div>
          {wlError ? (
            <p role="alert" className="t-footnote font-semibold" style={{ color: 'var(--destructive)' }}>
              {wlError}
            </p>
          ) : null}
          <PrimaryButton label="Join waitlist" disabled={wlBusy} onClick={doJoinWaitlist} />
        </div>
      </SoftCard>
      {waitlist.length > 0 ? (
        <div className="pt-3">
          <RowList>
            {waitlist.map((w) => (
              <DataRow
                key={w.id}
                icon="bell"
                title={w.petName}
                subtitle={`${w.contact}${w.note ? ` · ${w.note}` : ''}`}
                wrapTitle
                label={`${w.petName} on the waitlist${w.notified ? ', notified' : ''}`}
                trailing={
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
                }
              />
            ))}
          </RowList>
          <p className="t-caption pt-2" style={{ color: 'var(--ink-soft)' }}>
            Notifying is recorded here.
          </p>
        </div>
      ) : null}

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
