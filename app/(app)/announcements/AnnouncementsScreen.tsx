// Announcements — client screen. The list is seeded per request by
// page.tsx (server-wrapper pattern): sends/schedules/deletes made here
// and drafts from /admin must survive navigation and reload, which the
// client bundle's stale seed copy could never show. Own mutations still
// apply via action return values; the sync effect below re-applies fresh
// server props on navigation.
'use client';

import { useState } from 'react';
import {
  ANNOUNCEMENT_AUDIENCE_LABEL,
  formatDateTime,
  type Announcement,
} from '@/lib/data';
import {
  deleteAnnouncement,
  restoreAnnouncement,
  saveAnnouncementDraft,
  scheduleAnnouncement,
  sendAnnouncement,
  undoSendAnnouncement,
  unscheduleAnnouncement,
} from '@/lib/actions';
import {
  AnnouncementStatusBadge,
  DataRow,
  PrimaryButton,
  RowList,
  SecondaryButton,
  SectionHeader,
  SoftCard,
} from '@/components/ui';
import { UndoToast } from '@/components/UndoToast';

// /announcements — shared route, all three roles (plan §1.2, settled
// 2026-10-18: every role keeps the full composer). List + composer with
// 8-second Undo on send / schedule / delete. Demo only: sends are recorded,
// not delivered.

const inputStyle = { background: 'var(--field-bg)', borderRadius: 12 } as const;

interface Toast {
  message: string;
  undo: () => Promise<void>;
}

type ConfirmKind = 'send' | 'schedule' | 'delete';

function timeLine(a: Announcement): string {
  if (a.status === 'sent' && a.sentAt) {
    const count =
      a.audienceCount != null ? ` · ${a.audienceCount.toLocaleString()} app users` : '';
    return `Sent ${formatDateTime(a.sentAt)}${count}`;
  }
  if (a.status === 'scheduled' && a.scheduledFor) {
    return `Scheduled for ${formatDateTime(a.scheduledFor)}`;
  }
  return `Draft · saved ${formatDateTime(a.createdAt)}`;
}

