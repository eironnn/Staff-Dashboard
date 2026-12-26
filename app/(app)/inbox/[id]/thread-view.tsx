// Thread view — client screen. The thread and its messages are seeded per
// request by page.tsx (server-wrapper pattern): replies sent here and
// assignments made elsewhere must survive navigation and reload, which
// the client bundle's stale seed copy could never show. Own mutations
// still apply via action return values; the sync effect below re-applies
// fresh server props on navigation.
'use client';

import { useState } from 'react';
import Link from 'next/link';
import {
  AUTHOR_LABEL,
  COMPOSER_TEMPLATES,
  QUICK_REPLIES,
  formatTime,
  getPet,
  isClinicOpen,
  type ChatAuthor,
  type StaffMember,
  type StaffRole,
  type Thread,
  type ThreadMessage,
} from '@/lib/data';
import { assignThread, deleteStaffReply, restoreStaffReply, restoreThreadAssignment, sendStaffReply } from '@/lib/actions';
import { UndoToast } from '@/components/UndoToast';
import { Icon, PetPhoto } from '@/components/ui';

function Bubble({ m }: { m: ThreadMessage }) {
  const staff = !m.sentByMe;
  const name = m.sentByMe ? 'Family' : AUTHOR_LABEL[m.author];
  return (
    <div className={`cp-message${staff ? ' staff' : ''}`}>
      <div className="cp-bubble">{m.text}</div>
      <time>
        {name} · {formatTime(m.at)}
      </time>
    </div>
  );
}

function HandoffCard({ m }: { m: ThreadMessage }) {
  const pet = m.petId ? (getPet(m.petId) ?? (m.petName ? { id: m.petId, name: m.petName } : undefined)) : undefined;
  return (
    <div className="cp-handoff">
      <strong>Triage handoff</strong>
      <br />
      <span className="break-words [overflow-wrap:anywhere]">{m.text}</span>
      {pet ? (
        <>
          {' '}
          <Link
            href={`/patients/${pet.id}`}
            className="inline-flex min-h-[44px] items-center font-[800]"
            style={{ color: 'var(--amber)' }}
          >
            Open {pet.name}’s record →
          </Link>
        </>
      ) : null}
    </div>
  );
}

