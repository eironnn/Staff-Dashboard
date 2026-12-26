// Availability — client screen. The roster and each member's week are
// seeded per request by page.tsx (server-wrapper pattern): saves made here
// must survive navigation and reload, which the client bundle's stale seed
// copy could never show.
//
// F2: the undo snapshot is the SAVED state held in state (savedDays),
// never the client-bundle getter and never the toast: the persistent
// "Undo saved changes" button therefore works after the 8s toast expires,
// and the "Current:" summary reads the same saved state.
'use client';

import { useState } from 'react';
import {
  ROLE_LABEL,
  WEEKDAY_LABEL,
  availabilitySummaryForDays,
  type DayHours,
  type TeamMember,
} from '@/lib/data';
import { restoreWeeklyHours, updateWeeklyHours } from '@/lib/actions';
import { UndoToast } from '@/components/UndoToast';
import { Avatar, Icon, PrimaryButton, SecondaryButton, SectionHeader } from '@/components/ui';
import { CARD_PAD, HERO_TITLE } from '@/components/ui/html';

function DayEditor({
  d,
  onChange,
}: {
  d: DayHours;
  onChange: (next: DayHours) => void;
}) {
  const inputStyle = { background: 'var(--field)', border: '1px solid var(--line)', borderRadius: 12 } as const;
  return (
    <div className={`grid gap-[10px] rounded-[16px] border p-4 ${d.enabled ? 'border-[var(--line)] bg-[var(--raised)]' : 'border-dashed border-[var(--line)] bg-transparent'}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[13px] font-[850] text-[var(--title)]">{WEEKDAY_LABEL[d.day]}</span>
        <button
          type="button"
          role="switch"
          aria-checked={d.enabled}
          aria-label={`${WEEKDAY_LABEL[d.day]} available`}
          onClick={() => onChange({ ...d, enabled: !d.enabled, blocks: !d.enabled && d.blocks.length === 0 ? [{ start: '09:00', end: '18:00' }] : d.blocks })}
          className="pressable relative flex h-[46px] w-[84px] shrink-0 items-center rounded-full border text-[11px] font-[850]"
          style={{
            borderColor: d.enabled ? 'var(--green)' : 'var(--line)',
            background: d.enabled ? 'var(--green)' : 'var(--field)',
            color: d.enabled ? '#fff' : 'var(--muted)',
            justifyContent: d.enabled ? 'flex-start' : 'flex-end',
            padding: '0 13px',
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
      {d.enabled ? (
        <div className="flex flex-col gap-2 pl-1">
          {d.blocks.map((b, i) => (
            <div key={i} className="flex items-center gap-2">
              <input
                type="time"
                value={b.start}
                aria-label={`${WEEKDAY_LABEL[d.day]} block ${i + 1} start`}
                onChange={(e) => {
                  const blocks = d.blocks.map((x, j) => (j === i ? { ...x, start: e.target.value } : x));
                  onChange({ ...d, blocks });
                }}
                className="min-h-[46px] min-w-0 flex-1 px-[10px] text-[13px] font-[720] text-[var(--text)] outline-none"
                style={{ ...inputStyle, colorScheme: 'light dark' }}
              />
              <span className="t-footnote" aria-hidden>
                –
              </span>
              <input
                type="time"
                value={b.end}
                aria-label={`${WEEKDAY_LABEL[d.day]} block ${i + 1} end`}
                onChange={(e) => {
                  const blocks = d.blocks.map((x, j) => (j === i ? { ...x, end: e.target.value } : x));
                  onChange({ ...d, blocks });
                }}
                className="min-h-[46px] min-w-0 flex-1 px-[10px] text-[13px] font-[720] text-[var(--text)] outline-none"
                style={{ ...inputStyle, colorScheme: 'light dark' }}
              />
              {d.blocks.length > 1 ? (
                <button
                  type="button"
                  onClick={() => onChange({ ...d, blocks: d.blocks.filter((_, j) => j !== i) })}
                  aria-label={`Remove ${WEEKDAY_LABEL[d.day]} block ${i + 1}`}
                  className="pressable flex min-h-[44px] min-w-[44px] items-center justify-center"
                  style={{ color: 'var(--red)' }}
                >
                  <Icon name="trash" size={18} />
                </button>
              ) : null}
            </div>
          ))}
          <button
            type="button"
            onClick={() => onChange({ ...d, blocks: [...d.blocks, { start: '09:00', end: '18:00' }] })}
            className="pressable t-footnote flex min-h-[44px] items-center gap-1 self-start font-semibold"
            style={{ color: 'var(--brand-strong)' }}
          >
            <Icon name="plus" size={16} /> Add split shift
          </button>
        </div>
      ) : null}
    </div>
  );
}

export default function AvailabilityScreen({
  initialStaff,
  initialDaysByStaff,
  editableStaffIds,
}: {
  initialStaff: TeamMember[];
  initialDaysByStaff: Record<string, DayHours[]>;
  /** Server-computed: admin edits everyone; doctor/staff edit only
   *  themselves (availabilityOwn vs availabilityOthers). */
  editableStaffIds: string[];
}) {
  // Deactivated members are hidden from the picker (admin deactivation).
  // Fresh server props on navigation remount this screen, so the picker
  // and week always start from server truth. `days` is an unsaved draft
  // and is deliberately NOT overwritten by prop changes mid-edit.
  const staff = initialStaff.filter((m) => editableStaffIds.includes(m.id));
  const [staffId, setStaffId] = useState(staff[0]?.id ?? '');
  const [days, setDays] = useState<DayHours[]>(() =>
    staff[0] ? (initialDaysByStaff[staff[0].id] ?? []) : [],
  );
  // Last SAVED week for the selected member — the undo snapshot source.
  // (The old code snapshotted the client-bundle getter, which server
  // actions never mutate, so a second save's "previous" week was the
  // original seed, not the week before that save.)
  const [savedDays, setSavedDays] = useState<DayHours[]>(() =>
    staff[0] ? (initialDaysByStaff[staff[0].id] ?? []) : [],
  );
  // Snapshot the persistent "Undo saved changes" button restores. Held in
  // its own state so it survives the toast expiring (the old handler
  // early-returned when toast state was null).
  const [undoSnapshot, setUndoSnapshot] = useState<DayHours[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; undo: () => Promise<void> } | null>(null);

  function pick(id: string) {
    const next = initialDaysByStaff[id] ?? [];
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
    setSaved(false);
    setUndoSnapshot(null);
  }

  async function save() {
    // Snapshot the previous SAVED week before saving — the undo restores
    // exactly these days (toggles and time-block edits all save here).
    const prevDays: DayHours[] = structuredClone(savedDays);
    setBusy(true);
    setError(null);
    try {
      await updateWeeklyHours(staffId, days);
      setSavedDays(days);
      setUndoSnapshot(prevDays);
      setSaved(true);
      setToast({
        message: 'Availability saved.',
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
    // Deliberately independent of toast state: works after expiry.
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
        <h1 className={`${HERO_TITLE} mb-6 pt-6`}>Availability</h1>
        <div className={`${CARD_PAD}`}>
          <p className="t-body" style={{ color: 'var(--muted)' }}>
            No active team members. Invite or reactivate someone from Admin →
            Team first.
          </p>
        </div>
      </>
    );
  }

  return (
    <>
      <h1 className={`${HERO_TITLE} pt-6`}>Availability</h1>
      <p className="mb-6 mt-[9px] text-[15px] leading-[1.45] text-[var(--muted)]">
        {staff.length > 1
          ? "Set each team member's weekly hours. This drives the booking slots customers see."
          : 'Set your weekly hours. This drives the booking slots customers see.'}
      </p>

      <div className="grid grid-cols-1 items-start gap-[15px] min-[1100px]:grid-cols-[250px_minmax(0,1fr)]">
        <div>
      <SectionHeader title="Team member" />
      <div className="flex flex-col gap-2" role="radiogroup" aria-label="Select team member">
        {staff.map((s) => {
          const active = s.id === staffId;
          return (
            <button
              key={s.id}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => pick(s.id)}
              className="pressable flex min-h-[56px] items-center gap-[10px] rounded-[12px] px-[11px] py-[11px] text-left"
              style={{
                background: active ? 'var(--grad-tint)' : 'transparent',
                boxShadow: active ? 'inset 3px 0 0 var(--brand)' : undefined,
              }}
            >
              <Avatar src={s.photoUrl} name={s.name} initials={s.initials} size={40} decorative />
              <span className="min-w-0 flex-1">
                <span className="t-headline block truncate">{s.name}</span>
                <span className="t-footnote block">{ROLE_LABEL[s.role]}</span>
              </span>
              {active ? <Icon name="checkCircle" size={20} /> : null}
            </button>
          );
        })}
      </div>

        </div>
        <div>
      <SectionHeader title={`${member.name.split(' ')[0]}’s week`} />
      <div className={`${CARD_PAD}`}>
        <div className="grid gap-[10px]">
          {days.map((d) => (
            <DayEditor
              key={d.day}
              d={d}
              onChange={(next) => {
                setDays((prev) => prev.map((x) => (x.day === d.day ? next : x)));
                setSaved(false);
              }}
            />
          ))}
        </div>
        {error ? (
          <p className="t-body pt-2" role="alert" style={{ color: 'var(--red)' }}>
            {error}
          </p>
        ) : null}
        {saved ? (
          <p className="t-body flex items-center gap-2 pt-2" role="status" style={{ color: 'var(--green)' }}>
            <Icon name="checkCircle" size={18} /> Availability saved.
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2 pt-3">
          <PrimaryButton label="Save availability" compact disabled={busy} onClick={save} />
          {saved && undoSnapshot ? (
            <SecondaryButton
              label="Undo saved changes"
              compact
              disabled={busy}
              onClick={() => void undoSavedChanges()}
            />
          ) : null}
        </div>
      </div>
      <p className="t-caption pt-3">Current: {availabilitySummaryForDays(savedDays)}</p>
        </div>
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