function AnnouncementRow({
  a,
  onUpdated,
  onRemoved,
  onAdded,
  notify,
}: {
  a: Announcement;
  onUpdated: (a: Announcement) => void;
  onRemoved: (id: string) => void;
  onAdded: (a: Announcement) => void;
  notify: (t: Toast) => void;
}) {
  const [confirm, setConfirm] = useState<ConfirmKind | null>(null);
  const [scheduleAt, setScheduleAt] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run<T>(fn: () => Promise<T>, done: (value: T) => void) {
    setBusy(true);
    setError(null);
    try {
      const value = await fn();
      done(value);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  }

  const doSend = () =>
    run(() => sendAnnouncement(a.id), (sent) => {
      setConfirm(null);
      onUpdated(sent);
      notify({ message: 'Announcement sent.', undo: () => undoSendAnnouncement(a.id).then(onUpdated) });
    });

  const doSchedule = () =>
    run(() => scheduleAnnouncement(a.id, scheduleAt), (scheduled) => {
      setConfirm(null);
      setScheduleAt('');
      onUpdated(scheduled);
      notify({ message: 'Announcement scheduled.', undo: () => unscheduleAnnouncement(a.id).then(onUpdated) });
    });

  const doDelete = () => {
    const snapshot = { ...a };
    return run(() => deleteAnnouncement(a.id), (deleted) => {
      setConfirm(null);
      onRemoved(deleted.id);
      notify({ message: 'Announcement deleted.', undo: () => restoreAnnouncement(snapshot).then(onAdded) });
    });
  };

  return (
    <div className="py-1">
      <DataRow
        icon="send"
        title={a.title}
        wrapTitle
        subtitle={`${ANNOUNCEMENT_AUDIENCE_LABEL[a.audience]} · ${timeLine(a)}`}
        label={`Announcement: ${a.title}`}
        trailing={<AnnouncementStatusBadge status={a.status} />}
      />
      <p className="t-body break-words px-4 min-[560px]:px-12 pb-1 pt-0.5" style={{ color: 'var(--ink-soft)' }}>
        {a.body}
      </p>
      {a.status !== 'sent' ? (
        <div className="flex flex-wrap gap-2 px-4 min-[560px]:px-12 pb-2">
          <PrimaryButton
            compact
            label="Send now"
            disabled={busy}
            onClick={() => setConfirm('send')}
          />
          {a.status === 'draft' ? (
            <SecondaryButton
              compact
              label="Schedule"
              disabled={busy}
              onClick={() => setConfirm('schedule')}
            />
          ) : (
            <SecondaryButton
              compact
              label="Unschedule"
              disabled={busy}
              onClick={() => run(() => unscheduleAnnouncement(a.id), onUpdated)}
            />
          )}
          <SecondaryButton
            compact
            label="Delete"
            disabled={busy}
            onClick={() => setConfirm('delete')}
          />
        </div>
      ) : null}
      {confirm ? (
        <div
          className="mx-4 mb-3 rounded-2xl p-4"
          style={{ background: 'var(--field-bg)' }}
          role="alertdialog"
          aria-label={`${confirm === 'send' ? 'Send' : confirm === 'schedule' ? 'Schedule' : 'Delete'} announcement: ${a.title}`}
        >
          <p className="t-headline break-words">
            {confirm === 'send'
              ? `Send \u201C${a.title}\u201D now?`
              : confirm === 'schedule'
                ? `Schedule \u201C${a.title}\u201D?`
                : `Delete \u201C${a.title}\u201D?`}
          </p>
          <p className="t-footnote pt-1" style={{ color: 'var(--ink-soft)' }}>
            {confirm === 'send'
              ? `Goes to ${ANNOUNCEMENT_AUDIENCE_LABEL[a.audience]}. Recorded in the system. You have 8 seconds to undo.`
              : confirm === 'schedule'
                ? 'Pick when it should go out. You can unschedule it any time before then.'
                : 'Drafts and scheduled announcements can be deleted. Sent ones stay in the record.'}
          </p>
          {confirm === 'schedule' ? (
            <div className="pt-3">
              <label className="t-caption font-semibold" htmlFor={`sched-${a.id}`}>
                Send at
              </label>
              <input
                id={`sched-${a.id}`}
                type="datetime-local"
                value={scheduleAt}
                onChange={(e) => setScheduleAt(e.target.value)}
                className="t-body mt-1 block min-h-[44px] w-full px-3 outline-none"
                style={inputStyle}
              />
            </div>
          ) : null}
          {error ? (
            <p role="alert" className="t-footnote pt-2 font-semibold" style={{ color: 'var(--destructive)' }}>
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2 pt-3">
            {confirm === 'send' ? (
              <PrimaryButton compact label="Send now" disabled={busy} onClick={doSend} />
            ) : confirm === 'schedule' ? (
              <PrimaryButton compact label="Schedule" disabled={busy || !scheduleAt} onClick={doSchedule} />
            ) : (
              <PrimaryButton compact destructive label="Delete" disabled={busy} onClick={doDelete} />
            )}
            <SecondaryButton compact label="Cancel" onClick={() => { setConfirm(null); setError(null); }} />
          </div>
        </div>
      ) : null}
      {error && !confirm ? (
        <p role="alert" className="t-footnote px-4 min-[560px]:px-12 pb-2 font-semibold" style={{ color: 'var(--destructive)' }}>
          {error}
        </p>
      ) : null}
    </div>
  );
}

export default function AnnouncementsScreen({
  initialItems,
}: {
  initialItems: Announcement[];
}) {
  const [items, setItems] = useState<Announcement[]>(initialItems);
  // Fresh server props on navigation / revalidation replace local state
  // (own mutations already match server truth via return values).
  // Render-phase adjustment (React's documented prop-change pattern):
  // an effect-based sync trips the set-state-in-effect lint rule.
  const [prevItems, setPrevItems] = useState(initialItems);
  if (prevItems !== initialItems) {
    setPrevItems(initialItems);
    setItems(initialItems);
  }
  const [toast, setToast] = useState<Toast | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [audience, setAudience] = useState<Announcement['audience']>('all');
  const [scheduleAt, setScheduleAt] = useState('');
  const [confirmSend, setConfirmSend] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function updateItem(next: Announcement) {
    setItems((prev) => prev.map((x) => (x.id === next.id ? next : x)));
  }

  function removeItem(id: string) {
    setItems((prev) => prev.filter((x) => x.id !== id));
  }

  function addItem(a: Announcement) {
    // Appended, matching the server store's push order.
    setItems((prev) => [...prev, a]);
  }

  function clearForm() {
    setTitle('');
    setBody('');
    setScheduleAt('');
    setConfirmSend(false);
  }

  async function run<T>(fn: () => Promise<T>, done: (value: T) => void) {
    setBusy(true);
    setError(null);
    try {
      const value = await fn();
      done(value);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  }

  const doSaveDraft = () =>
    run(() => saveAnnouncementDraft({ title, body, audience }), (a) => {
      clearForm();
      addItem(a);
    });

  const doComposerSchedule = () =>
    run(async () => {
      const a = await saveAnnouncementDraft({ title, body, audience });
      return scheduleAnnouncement(a.id, scheduleAt);
    }, (scheduled) => {
      clearForm();
      addItem(scheduled);
      setToast({
        message: 'Announcement scheduled.',
        undo: () => unscheduleAnnouncement(scheduled.id).then(updateItem),
      });
    });

  const doComposerSend = () =>
    run(async () => {
      const a = await saveAnnouncementDraft({ title, body, audience });
      return sendAnnouncement(a.id);
    }, (sent) => {
      clearForm();
      addItem(sent);
      setToast({
        message: 'Announcement sent.',
        undo: () => undoSendAnnouncement(sent.id).then(updateItem),
      });
    });

  async function undoToast() {
    const t = toast;
    setToast(null);
    if (!t) return;
    try {
      // Each undo closure already syncs local state from the action result.
      await t.undo();
    } catch {
      /* already reverted or handled */
    }
  }

  return (
    <>
      <h1 className="t-large-title pb-2 pt-6">Announcements</h1>
      <p className="t-footnote pb-2" style={{ color: 'var(--ink-soft)' }}>
        Messages to app users — holiday hours, new slots, health reminders.
      </p>

      <SectionHeader title="New announcement" />
      <SoftCard>
        <div className="flex flex-col gap-3">
          <div>
            <label className="t-caption font-semibold" htmlFor="an-title">
              Title
            </label>
            <input
              id="an-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="t-body mt-1 block min-h-[44px] w-full px-3 outline-none"
              style={inputStyle}
              maxLength={80}
            />
          </div>
          <div>
            <label className="t-caption font-semibold" htmlFor="an-body">
              Message
            </label>
            <textarea
              id="an-body"
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={4}
              className="t-body mt-1 block min-h-[44px] w-full px-3 py-2 outline-none"
              style={inputStyle}
            />
          </div>
          <div className="flex flex-col gap-3 sm:flex-row">
            <div className="flex-1">
              <label className="t-caption font-semibold" htmlFor="an-audience">
                Audience
              </label>
              <select
                id="an-audience"
                value={audience}
                onChange={(e) => setAudience(e.target.value as Announcement['audience'])}
                className="t-body mt-1 block min-h-[44px] w-full px-3 outline-none"
                style={inputStyle}
              >
                <option value="all">{ANNOUNCEMENT_AUDIENCE_LABEL.all}</option>
                <option value="app-users">{ANNOUNCEMENT_AUDIENCE_LABEL['app-users']}</option>
              </select>
            </div>
            <div className="flex-1">
              <label className="t-caption font-semibold" htmlFor="an-at">
                Send at <span style={{ color: 'var(--ink-soft)' }}>(for scheduling)</span>
              </label>
              <input
                id="an-at"
                type="datetime-local"
                value={scheduleAt}
                onChange={(e) => setScheduleAt(e.target.value)}
                className="t-body mt-1 block min-h-[44px] w-full px-3 outline-none"
                style={inputStyle}
              />
            </div>
          </div>
          {error ? (
            <p role="alert" className="t-footnote font-semibold" style={{ color: 'var(--destructive)' }}>
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2 pt-1">
            <SecondaryButton label="Save draft" disabled={busy} onClick={doSaveDraft} />
            <SecondaryButton label="Schedule" disabled={busy || !scheduleAt} onClick={doComposerSchedule} />
            <PrimaryButton label="Send now" disabled={busy} onClick={() => setConfirmSend(true)} />
            <SecondaryButton
              label="Clear"
              disabled={busy || (!title && !body && !scheduleAt)}
              onClick={() => {
                // Phase C: clearing the composer is reversible — snapshot
                // the draft first; toast Undo (and the shell control)
                // restore it exactly.
                const snapshot = { title, body, audience, scheduleAt };
                clearForm();
                setToast({
                  message: 'Composer cleared.',
                  undo: async () => {
                    setTitle(snapshot.title);
                    setBody(snapshot.body);
                    setAudience(snapshot.audience);
                    setScheduleAt(snapshot.scheduleAt);
                  },
                });
              }}
            />
          </div>
          {confirmSend ? (
            <div
              className="rounded-2xl p-4"
              style={{ background: 'var(--field-bg)' }}
              role="alertdialog"
              aria-label="Send announcement now?"
            >
              <p className="t-headline">Send this announcement now?</p>
              <p className="t-footnote pt-1" style={{ color: 'var(--ink-soft)' }}>
                Goes to {ANNOUNCEMENT_AUDIENCE_LABEL[audience]}. Recorded in the
                system. You have 8 seconds to undo.
              </p>
              <div className="flex flex-wrap gap-2 pt-3">
                <PrimaryButton compact label="Send now" disabled={busy} onClick={doComposerSend} />
                <SecondaryButton compact label="Cancel" onClick={() => setConfirmSend(false)} />
              </div>
            </div>
          ) : null}
        </div>
      </SoftCard>

      <SectionHeader title={items.length > 0 ? `All announcements (${items.length})` : 'All announcements'} />
      {items.length === 0 ? (
        <p className="t-body pt-1" style={{ color: 'var(--ink-soft)' }}>
          No announcements yet — compose one above.
        </p>
      ) : (
        <RowList>
          {items.map((a) => (
            <AnnouncementRow
              key={a.id}
              a={a}
              onUpdated={updateItem}
              onRemoved={removeItem}
              onAdded={addItem}
              notify={setToast}
            />
          ))}
        </RowList>
      )}

      {toast ? (
        <UndoToast message={toast.message} onUndo={undoToast} onDone={() => setToast(null)} />
      ) : null}

      <p className="t-caption pt-4" style={{ color: 'var(--ink-soft)' }}>
        Announcements are recorded in the system.
      </p>
    </>
  );
}
