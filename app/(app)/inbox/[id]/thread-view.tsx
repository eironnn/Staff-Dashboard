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
import { SecondaryButton } from '@/components/ui';
import { Chip, Icon, PrimaryButton } from '@/components/ui';

function Bubble({ m }: { m: ThreadMessage }) {
  const staff = !m.sentByMe;
  const name = m.sentByMe ? 'Customer' : AUTHOR_LABEL[m.author];
  return (
    <div className={`flex ${staff ? 'justify-end' : 'justify-start'}`}>
      <div className="min-w-0 max-w-[89%] min-[621px]:max-w-[76%]">
        <div
          className="break-words px-3 py-[10px] text-[12px] leading-[1.5] [overflow-wrap:anywhere]"
          style={{
            background: staff ? 'var(--sidebar)' : 'var(--card)',
            color: staff ? 'var(--sidebar-text)' : 'var(--text)',
            border: `1px solid ${staff ? 'var(--sidebar)' : 'var(--line)'}`,
            borderRadius: staff ? '14px 14px 4px 14px' : '14px 14px 14px 4px',
            boxShadow: '0 2px 8px rgba(42,26,14,.05)',
          }}
        >
          {m.text}
        </div>
        <p
          className={`mt-[3px] text-[9px] text-[var(--taupe)] ${staff ? 'text-right' : ''}`}
        >
          {name} · {formatTime(m.at)}
        </p>
      </div>
    </div>
  );
}

