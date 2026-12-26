// Branches (admin only). Cards show each branch; the admin can edit phone
// and hours via updateBranch. The list is seeded per request by page.tsx;
// the action's return value updates client state — never re-read in the
// client. Phase C: edits carry toast + shell Undo (restoreBranch) and a
// per-card "Undo edit" button, and are logged to the activity log.
'use client';

import { useState } from 'react';
import type { Branch } from '@/lib/data';
import { restoreBranch, updateBranch } from '@/lib/actions';
import { UndoToast } from '@/components/UndoToast';
import { PrimaryButton, SecondaryButton } from '@/components/ui';
import {
  ACTION_ROW,
  BADGE,
  BADGE_TONE,
  CARD_PAD,
  CONTROL,
  FIELD,
  HERO,
  HERO_SUB,
  HERO_TITLE,
  MINI_SUB,
  MINI_TITLE,
  SNAPSHOT,
} from '@/components/ui/html';

function BranchCard({
  b,
  active,
  onUpdated,
  notify,
}: {
  b: Branch;
  active: boolean;
  onUpdated: (b: Branch) => void;
  notify: (message: string, undo?: () => Promise<void>) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [phone, setPhone] = useState(b.phone);
  const [hours, setHours] = useState(b.hours);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedPrev, setSavedPrev] = useState<{ phone: string; hours: string } | null>(null);

  async function save() {
    const prev = { phone: b.phone, hours: b.hours };
    setBusy(true);
    setError(null);
    const res = await updateBranch(b.id, { phone, hours });
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setEditing(false);
    setSavedPrev(prev);
    onUpdated(res.branch);
    notify(`${b.name} updated.`, async () => {
      const back = await restoreBranch(b.id, prev.phone, prev.hours);
      if (back.ok) {
        onUpdated(back.branch);
        setSavedPrev(null);
      }
    });
  }

  async function undoEdit() {
    if (!savedPrev) return;
    setBusy(true);
    const back = await restoreBranch(b.id, savedPrev.phone, savedPrev.hours);
    setBusy(false);
    if (back.ok) {
      onUpdated(back.branch);
      setSavedPrev(null);
    }
  }

  return (
    <div className={CARD_PAD}>
      <div>
        <div className="min-w-0">
          <div className="flex items-start justify-between gap-[10px]">
            <div className="min-w-0">
              <strong className={MINI_TITLE}>{b.name} · {b.address}</strong>
              <span className={MINI_SUB}>
                {active ? 'Every workspace in this dashboard points here' : `${b.phone} · ${b.hours}`}
              </span>
            </div>
            <span className={`${BADGE} ${active ? BADGE_TONE.green : BADGE_TONE.amber} shrink-0`}>
              <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />
              {active ? 'Active branch' : 'Opening soon'}
            </span>
          </div>
          {!editing ? (
            <>
              <p className="mb-0 mt-2 text-[11px] leading-[1.45] text-[var(--text)]">
                {b.phone} · {b.hours}
              </p>
              <div className={ACTION_ROW}>
                <SecondaryButton label="Edit phone & hours" onClick={() => setEditing(true)} />
                {savedPrev ? (
                  <SecondaryButton label="Undo edit" disabled={busy} onClick={() => void undoEdit()} />
                ) : null}
              </div>
            </>
          ) : (
            <div className="mt-3 flex flex-col gap-2">
              <label className={FIELD} htmlFor={`br-phone-${b.id}`}>
                Phone
                <input
                  id={`br-phone-${b.id}`}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className={CONTROL}
                />
              </label>
              <label className={FIELD} htmlFor={`br-hours-${b.id}`}>
                Hours
                <input
                  id={`br-hours-${b.id}`}
                  value={hours}
                  onChange={(e) => setHours(e.target.value)}
                  className={CONTROL}
                />
              </label>
              {error ? (
                <p className="text-[11px] leading-[1.45] text-[var(--text)]" role="alert" style={{ color: 'var(--red)' }}>
                  {error}
                </p>
              ) : null}
              <div className="flex gap-2">
                <PrimaryButton label="Save" disabled={busy} onClick={save} />
                <SecondaryButton
                  label="Cancel"
                 
                  disabled={busy}
                  onClick={() => {
                    setPhone(b.phone);
                    setHours(b.hours);
                    setError(null);
                    setEditing(false);
                  }}
                />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default function BranchesScreen({
  initialBranches,
}: {
  initialBranches: Branch[];
}) {
  const [branches, setBranches] = useState<Branch[]>(initialBranches);
  // Fresh server props on navigation / revalidation replace local state
  // (own mutations already match server truth via return values).
  // Render-phase adjustment (React's documented prop-change pattern):
  // an effect-based sync trips the set-state-in-effect lint rule.
  const [prevBranches, setPrevBranches] = useState(initialBranches);
  if (prevBranches !== initialBranches) {
    setPrevBranches(initialBranches);
    setBranches(initialBranches);
  }
  const [toast, setToast] = useState<{ message: string; undo: () => Promise<void> } | null>(null);

  return (
    <>
      <div className={HERO}>
        <div>
          <h1 className={HERO_TITLE}>Branches</h1>
          <p className={HERO_SUB}>CarePaws locations on this account.</p>
        </div>
        <span className={SNAPSHOT}>
          {branches.length} branch{branches.length === 1 ? '' : 'es'}
        </span>
      </div>
      <div className="grid items-start gap-[17px] min-[901px]:grid-cols-2">
        {branches.map((b, i) => (
          <BranchCard
            key={b.id}
            b={b}
            active={i === 0}
            onUpdated={(updated) =>
              setBranches((prev) => prev.map((x) => (x.id === updated.id ? updated : x)))
            }
            notify={(message, undo) => setToast({ message, undo: undo ?? (async () => setToast(null)) })}
          />
        ))}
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
