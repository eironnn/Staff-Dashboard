'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ACCESS_ROLE_LABEL, type AccessRole } from '@/lib/access';
import {
  LEAVE_KIND_LABEL,
  LEAVE_STATUS_LABEL,
  formatDate,
  type LeaveKind,
  type LeaveRequest,
} from '@/lib/data';
import { createLeaveRequest, deleteLeaveRequest } from '@/lib/actions';
import { FadeIn, Icon, PrimaryButton, SecondaryButton } from '@/components/ui';
import { UndoToast } from '@/components/UndoToast';
import {
  BADGE,
  BADGE_TONE,
  BTN_PRIMARY,
  BTN_SECONDARY,
  CARD_PAD,
  CONTROL,
  EMPTY_STATE,
  FIELD,
  HERO,
  HERO_SUB,
  HERO_TITLE,
  ICON_TILE,
  SECTION_HEAD,
  SECTION_SUB,
  SECTION_TITLE,
  SNAPSHOT,
} from '@/components/ui/html';
import type { Task } from './tasks';

// Exact-HTML My work: .hero (+ role snapshot), .work-grid with
// "Assigned today" (.work-item rows, Open + Complete/Reopen,
// open-count badge) and a "Queue summary" aside (.queue-link).
// Complete is the HTML local toggle — the underlying queue item
// stays until it is resolved in its own workspace. Queue counts
// are the same live tasks grouped by destination.
const QUEUE_LABEL: Record<string, string> = {
  '/bookings': 'Pending requests',
  '/triage': 'Triage',
  '/orders': 'Pickup orders',
  '/inbox': 'Unread messages',
  '/admin/team': 'Team invites',
  '/announcements': 'Announcements',
};

function queueGroup(href: string): string {
  if (href.startsWith('/inbox')) return '/inbox';
  return href;
}

const LEAVE_TONE = {
  pending: 'amber',
  approved: 'green',
  declined: 'red',
} as const;

/** Own leave / shift-swap requests: file a new one, withdraw a pending
 *  one. Decisions happen on the admin leave page. */