function HandoffCard({ m }: { m: ThreadMessage }) {
  const pet = m.petId ? (getPet(m.petId) ?? (m.petName ? { id: m.petId, name: m.petName } : undefined)) : undefined;
  return (
    <div
      className="px-4 py-3"
      style={{
        background: 'var(--amber-bg)',
        borderRadius: 14,
        border: '1px solid color-mix(in srgb, var(--amber) 45%, var(--line))',
      }}
    >
      <p className="t-footnote-emph flex items-center gap-2">
        <Icon name="alert" size={16} />
        Health check handed off
      </p>
      <p className="t-body break-words pt-1 [overflow-wrap:anywhere]">{m.text}</p>
      {pet ? (
        <Link href={`/patients/${pet.id}`} className="t-footnote-emph inline-flex min-h-[44px] items-center pt-2">
          Open {pet.name}’s record →
        </Link>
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

  return (
    <>
      <div className="flex items-center gap-3 pb-2 pt-6">
        <Link href="/inbox" aria-label="Back to inbox" className="pressable -ml-2 flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center">
          <Icon name="chevronLeft" size={22} />
        </Link>
        <div className="min-w-0 flex-1">
          <h1 className="t-title2 break-words">{thread.title}</h1>
          <p className="t-footnote" style={{ color: 'var(--muted)' }}>
            {thread.subtitle}
          </p>
        </div>
        {thread.petId && (thread.petCode ?? getPet(thread.petId)?.petCode) ? (
          <Link href={`/patients/${thread.petId}`} className="inline-flex min-h-[44px] shrink-0 items-center">
            <Chip label={(thread.petCode ?? getPet(thread.petId)!.petCode)} compact />
          </Link>
        ) : null}
      </div>

      {!clinicOpen ? (
        <p
          className="t-footnote mb-3 px-4 py-3"
          style={{ background: 'var(--blue-bg)', borderRadius: 11, color: 'var(--blue)' }}
        >
          The clinic team is offline until 9:00 AM. Your message is queued.
        </p>
      ) : null}

      <div className="mb-3 flex flex-col gap-3 rounded-[20px] border border-[var(--line)] p-[14px] min-[621px]:p-5" style={{ background: 'color-mix(in srgb, var(--bg) 55%, var(--card))', boxShadow: 'var(--glass-sheen), var(--shadow)' }}>
        {messages.map((m) =>
          m.kind === 'triageHandoff' ? (
            <HandoffCard key={m.id} m={m} />
          ) : (
            <div key={m.id}>
              <Bubble m={m} />
              {sentIds.has(m.id) ? (
                <div className="flex justify-end pt-1">
                  <SecondaryButton compact label="Delete reply" onClick={() => void deleteReply(m.id)} />
                </div>
              ) : null}
            </div>
          ),
        )}
        {messages.length === 0 ? (
          <p className="t-body" style={{ color: 'var(--muted)' }}>
            No messages yet.
          </p>
        ) : null}
      </div>

      {error ? (
        <p className="t-body pb-2" role="alert" style={{ color: 'var(--red)' }}>
          {error}
        </p>
      ) : null}

      <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-2 [scrollbar-width:none]" aria-label="Quick replies">
        {QUICK_REPLIES[role].map((q) => (
          <button
            key={q}
            type="button"
            onClick={() => setDraft(q)}
            className="pressable inline-flex min-h-[44px] shrink-0 items-center whitespace-nowrap rounded-full px-[9px] py-[6px] text-[11px] font-[800]"
            style={{
              background: 'var(--chip-bg)',
              border: '1px solid var(--line)',
              color: 'var(--chip-text)',
            }}
          >
            {q.length > 42 ? `${q.slice(0, 42)}…` : q}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2 pb-2">
        <label className="t-footnote shrink-0" htmlFor="reply-role" style={{ color: 'var(--muted)' }}>
          Replying as
        </label>
        <select
          id="reply-role"
          value={role}
          onChange={(e) => setRole(e.target.value as StaffRole)}
          className="t-body min-h-[44px] min-w-0 flex-1 px-3 py-2 outline-none min-[560px]:flex-none"
          style={{ background: 'var(--field)', border: '1px solid var(--line)', borderRadius: 12 }}
        >
          {staff.map((s) => (
            <option key={s.id} value={s.role}>
              {s.name} · {s.role === 'vet' ? 'Vet' : s.role === 'vetAssistant' ? 'Assistant' : 'Groomer'}
            </option>
          ))}
        </select>
        <label className="t-footnote shrink-0 min-[560px]:pl-2" htmlFor="assign" style={{ color: 'var(--muted)' }}>
          Assigned
        </label>
        <select
          id="assign"
          value={assignee}
          onChange={(e) => doAssign(e.target.value)}
          className="t-body min-h-[44px] min-w-[140px] flex-1 px-3 py-2 outline-none"
          style={{ background: 'var(--field)', border: '1px solid var(--line)', borderRadius: 12 }}
          aria-label="Assign thread to staff member"
        >
          <option value="">Unassigned</option>
          {activeStaff.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </div>

      {assignee ? (
        <p className="t-footnote pb-2">
          Assigned to {staff.find((x) => x.id === assignee)?.name ?? 'Staff'}
        </p>
      ) : null}

      <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-2 [scrollbar-width:none]" aria-label="Message templates">
        {COMPOSER_TEMPLATES.map((q) => (
          <button
            key={q}
            type="button"
            onClick={() => setDraft(q)}
            className="pressable inline-flex min-h-[44px] shrink-0 items-center whitespace-nowrap rounded-full px-[9px] py-[6px] text-[11px] font-[800]"
            style={{
              background: 'var(--chip-bg)',
              border: '1px solid var(--line)',
              color: 'var(--chip-text)',
            }}
          >
            {q.length > 42 ? `${q.slice(0, 42)}…` : q}
          </button>
        ))}
      </div>

      <div className="flex items-center gap-2 pb-6">
        <div
          className="flex min-h-[48px] flex-1 items-center px-[10px]"
          style={{ background: 'var(--field)', border: '1px solid var(--line)', borderRadius: 12 }}
        >
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') send(draft);
            }}
            placeholder="Write a reply…"
            aria-label="Write a reply"
            className="t-body w-full bg-transparent py-3 outline-none placeholder:text-[var(--taupe)]"
          />
        </div>
        <PrimaryButton label="Send" icon="send" compact onClick={() => send(draft)} disabled={sending || !draft.trim()} />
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
