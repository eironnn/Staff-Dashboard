// Leave & shift-swap approvals (admin only). Lists are seeded per request
// by page.tsx (server-wrapper); approve/decline decisions and the 8-second
// Undo restore come back as action return values — never re-read in the
// client. Every decision is written to the audit log by the action.
'use client';

import { useState } from 'react';
import {
  LEAVE_KIND_LABEL,
  LEAVE_STATUS_LABEL,
  formatDate,
  type LeaveRequest,
} from '@/lib/data';
import { decideLeaveRequest, restoreLeaveRequest } from '@/lib/actions';
import { FadeIn, PrimaryButton } from '@/components/ui';
import { UndoToast } from '@/components/UndoToast';
import {
  BADGE,
  BADGE_TONE,
  CARD_PAD,
  HERO,
  HERO_SUB,
  HERO_TITLE,
  MINI_ROW,
  MINI_SUB,
  MINI_TITLE,
  SECTION_HEAD,
  SECTION_SUB,
  SECTION_TITLE,
  SNAPSHOT,
} from '@/components/ui/html';


function dateSpan(r: LeaveRequest): string {
  return r.endDate === r.startDate
    ? formatDate(r.startDate)
    : `${formatDate(r.startDate)} – ${formatDate(r.endDate)}`;
}

function RequestCard({
  r,
  onChanged,
  toast,
}: {
  r: LeaveRequest;
  onChanged: (r: LeaveRequest) => void;
  toast: (message: string, undo: () => Promise<void>) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = r.status === 'pending';

  async function decide(decision: 'approved' | 'declined') {
    setBusy(true);
    setError(null);
    const res = await decideLeaveRequest(r.id, decision);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    onChanged(res.request);
    const label = decision === 'approved' ? 'approved' : 'declined';
    toast(`${LEAVE_KIND_LABEL[r.kind]} for ${r.memberName} ${label}.`, async () => {
      const back = await restoreLeaveRequest(r.id);
      if (back.ok) onChanged(back.request);
    });
  }

  return (
    <div className="border-b border-[var(--line)] last:border-b-0">
      <div className={MINI_ROW} style={{ borderBottom: 0 }}>
        <div className="min-w-0">
          <strong className={MINI_TITLE}>
            {r.memberName} · {LEAVE_KIND_LABEL[r.kind]}
          </strong>
          <span className={MINI_SUB}>
            {dateSpan(r)} · {r.reason}
            {!pending && r.decidedBy
              ? ` · ${LEAVE_STATUS_LABEL[r.status]} by ${r.decidedBy}${r.decidedAt ? ` · ${formatDate(r.decidedAt)}` : ''}`
              : ''}
          </span>
        </div>
        {pending ? (
          <span className="flex items-center gap-1.5">
            <PrimaryButton label="Approve" disabled={busy} onClick={() => decide('approved')} />
            <button
              type="button"
              disabled={busy}
              onClick={() => decide('declined')}
              className="inline-flex min-h-[44px] items-center justify-center gap-[7px] rounded-[11px] border border-[color-mix(in_srgb,var(--red)_35%,var(--line))] bg-transparent px-[15px] text-[12px] font-[800] text-[var(--red)] transition-[background,transform] duration-150 hover:bg-[var(--red-bg)] active:scale-[.98] disabled:cursor-not-allowed disabled:opacity-[.55]"
            >
              Deny
            </button>
          </span>
        ) : (
          <span
            className={`${BADGE} ${r.status === 'approved' ? BADGE_TONE.green : BADGE_TONE.amber} shrink-0`}
          >
            <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />
            {LEAVE_STATUS_LABEL[r.status]}
          </span>
        )}
      </div>
      {error ? (
        <p className="mb-[10px] mt-0 text-[10px] font-[700] text-[var(--red)]" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export default function LeaveScreen({
  initialRequests,
}: {
  initialRequests: LeaveRequest[];
}) {
  const [requests, setRequests] = useState<LeaveRequest[]>(initialRequests);
  // Fresh server props on navigation / revalidation replace local state
  // (own mutations already match server truth via return values).
  // Render-phase adjustment (React's documented prop-change pattern):
  // an effect-based sync trips the set-state-in-effect lint rule.
  const [prevRequests, setPrevRequests] = useState(initialRequests);
  if (prevRequests !== initialRequests) {
    setPrevRequests(initialRequests);
    setRequests(initialRequests);
  }
  const [toast, setToast] = useState<{ message: string; undo: () => Promise<void> } | null>(null);

  function applyRequest(updated: LeaveRequest) {
    setRequests((prev) =>
      prev.map((r) => (r.id === updated.id ? updated : r)),
    );
  }

  function showToast(message: string, undo: () => Promise<void>) {
    setToast({ message, undo });
  }

  const pending = requests.filter((r) => r.status === 'pending');
  const decided = requests.filter((r) => r.status !== 'pending');

  return (
    <>
      <div className={HERO}>
        <div>
          <h1 className={HERO_TITLE}>Leave &amp; shift swaps</h1>
          <p className={HERO_SUB}>Requests waiting for your decision.</p>
        </div>
        <span className={SNAPSHOT}>
          {pending.length} pending request{pending.length === 1 ? '' : 's'}
        </span>
      </div>

      <article className={CARD_PAD}>
        <div className={SECTION_HEAD}>
          <div>
            <h2 className={SECTION_TITLE}>Leave &amp; shift swaps</h2>
            <p className={SECTION_SUB}>Requests waiting for your decision.</p>
          </div>
        </div>
        {pending.length === 0 ? (
          <p className={SECTION_SUB}>Nothing waiting — the team is all set.</p>
        ) : (
          <div>
            {pending.map((r, i) => (
              <FadeIn key={r.id} index={Math.min(i, 4)}>
                <RequestCard r={r} onChanged={applyRequest} toast={showToast} />
              </FadeIn>
            ))}
          </div>
        )}
      </article>

      <article className={`${CARD_PAD} mt-[17px]`}>
        <div className={SECTION_HEAD}>
          <div>
            <h2 className={SECTION_TITLE}>Decided</h2>
            <p className={SECTION_SUB}>Approved and declined requests.</p>
          </div>
        </div>
        {decided.length === 0 ? (
          <p className={SECTION_SUB}>No decided requests yet.</p>
        ) : (
          <div>
            {decided.map((r) => (
              <RequestCard key={r.id} r={r} onChanged={applyRequest} toast={showToast} />
            ))}
          </div>
        )}
      </article>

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