function LeaveSection({
  initialRequests,
}: {
  initialRequests: LeaveRequest[];
}) {
  const [requests, setRequests] = useState<LeaveRequest[]>(initialRequests);
  const [prevRequests, setPrevRequests] = useState(initialRequests);
  if (prevRequests !== initialRequests) {
    setPrevRequests(initialRequests);
    setRequests(initialRequests);
  }
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<LeaveKind>('leave');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; undo: () => void } | null>(null);

  async function submit() {
    if (!startDate || !endDate) {
      setError('Enter valid dates.');
      return;
    }
    setBusy(true);
    setError(null);
    const r = await createLeaveRequest({
      kind,
      startDate,
      endDate,
      reason: reason.trim(),
    });
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setRequests((prev) => [r.request, ...prev]);
    setReason('');
    setOpen(false);
    setToast({
      message: `${LEAVE_KIND_LABEL[kind]} request filed — awaiting the admin decision.`,
      undo: async () => {
        const del = await deleteLeaveRequest(r.request.id);
        if (del.ok) {
          setRequests((prev) => prev.filter((x) => x.id !== r.request.id));
        }
      },
    });
  }

  async function withdraw(id: string) {
    setBusy(true);
    setError(null);
    const r = await deleteLeaveRequest(id);
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setRequests((prev) => prev.filter((x) => x.id !== id));
  }

  return (
    <FadeIn index={2}>
      <article className={`${CARD_PAD} mt-[17px]`} aria-label="My leave requests">
        <div className={SECTION_HEAD}>
          <div>
            <h2 className={SECTION_TITLE}>My leave requests</h2>
            <p className={SECTION_SUB}>
              File leave or a shift swap; the admin decides on the leave page.
            </p>
          </div>
          {!open ? (
            <PrimaryButton label="Request leave" onClick={() => setOpen(true)} />
          ) : null}
        </div>
        {open ? (
          <div className="mb-4 flex flex-col gap-3">
            <div className="flex flex-col gap-3 min-[861px]:flex-row">
              <label className={`${FIELD} min-w-[160px] flex-1`} htmlFor="leave-kind">
                Type
                <select
                  id="leave-kind"
                  value={kind}
                  onChange={(e) => setKind(e.target.value as LeaveKind)}
                  className={CONTROL}
                  aria-label="Request type"
                >
                  <option value="leave">Leave</option>
                  <option value="shiftSwap">Shift swap</option>
                </select>
              </label>
              <label className={`${FIELD} min-w-[160px] flex-1`} htmlFor="leave-start">
                Start date
                <input
                  id="leave-start"
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className={CONTROL}
                />
              </label>
              <label className={`${FIELD} min-w-[160px] flex-1`} htmlFor="leave-end">
                End date
                <input
                  id="leave-end"
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className={CONTROL}
                />
              </label>
            </div>
            <label className={FIELD} htmlFor="leave-reason">
              Reason
              <textarea
                id="leave-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Family trip out of town"
                className={`${CONTROL} min-h-[70px] resize-y`}
              />
            </label>
            {error ? (
              <p className="m-0 text-[11px] font-[700] text-[var(--red)]" role="alert">
                {error}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-[7px]">
              <PrimaryButton label="File request" onClick={submit} disabled={busy} />
              <SecondaryButton label="Cancel" onClick={() => setOpen(false)} disabled={busy} />
            </div>
          </div>
        ) : error ? (
          <p className="mb-3 mt-0 text-[11px] font-[700] text-[var(--red)]" role="alert">
            {error}
          </p>
        ) : null}
        {requests.length === 0 ? (
          <p className={SECTION_SUB}>No leave requests yet.</p>
        ) : (
          <div>
            {requests.map((r) => (
              <div
                key={r.id}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-[10px] border-b border-[var(--line)] py-[11px] last:border-b-0"
              >
                <div className="min-w-0">
                  <strong className="block text-[11.5px] font-[700] leading-[1.35] text-[var(--title)] [overflow-wrap:anywhere]">
                    {LEAVE_KIND_LABEL[r.kind]} · {formatDate(r.startDate)}
                    {r.endDate !== r.startDate ? ` – ${formatDate(r.endDate)}` : ''}
                  </strong>
                  <span className="mt-[2px] block text-[9.5px] leading-[1.4] text-[var(--muted)] [overflow-wrap:anywhere]">
                    {r.reason}
                    {r.decidedBy ? ` · decided by ${r.decidedBy}` : ''}
                  </span>
                </div>
                <span className="flex flex-wrap items-center justify-end gap-1.5">
                  <span className={`${BADGE} ${BADGE_TONE[LEAVE_TONE[r.status]]}`}>
                    <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
                    {LEAVE_STATUS_LABEL[r.status]}
                  </span>
                  {r.status === 'pending' ? (
                    <SecondaryButton
                      label="Withdraw"
                      disabled={busy}
                      onClick={() => withdraw(r.id)}
                    />
                  ) : null}
                </span>
              </div>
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
    </FadeIn>
  );
}

export default function MyWorkList({
  role,
  name,
  tasks,
  leaveRequests,
}: {
  role: AccessRole;
  name?: string;
  tasks: Task[];
  leaveRequests: LeaveRequest[];
}) {
  const [done, setDone] = useState<Set<string>>(new Set());
  const openCount = tasks.filter((t) => !done.has(t.id)).length;
  const queues = new Map<string, number>();
  for (const t of tasks) {
    const key = queueGroup(t.href);
    queues.set(key, (queues.get(key) ?? 0) + 1);
  }

  return (
    <>
      <div className={HERO}>
        <div>
          <h1 className={HERO_TITLE}>My work</h1>
          <p className={HERO_SUB}>
            {role === 'admin' || role === 'superAdmin'
              ? 'Clinic-level priorities that need oversight.'
              : `A focused list of work assigned to ${name ?? ACCESS_ROLE_LABEL[role]}.`}
          </p>
        </div>
        <span className={SNAPSHOT}>{ACCESS_ROLE_LABEL[role]} priorities</span>
      </div>

      <div className="grid grid-cols-1 items-start gap-[11px] min-[861px]:grid-cols-[minmax(0,1.25fr)_minmax(280px,.75fr)] min-[861px]:gap-[17px]">
        <FadeIn index={0}>
          <article className={CARD_PAD}>
            <div className={SECTION_HEAD}>
              <div>
                <h2 className={SECTION_TITLE}>Assigned today</h2>
                <p className={SECTION_SUB}>Complete an item or open the workspace where it belongs.</p>
              </div>
              <span
                className={`${BADGE} ${openCount > 0 ? BADGE_TONE.amber : BADGE_TONE.green} shrink-0`}
              >
                <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
                {openCount > 0 ? `${openCount} open` : 'Complete'}
              </span>
            </div>
            <div>
              {tasks.map((t) => {
                const isDone = done.has(t.id);
                return (
                  <div
                    key={t.id}
                    className={`grid grid-cols-[34px_minmax(0,1fr)] items-start gap-[11px] border-b border-[var(--line)] py-[14px] last:border-b-0 min-[621px]:grid-cols-[38px_minmax(0,1fr)_auto] ${isDone ? 'opacity-[.58]' : ''}`}
                  >
                    <span className={ICON_TILE}>
                      <Icon name={t.icon} size={18} />
                    </span>
                    <span className="min-w-0">
                      <strong
                        className={`block text-[11px] font-[700] leading-[1.35] text-[var(--title)] [overflow-wrap:anywhere] ${isDone ? 'line-through' : ''}`}
                      >
                        {t.title}
                      </strong>
                      <span className="mt-[3px] block text-[9px] leading-[1.4] text-[var(--muted)] [overflow-wrap:anywhere]">
                        {t.subtitle} · {t.statusLabel}
                      </span>
                    </span>
                    <span className="col-start-2 flex items-center gap-1.5 justify-self-start min-[621px]:col-start-auto min-[621px]:justify-self-end">
                      <Link
                        href={t.href}
                        aria-label={`${t.title}. ${t.statusLabel}. Open.`}
                        className={BTN_SECONDARY}
                      >
                        Open
                      </Link>
                      <button
                        type="button"
                        aria-pressed={isDone}
                        onClick={() =>
                          setDone((prev) => {
                            const next = new Set(prev);
                            if (next.has(t.id)) next.delete(t.id);
                            else next.add(t.id);
                            return next;
                          })
                        }
                        className={BTN_PRIMARY}
                      >
                        {isDone ? 'Reopen' : 'Complete'}
                      </button>
                    </span>
                  </div>
                );
              })}
            </div>
            {openCount === 0 ? (
              <div className={`${EMPTY_STATE} mt-3`}>
                <strong className="text-[var(--title)]">Your assigned work is complete.</strong>
                <br />
                Reopen an item below or switch users to review another role.
              </div>
            ) : null}
          </article>
        </FadeIn>

        <FadeIn index={1}>
          <aside className={CARD_PAD}>
            <div className={SECTION_HEAD}>
              <div>
                <h2 className={SECTION_TITLE}>Queue summary</h2>
                <p className={SECTION_SUB}>Role-relevant work waiting across the system.</p>
              </div>
            </div>
            {queues.size === 0 ? (
              <p className="m-0 text-[11px] text-[var(--muted)]">Every queue is clear.</p>
            ) : (
              <div className="mt-[14px] grid gap-2">
                {[...queues.entries()].map(([href, count]) => {
                  const label = QUEUE_LABEL[href] ?? href;
                  return (
                    <Link
                      key={href}
                      href={href}
                      aria-label={`${label}: ${count} waiting`}
                      className="grid min-h-[44px] w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-[10px] rounded-[12px] border border-[var(--line)] bg-[var(--raised)] p-3 text-left transition-[border-color,transform] duration-150 hover:border-[var(--taupe)] active:scale-[.99]"
                    >
                      <span className="min-w-0">
                        <strong className="block text-[10px] font-[700] leading-[1.35] text-[var(--title)]">
                          {label}
                        </strong>
                        <span className="mt-[2px] block text-[9px] leading-[1.4] text-[var(--muted)]">
                          Open {label.toLowerCase()}
                        </span>
                      </span>
                      <output className="grid h-[27px] min-w-[27px] place-items-center rounded-full bg-[image:var(--grad-tint)] px-1.5 text-[10px] font-[850] text-[var(--brand-strong)]">
                        {count}
                      </output>
                    </Link>
                  );
                })}
              </div>
            )}
          </aside>
        </FadeIn>
      </div>
      <LeaveSection initialRequests={leaveRequests} />
    </>
  );
}