// Availability — client screen. The roster and each member's week are
// seeded per request by page.tsx (server-wrapper pattern): saves made here
// must survive navigation and reload, which the client bundle's stale seed
// copy could never show.
//
// F2: the undo snapshot is the SAVED state held in state (savedDays),
// never the client-bundle getter and never the toast: the persistent
// "Undo saved changes" button therefore works after the 8s toast expires.
'use client';

import { useState } from 'react';
import type { DayHours, TeamMember } from '@/lib/data';
import { restoreWeeklyHours, updateWeeklyHours } from '@/lib/actions';
import { UndoToast } from '@/components/UndoToast';
import { Avatar, Icon, PrimaryButton, SecondaryButton } from '@/components/ui';
import {
  BADGE,
  BADGE_TONE,
  CARD,
  CARD_PAD,
  HERO,
  HERO_SUB,
  HERO_TITLE,
  SECTION_TITLE,
  SNAPSHOT,
} from '@/components/ui/html';

const DAYS_FULL = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];

/** HTML staff role labels. */
const ROLE_TEXT: Record<TeamMember['role'], string> = {
  vet: 'Veterinarian',
  vetAssistant: 'Vet assistant',
  groomer: 'Groomer',
};

function DayEditor({
  d,
  booked,
  onChange,
  onCopyToAll,
}: {
  d: DayHours;
  booked: number;
  onChange: (next: DayHours) => void;
  onCopyToAll: () => void;
}) {
  const dayName = DAYS_FULL[d.day];
  return (
    <div
      className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-[10px] rounded-[16px] border p-[13px] min-[621px]:grid-cols-[132px_minmax(0,1fr)_auto] min-[621px]:gap-[14px] min-[621px]:px-4 min-[621px]:py-[14px] ${
        d.enabled
          ? 'border-[var(--line)] bg-[var(--raised)]'
          : 'border-dashed border-[var(--line)] bg-transparent'
      }`}
    >
      <div className="grid content-center gap-[3px]">
        <div className="text-[13px] font-[850] text-[var(--title)]">{dayName}</div>
        <div className="text-[10px] font-[650] text-[var(--muted)]">
          {booked > 0
            ? `${booked} booked ${booked === 1 ? 'visit' : 'visits'}`
            : 'No bookings yet'}
        </div>
      </div>
      <div className="col-span-full row-start-2 grid gap-[9px] min-[621px]:col-span-1 min-[621px]:row-start-auto">
        {d.enabled ? (
          <>
            {d.blocks.map((b, i) => (
              <div
                key={i}
                className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_44px] items-center gap-[6px] min-[621px]:grid-cols-[minmax(120px,1fr)_auto_minmax(120px,1fr)_44px] min-[621px]:gap-2"
              >
                <label>
                  <span className="sr-only">{dayName} start time</span>
                  <input
                    type="time"
                    value={b.start}
                    onChange={(e) => {
                      const blocks = d.blocks.map((x, j) =>
                        j === i ? { ...x, start: e.target.value } : x,
                      );
                      onChange({ ...d, blocks });
                    }}
                    className="h-[46px] w-full min-w-0 rounded-[11px] border border-[var(--line)] bg-[var(--field)] px-[10px] text-[12.5px] font-[720] text-[var(--text)] outline-none focus:border-[var(--brand)] focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--brand)_15%,transparent)]"
                    style={{ colorScheme: 'light dark' }}
                  />
                </label>
                <span className="text-[11px] font-[700] text-[var(--muted)]">to</span>
                <label>
                  <span className="sr-only">{dayName} end time</span>
                  <input
                    type="time"
                    value={b.end}
                    onChange={(e) => {
                      const blocks = d.blocks.map((x, j) =>
                        j === i ? { ...x, end: e.target.value } : x,
                      );
                      onChange({ ...d, blocks });
                    }}
                    className="h-[46px] w-full min-w-0 rounded-[11px] border border-[var(--line)] bg-[var(--field)] px-[10px] text-[12.5px] font-[720] text-[var(--text)] outline-none focus:border-[var(--brand)] focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--brand)_15%,transparent)]"
                    style={{ colorScheme: 'light dark' }}
                  />
                </label>
                <button
                  type="button"
                  aria-label={`Remove ${dayName} time block`}
                  onClick={() => {
                    const blocks = d.blocks.filter((_, j) => j !== i);
                    onChange(
                      blocks.length === 0
                        ? {
                            ...d,
                            enabled: false,
                            blocks: [{ start: '09:00', end: '18:00' }],
                          }
                        : { ...d, blocks },
                    );
                  }}
                  className="grid h-[44px] w-[44px] place-items-center rounded-[11px] border border-[var(--line)] bg-[var(--card)] text-[var(--muted)] transition-[border-color,color,transform] duration-150 hover:border-[color-mix(in_srgb,var(--red)_35%,var(--line))] hover:text-[var(--red)] active:scale-[.98]"
                >
                  <Icon name="close" size={16} />
                </button>
              </div>
            ))}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const last = d.blocks[d.blocks.length - 1];
                  const start = last && last.end < '17:00' ? last.end : '09:00';
                  const end = start < '17:00' ? '18:00' : '19:00';
                  onChange({ ...d, blocks: [...d.blocks, { start, end }] });
                }}
                className="inline-flex min-h-[44px] items-center justify-center gap-[7px] whitespace-nowrap rounded-[11px] border border-[var(--line)] bg-[var(--card)] px-[14px] text-[12px] font-[800] text-[var(--text)] transition-[border-color,transform] duration-150 hover:border-[var(--taupe)] active:scale-[.98]"
              >
                <Icon name="plus" size={14} />
                Add time block
              </button>
              <button
                type="button"
                onClick={onCopyToAll}
                className="min-h-[44px] px-2 text-[11px] font-[800] text-[var(--accent-text)]"
              >
                Copy to all days
              </button>
            </div>
          </>
        ) : (
          <div className="flex min-h-[46px] items-center text-[11px] font-[700] text-[var(--muted)]">
            Day off — flip the switch to add hours
          </div>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={d.enabled}
        aria-label={`${dayName} availability`}
        onClick={() =>
          onChange({
            ...d,
            enabled: !d.enabled,
            blocks:
              !d.enabled && d.blocks.length === 0
                ? [{ start: '09:00', end: '18:00' }]
                : d.blocks,
          })
        }
        className="relative flex h-[44px] w-[78px] shrink-0 items-center rounded-full border px-[13px] text-[11px] font-[850] transition-[background,color,border-color] duration-[180ms] min-[621px]:h-[46px] min-[621px]:w-[84px]"
        style={{
          borderColor: d.enabled ? 'var(--green)' : 'var(--line)',
          background: d.enabled ? 'var(--green)' : 'var(--field)',
          color: d.enabled ? '#fff' : 'var(--muted)',
          justifyContent: d.enabled ? 'flex-start' : 'flex-end',
        }}
      >
        {d.enabled ? 'On' : 'Off'}
        <span
          className="absolute top-1/2 grid h-[34px] w-[34px] -translate-y-1/2 place-items-center rounded-full border"
          style={{
            left: d.enabled ? 'calc(100% - 39px)' : 5,
            background: d.enabled ? '#fff' : 'var(--card)',
            borderColor: d.enabled ? 'transparent' : 'var(--line)',
            color: d.enabled ? 'var(--green)' : 'var(--taupe)',
            boxShadow: '0 2px 6px rgba(42,26,14,.16)',
            transition: 'left 180ms ease-out',
          }}
          aria-hidden="true"
        >
          <Icon name={d.enabled ? 'check' : 'close'} size={15} />
        </span>
      </button>
    </div>
  );
}

export default function AvailabilityScreen({
  initialStaff,
  initialDaysByStaff,
  editableStaffIds,
  bookedByStaff,
}: {
  initialStaff: TeamMember[];
  initialDaysByStaff: Record<string, DayHours[]>;
  /** Server-computed: admin edits everyone; doctor/staff edit only
   *  themselves (availabilityOwn vs availabilityOthers). */
  editableStaffIds: string[];
  /** Booked visits per staff member per weekday (Mon = 0). */
  bookedByStaff: Record<string, number[]>;
}) {
  const staff = initialStaff.filter((m) => editableStaffIds.includes(m.id));
  const [staffId, setStaffId] = useState(staff[0]?.id ?? '');
  const [days, setDays] = useState<DayHours[]>(() =>
    staff[0] ? (initialDaysByStaff[staff[0].id] ?? []) : [],
  );
  const [savedDays, setSavedDays] = useState<DayHours[]>(() =>
    staff[0] ? (initialDaysByStaff[staff[0].id] ?? []) : [],
  );
  // Saved weeks per member, so switching back after a save shows the
  // saved week, not the stale server-prop snapshot.
  const [savedByStaff, setSavedByStaff] =
    useState<Record<string, DayHours[]>>(initialDaysByStaff);
  const [undoSnapshot, setUndoSnapshot] = useState<DayHours[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; undo: () => Promise<void> } | null>(null);

  function pick(id: string) {
    const next = savedByStaff[id] ?? initialDaysByStaff[id] ?? [];
    setStaffId(id);
    setDays(next);
    setSavedDays(next);
    setUndoSnapshot(null);
    setSaved(false);
    setError(null);
  }

  async function restoreTo(snapshot: DayHours[]) {
    await restoreWeeklyHours(staffId, snapshot);
    setDays(snapshot);
    setSavedDays(snapshot);
    setSavedByStaff((prev) => ({ ...prev, [staffId]: snapshot }));
    setSaved(false);
    setUndoSnapshot(null);
  }

  async function saveWeek(nextDays: DayHours[], message: string) {
    const prevDays: DayHours[] = structuredClone(savedDays);
    setBusy(true);
    setError(null);
    try {
      await updateWeeklyHours(staffId, nextDays);
      setDays(nextDays);
      setSavedDays(nextDays);
      setSavedByStaff((prev) => ({ ...prev, [staffId]: nextDays }));
      setUndoSnapshot(prevDays);
      setSaved(true);
      setToast({
        message,
        undo: async () => {
          await restoreTo(prevDays);
        },
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save availability.');
    } finally {
      setBusy(false);
    }
  }

  async function undoSavedChanges() {
    if (!undoSnapshot || busy) return;
    setBusy(true);
    setError(null);
    try {
      await restoreTo(undoSnapshot);
      setToast(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not undo saved changes.');
    } finally {
      setBusy(false);
    }
  }

  const member = staffId ? staff.find((m) => m.id === staffId) : undefined;

  if (!member) {
    return (
      <>
        <div className={HERO}>
          <div>
            <h1 className={HERO_TITLE}>Availability</h1>
            <p className={HERO_SUB}>
              Pick a person, flip the days on or off, and set the hours —
              changes apply right away.
            </p>
          </div>
          <span className={SNAPSHOT}>Changes apply right away</span>
        </div>
        <div className={CARD_PAD}>
          <p className="m-0 text-[12px] text-[var(--muted)]">
            No active team members. Invite or reactivate someone from Admin →
            Team first.
          </p>
        </div>
      </>
    );
  }

  const availableCount = days.filter((d) => d.enabled).length;
  const booked = bookedByStaff[member.id] ?? [0, 0, 0, 0, 0, 0, 0];

  function quickSet(preset: 'weekdays' | 'allweek' | 'clear') {
    const nextDays = days.map((d, index) => {
      if (preset === 'clear' || (preset === 'weekdays' && index >= 5)) {
        return { ...d, enabled: false, blocks: [{ start: '09:00', end: '18:00' }] };
      }
      return { ...d, enabled: true, blocks: [{ start: '09:00', end: '18:00' }] };
    });
    const message =
      preset === 'clear'
        ? `Week cleared for ${member!.name}`
        : preset === 'weekdays'
          ? `Weekdays 9:00–6:00 set for ${member!.name}`
          : `Every day 9:00–6:00 set for ${member!.name}`;
    void saveWeek(nextDays, message);
  }

  return (
    <>
      <div className={HERO}>
        <div>
          <h1 className={HERO_TITLE}>Availability</h1>
          <p className={HERO_SUB}>
            Pick a person, flip the days on or off, and set the hours —
            changes apply right away.
          </p>
        </div>
        <span className={SNAPSHOT}>Changes apply right away</span>
      </div>

      <div className="grid grid-cols-1 items-start gap-[15px] min-[861px]:grid-cols-[250px_minmax(0,1fr)]">
        <aside
          className={`${CARD} p-[10px]`}
          aria-label="Choose a team member"
        >
          <div className="grid gap-[3px] max-[860px]:grid-cols-1" role="radiogroup" aria-label="Select team member">
            {staff.map((s) => {
              const active = s.id === staffId;
              const memberDays = active
                ? days
                : (savedByStaff[s.id] ?? initialDaysByStaff[s.id] ?? []);
              const onCount = memberDays.filter((d) => d.enabled).length;
              return (
                <button
                  key={s.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => pick(s.id)}
                  className="grid min-h-[62px] w-full grid-cols-[42px_minmax(0,1fr)] items-center gap-[11px] rounded-[14px] p-[13px] text-left transition-[background,transform] duration-150 active:scale-[.99]"
                  style={
                    active
                      ? {
                          background: 'var(--grad-tint)',
                          boxShadow: 'inset 3px 0 var(--brand)',
                        }
                      : undefined
                  }
                >
                  <Avatar src={s.photoUrl} name={s.name} initials={s.initials} size={40} decorative />
                  <span className="grid min-w-0 content-center">
                    <strong
                      className="block truncate text-[11px] leading-[1.25]"
                      style={{ color: active ? 'var(--title)' : undefined }}
                    >
                      {s.name}
                    </strong>
                    <span
                      className="mt-[2px] block text-[9px] leading-[1.25] text-[var(--muted)]"
                      style={{ color: active ? 'var(--text)' : undefined }}
                    >
                      {ROLE_TEXT[s.role]}
                    </span>
                    <span className="mt-[2px] block text-[9.5px] font-[800] leading-[1.25] text-[var(--green)]">
                      {onCount} of 7 days on
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </aside>

        <article className={`${CARD} overflow-visible`}>
          <div className="flex items-center justify-between gap-[14px] border-b border-[var(--line)] px-5 py-[18px] max-[620px]:p-[15px]">
            <div className="min-w-0">
              <h2 className={SECTION_TITLE}>{member.name}</h2>
              <p className="mb-0 mt-[3px] text-[10px] text-[var(--muted)]">
                {ROLE_TEXT[member.role]} · flip a day on or off, then set the
                hours
              </p>
            </div>
            <span
              className={`${BADGE} ${availableCount < 4 ? BADGE_TONE.amber : BADGE_TONE.green} shrink-0`}
            >
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
              {availableCount} of 7 days on
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 border-b border-[var(--line)] bg-[var(--field)] px-4 py-3 max-[620px]:px-3 max-[620px]:py-[11px]">
            <span className="text-[10px] font-[850] text-[var(--muted)]">
              Quick set
            </span>
            {(
              [
                ['weekdays', 'Weekdays 9–6'],
                ['allweek', 'Every day 9–6'],
                ['clear', 'Clear week'],
              ] as const
            ).map(([preset, label]) => (
              <button
                key={preset}
                type="button"
                disabled={busy}
                onClick={() => quickSet(preset)}
                className="inline-flex min-h-[44px] items-center justify-center rounded-full border border-[var(--line)] bg-[var(--card)] px-[15px] text-[12px] font-[800] text-[var(--text)] transition-[border-color,transform] duration-150 hover:border-[var(--taupe)] active:scale-[.98] disabled:opacity-50"
              >
                {label}
              </button>
            ))}
          </div>
          <div className="grid gap-[10px] px-4 py-[14px] max-[620px]:p-3" aria-live="polite">
            {days.map((d) => (
              <DayEditor
                key={d.day}
                d={d}
                booked={booked[d.day] ?? 0}
                onChange={(next) => {
                  setDays((prev) => prev.map((x) => (x.day === d.day ? next : x)));
                  setSaved(false);
                }}
                onCopyToAll={() => {
                  setDays((prev) =>
                    prev.map((x) => ({
                      ...x,
                      enabled: d.enabled,
                      blocks: structuredClone(d.blocks),
                    })),
                  );
                  setSaved(false);
                }}
              />
            ))}
          </div>
          <p className="mx-4 mb-4 mt-0 rounded-[11px] bg-[var(--blue-bg)] px-3 py-[11px] text-[10px] text-[var(--blue)] max-[620px]:mx-3 max-[620px]:mb-3">
            Quick set fills a whole week in one tap. Copy a day to reuse its
            hours everywhere, and add a second time block for split shifts or
            breaks.
          </p>
          <div className="px-4 pb-4 max-[620px]:px-3 max-[620px]:pb-3">
            {error ? (
              <p className="mb-3 mt-0 text-[11px] font-[700] text-[var(--red)]" role="alert">
                {error}
              </p>
            ) : null}
            {saved ? (
              <p className="mb-3 mt-0 flex items-center gap-2 text-[11px] text-[var(--green)]" role="status">
                <Icon name="checkCircle" size={16} /> Availability saved.
              </p>
            ) : null}
            <div className="flex flex-wrap gap-[7px]">
              <PrimaryButton
                label="Save availability"
                disabled={busy}
                onClick={() => void saveWeek(days, 'Availability saved.')}
              />
              {saved && undoSnapshot ? (
                <SecondaryButton
                  label="Undo saved changes"
                  disabled={busy}
                  onClick={() => void undoSavedChanges()}
                />
              ) : null}
            </div>
          </div>
        </article>
      </div>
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
