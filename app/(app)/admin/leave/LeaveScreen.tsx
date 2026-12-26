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
  type LeaveStatus,
} from '@/lib/data';
import { decideLeaveRequest, restoreLeaveRequest } from '@/lib/actions';
import { DataRow, FadeIn, PrimaryButton, RowList, SecondaryButton, SectionHeader } from '@/components/ui';
import { UndoToast } from '@/components/UndoToast';
import { HERO_TITLE } from '@/components/ui/html';

const STATUS_TONE: Record<LeaveStatus, string> = {
  pending: 'var(--brand-strong)',
  approved: 'var(--green)',
  declined: 'var(--muted)',
};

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
    <div className="rounded-[16px] border border-[var(--line)] bg-[var(--card)] p-4 shadow-[var(--glass-sheen),var(--shadow)] [backdrop-filter:var(--glass-blur)]">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="t-headline">{r.memberName}</p>
          <p className="t-footnote mt-0.5">
            {LEAVE_KIND_LABEL[r.kind]} · {dateSpan(r)}
          </p>
        </div>
        <span className="t-footnote-emph shrink-0" style={{ color: STATUS_TONE[r.status] }}>
          {LEAVE_STATUS_LABEL[r.status]}
        </span>
      </div>
      <p className="t-body mt-2">{r.reason}</p>
      {!pending && r.decidedBy ? (
        <p className="t-footnote mt-1.5" style={{ color: 'var(--muted)' }}>
          {LEAVE_STATUS_LABEL[r.status]} by {r.decidedBy}
          {r.decidedAt ? ` · ${formatDate(r.decidedAt)}` : ''}
        </p>
      ) : null}
      {error ? (
        <p className="t-body mt-2" role="alert" style={{ color: 'var(--red)' }}>
          {error}
        </p>
      ) : null}
      {pending ? (
        <div className="mt-3 flex gap-2">
          <PrimaryButton label="Approve" compact disabled={busy} onClick={() => decide('approved')} />
          <SecondaryButton label="Decline" compact disabled={busy} onClick={() => decide('declined')} />
        </div>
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
      <h1 className={`${HERO_TITLE} pt-6`}>Leave &amp; shift swaps</h1>
      <p className="mb-6 mt-[9px] text-[15px] leading-[1.45] text-[var(--muted)]">
        {pending.length} pending request{pending.length === 1 ? '' : 's'}. Decisions
        are logged to the activity log; Undo restores a request to pending
        within 8 seconds.
      </p>

      <SectionHeader title="Pending" icon="clock" />
      {pending.length === 0 ? (
        <p className="t-body pb-2" style={{ color: 'var(--muted)' }}>
          Nothing waiting — the team is all set.
        </p>
      ) : (
        <div className="grid gap-[10px]">
          {pending.map((r, i) => (
            <FadeIn key={r.id} index={Math.min(i, 4)}>
              <RequestCard r={r} onChanged={applyRequest} toast={showToast} />
            </FadeIn>
          ))}
        </div>
      )}

      <SectionHeader title="Decided" icon="checkCircle" />
      {decided.length === 0 ? (
        <p className="t-body pb-2" style={{ color: 'var(--muted)' }}>
          No decided requests yet.
        </p>
      ) : (
        <RowList>
          {decided.map((r) => (
            <DataRow
              key={r.id}
              icon="doc"
              title={`${r.memberName} — ${LEAVE_KIND_LABEL[r.kind]}`}
              subtitle={`${dateSpan(r)} · ${LEAVE_STATUS_LABEL[r.status]} by ${r.decidedBy ?? 'admin'}`}
              label={`${LEAVE_KIND_LABEL[r.kind]} request from ${r.memberName}: ${LEAVE_STATUS_LABEL[r.status]}`}
            />
          ))}
        </RowList>
      )}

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
