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
import { Icon } from '@/components/ui/icons';
import { PrimaryButton, SecondaryButton, SectionHeader } from '@/components/ui';
import { HERO_TITLE, REQUEST_CARD } from '@/components/ui/html';

const fieldBox = { background: 'var(--field)', border: '1px solid var(--line)', borderRadius: 12 } as const;

function BranchCard({
  b,
  onUpdated,
  notify,
}: {
  b: Branch;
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
    <div className={`${REQUEST_CARD}`}>
      <div className="flex items-start gap-3">
        <span
          className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[11px]"
          style={{ background: 'var(--grad-tint)', color: 'var(--brand-strong)' }}
          aria-hidden="true"
        >
          <Icon name="pin" size={22} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="t-headline">{b.name}</p>
          <p className="t-footnote mt-0.5" style={{ color: 'var(--muted)' }}>
            {b.address}
          </p>
          {!editing ? (
            <>
              <p className="t-body mt-2">{b.phone}</p>
              <p className="t-footnote mt-0.5">{b.hours}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <SecondaryButton label="Edit phone & hours" icon="pencil" compact onClick={() => setEditing(true)} />
                {savedPrev ? (
                  <SecondaryButton label="Undo edit" compact disabled={busy} onClick={() => void undoEdit()} />
                ) : null}
              </div>
            </>
          ) : (
            <div className="mt-3 flex flex-col gap-2">
              <div>
                <label className="text-[11px] font-[720] text-[var(--muted)]" htmlFor={`br-phone-${b.id}`}>
                  Phone
                </label>
                <input
                  id={`br-phone-${b.id}`}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="t-body min-h-[44px] mt-1 w-full px-3 py-2 outline-none"
                  style={fieldBox}
                />
              </div>
              <div>
                <label className="text-[11px] font-[720] text-[var(--muted)]" htmlFor={`br-hours-${b.id}`}>
                  Hours
                </label>
                <input
                  id={`br-hours-${b.id}`}
                  value={hours}
                  onChange={(e) => setHours(e.target.value)}
                  className="t-body min-h-[44px] mt-1 w-full px-3 py-2 outline-none"
                  style={fieldBox}
                />
              </div>
              {error ? (
                <p className="t-body" role="alert" style={{ color: 'var(--red)' }}>
                  {error}
                </p>
              ) : null}
              <div className="flex gap-2">
                <PrimaryButton label="Save" compact disabled={busy} onClick={save} />
                <SecondaryButton
                  label="Cancel"
                  compact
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
      <h1 className={`${HERO_TITLE} pt-6`}>Branches</h1>
      <p className="mb-6 mt-[9px] text-[15px] leading-[1.45] text-[var(--muted)]">
        {branches.length} branch{branches.length === 1 ? '' : 'es'}. Phone and
        hours are editable; changes are logged to the activity log.
      </p>

      <SectionHeader title="Locations" icon="pin" />
      <div className="grid items-start gap-[17px] lg:grid-cols-2">
        {branches.map((b) => (
          <BranchCard
            key={b.id}
            b={b}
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