export function ThreadView({
  threadId,
  initialThread,
  initialMessages,
  staff,
  activeStaff,
}: {
  threadId: string;
  initialThread: Thread;
  initialMessages: ThreadMessage[];
  staff: StaffMember[];
  activeStaff: StaffMember[];
}) {
  const thread = initialThread;
  const [messages, setMessages] = useState<ThreadMessage[]>(initialMessages);
  // Fresh server props on navigation / revalidation replace local state
  // (own mutations already match server truth via return values).
  // Render-phase adjustment (React's documented prop-change pattern):
  // an effect-based sync trips the set-state-in-effect lint rule.
  const [prevMessages, setPrevMessages] = useState(initialMessages);
  if (prevMessages !== initialMessages) {
    setPrevMessages(initialMessages);
    setMessages(initialMessages);
  }
  const [draft, setDraft] = useState('');
  const [role, setRole] = useState<StaffRole>('vetAssistant');
  const [assignee, setAssignee] = useState(thread?.assigneeId ?? '');
  const [prevAssignee, setPrevAssignee] = useState(thread?.assigneeId);
  if (prevAssignee !== thread?.assigneeId) {
    setPrevAssignee(thread?.assigneeId);
    setAssignee(thread?.assigneeId ?? '');
  }
  const [toast, setToast] = useState<{ message: string; undo: () => Promise<void> } | null>(null);
  const [sentIds, setSentIds] = useState<Set<string>>(new Set());
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clinicOpen = isClinicOpen(new Date());

  if (!thread) return null; // unreachable: page.tsx 404s first, kept for safety

  async function doAssign(staffId: string) {
    const prev = assignee;
    setAssignee(staffId);
    try {
      if (staffId) await assignThread(threadId, staffId);
      else await restoreThreadAssignment(threadId, null);
      setToast({
        message: staffId ? 'Thread assigned.' : 'Thread unassigned.',
        undo: async () => {
          await restoreThreadAssignment(threadId, prev || null);
          setAssignee(prev);
        },
      });
    } catch (e) {
      setAssignee(prev);
      setError(e instanceof Error ? e.message : 'Could not assign this thread.');
    }
  }

  // Phase C: delete a reply sent in this session (the honest reversal of
  // send — a sent message cannot be unsent, but its record can be removed).
  async function deleteReply(id: string) {
    const snapshot = messages.find((m) => m.id === id);
    const res = await deleteStaffReply(threadId, id);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setMessages((prev) => prev.filter((m) => m.id !== id));
    setSentIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    // Reversible (audit item 5): toast Undo restores the exact message;
    // the shell control keeps the same offer after the toast expires.
    if (snapshot) {
      setToast({
        message: 'Reply deleted.',
        undo: async () => {
          const back = await restoreStaffReply(snapshot);
          if (!back.ok) {
            setError(back.error);
            return;
          }
          setMessages((prev) =>
            [...prev, back.message].sort((a, b) => a.at.localeCompare(b.at)),
          );
          setSentIds((prev) => new Set(prev).add(id));
        },
      });
    }
  }

  async function send(text: string) {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    setError(null);
    try {
      const author: ChatAuthor = role;
      const msg = await sendStaffReply(threadId, body, author);
      setMessages((prev) => [...prev, msg]);
      setSentIds((prev) => new Set(prev).add(msg.id));
      setDraft('');
      setToast({
        message: 'Reply sent.',
        undo: async () => {
          await deleteStaffReply(threadId, msg.id);
          setMessages((prev) => prev.filter((m) => m.id !== msg.id));
          setSentIds((prev) => {
            const next = new Set(prev);
            next.delete(msg.id);
            return next;
          });
        },
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not send the reply.');
    } finally {
      setSending(false);
    }
  }

  const pet = thread.petId ? getPet(thread.petId) : undefined;
  const roleLabel = (r: StaffRole) =>
    r === 'vet' ? 'Veterinarian' : r === 'vetAssistant' ? 'Vet assistant' : 'Groomer';

  return (
    <div className="cp-conversation">
      <div className="cp-conversation-head">
        <Link
          href="/inbox"
          aria-label="Back to inbox"
          className="pressable -ml-2 flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center md:hidden"
        >
          <Icon name="chevronLeft" size={22} />
        </Link>
        <PetPhoto
          name={pet?.name ?? thread.petName ?? thread.title}
          photoUrl={pet?.photoUrl}
          size={36}
          radius={11}
          decorative
        />
        <div className="cp-head-copy">
          <h3>{thread.title}</h3>
          <p>
            {thread.subtitle}
            {assignee
              ? ` · Assigned to ${staff.find((x) => x.id === assignee)?.name ?? 'Staff'}`
              : ''}
          </p>
        </div>
        <span className={`cp-hours-note${clinicOpen ? '' : ' offline'}`}>
          {clinicOpen ? 'Online until 6:00 PM' : 'Offline · replies next clinic day'}
        </span>
        {thread.petId ? (
          <Link href={`/patients/${thread.petId}`} className="secondary pressable shrink-0">
            View profile
          </Link>
        ) : null}
      </div>

      <div className="cp-messages">
        {messages.map((m) =>
          m.kind === 'triageHandoff' ? (
            <HandoffCard key={m.id} m={m} />
          ) : (
            <div key={m.id} className="contents">
              <Bubble m={m} />
              {sentIds.has(m.id) ? (
                <div className="flex justify-end">
                  <button
                    type="button"
                    className="secondary pressable"
                    onClick={() => void deleteReply(m.id)}
                  >
                    Delete reply
                  </button>
                </div>
              ) : null}
            </div>
          ),
        )}
        {messages.length === 0 ? (
          <p className="text-[11px]" style={{ color: 'var(--muted)' }}>
            No messages yet.
          </p>
        ) : null}
      </div>

      <div className="cp-reply-tools">
        <div className="cp-reply-top">
          <strong>Quick replies</strong>
          <label className="field" htmlFor="reply-role" style={{ maxWidth: 180 }}>
            Reply as
            <select
              id="reply-role"
              value={role}
              onChange={(e) => setRole(e.target.value as StaffRole)}
              className="control"
            >
              {staff.map((s) => (
                <option key={s.id} value={s.role}>
                  {roleLabel(s.role)} · {s.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field" htmlFor="assign" style={{ maxWidth: 180 }}>
            Assigned
            <select
              id="assign"
              value={assignee}
              onChange={(e) => doAssign(e.target.value)}
              className="control"
              aria-label="Assign thread to staff member"
            >
              <option value="">Unassigned</option>
              {activeStaff.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="cp-quick-replies" aria-label="Quick replies">
          {[...QUICK_REPLIES[role], ...COMPOSER_TEMPLATES].map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => setDraft(q)}
              title={q}
              className="cp-reply-chip pressable"
            >
              {q.length > 42 ? `${q.slice(0, 42)}…` : q}
            </button>
          ))}
        </div>
        {error ? (
          <p className="pt-2 text-[11px]" role="alert" style={{ color: 'var(--red)' }}>
            {error}
          </p>
        ) : null}
      </div>

      <div className="cp-composer">
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void send(draft);
            }
          }}
          placeholder="Write a message…"
          aria-label="Message"
          rows={1}
          className="control"
        />
        <button
          type="button"
          className="primary pressable cp-send-btn"
          onClick={() => void send(draft)}
          disabled={sending || !draft.trim()}
        >
          {sending ? 'Sending…' : 'Send'}
        </button>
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
    </div>
  );
}
