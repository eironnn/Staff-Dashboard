// Announcements — client screen. The list is seeded per request by
// page.tsx (server-wrapper pattern): sends/schedules/deletes made here
// and drafts from /admin must survive navigation and reload, which the
// client bundle's stale seed copy could never show. Own mutations still
// apply via action return values; the sync effect below re-applies fresh
// server props on navigation.
'use client';

import { useState } from 'react';
import {
  ANNOUNCEMENT_CHANNEL_LABEL,
  formatDateTime,
  type Announcement,
  type AnnouncementChannel,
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
import { PrimaryButton, SecondaryButton } from '@/components/ui';
import { UndoToast } from '@/components/UndoToast';
import {
  BADGE,
  BADGE_TONE,
  CARD_PAD,
  HERO,
  HERO_SUB,
  HERO_TITLE,
  SECTION_HEAD,
  SECTION_SUB,
  SECTION_TITLE,
  SNAPSHOT,
} from '@/components/ui/html';

// /announcements — shared route, all three roles (plan §1.2, settled
// 2026-10-18: every role keeps the full composer). List + composer with
// 8-second Undo on send / schedule / delete. Demo only: sends are recorded,
// not delivered.

/** HTML .field (10px/720) + .control (15px inherit, 44px target floor). */
const FIELD10 = 'grid gap-[5px] text-[10px] font-[720] text-[var(--muted)]';
const CONTROL15 =
  'min-h-[44px] w-full rounded-[12px] border border-[var(--line)] bg-[var(--field)] px-[10px] py-2 text-[15px] text-[var(--text)] outline-none transition-[border-color,box-shadow] duration-150 placeholder:text-[var(--muted)] focus:border-[var(--brand)] focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--brand)_15%,transparent)]';

/** HTML announcement templates — fill the real title/body fields. */
const TEMPLATES = [
  {
    key: 'hours',
    label: 'Clinic hours',
    title: 'Clinic hours update',
    body: 'Our clinic hours have changed. Please review the updated schedule before your visit or call the clinic if you need to reschedule.',
  },
  {
    key: 'delay',
    label: 'Service delay',
    title: 'Service delay today',
    body: 'We\u2019re running behind schedule today. If you have an appointment, please allow extra time and watch for a direct update from our team.',
  },
  {
    key: 'reminder',
    label: 'Appointment reminder',
    title: 'Appointment reminder',
    body: 'Please check your upcoming appointment details and arrive 10 minutes early for intake. Contact the clinic if you need to make a change.',
  },
] as const;

/** HTML audience labels mapped to the stored audience values. */
const AUDIENCE_TEXT: Record<Announcement['audience'], string> = {
  all: 'All customers',
  'app-users': 'Customers with appointments',
  'awaiting-pickup': 'Customers awaiting pickup',
};

/** Honest delivery copy: only the in-app banner is delivered today. */
function channelNote(channel: AnnouncementChannel): string {
  return channel === 'in-app'
    ? 'Delivered as a customer app banner.'
    : `Recorded in-app; ${ANNOUNCEMENT_CHANNEL_LABEL[channel]} delivery provider not connected.`;
}

interface Toast {
  message: string;
  undo: () => Promise<void>;
}

type ConfirmKind = 'send' | 'schedule' | 'delete';

function timeLine(a: Announcement): string {
  if (a.status === 'sent' && a.sentAt) {
    const count =
      a.audienceCount != null
        ? ` · ${a.audienceCount.toLocaleString()} recipient${a.audienceCount === 1 ? '' : 's'}`
        : '';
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

  const statusTone =
    a.status === 'sent' ? 'green' : a.status === 'scheduled' ? 'blue' : 'amber';
  const statusLabel =
    a.status === 'sent' ? 'Sent' : a.status === 'scheduled' ? 'Scheduled' : 'Draft';

  return (
    <div className="border-b border-[var(--line)] py-[13px] last:border-b-0 last:pb-0">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
        <div className="min-w-0">
          <strong className="block text-[12px] font-[700] text-[var(--title)] [overflow-wrap:anywhere]">
            {a.title}
          </strong>
          <p className="mb-0 mt-[3px] text-[10px] text-[var(--muted)]">
            {AUDIENCE_TEXT[a.audience]} · {ANNOUNCEMENT_CHANNEL_LABEL[a.channel ?? 'in-app']} · {timeLine(a)}
          </p>
          <p className="mb-0 mt-[3px] whitespace-pre-wrap text-[10px] text-[var(--muted)] [overflow-wrap:anywhere]">
            {a.body}
          </p>
        </div>
        <span className={`${BADGE} ${BADGE_TONE[statusTone]} shrink-0`}>
          <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
          {statusLabel}
        </span>
      </div>
      {a.status !== 'sent' ? (
        <div className="mt-3 flex flex-wrap gap-[7px]">
          <PrimaryButton label="Send now" disabled={busy} onClick={() => setConfirm('send')} />
          {a.status === 'draft' ? (
            <SecondaryButton
              label="Schedule"
              disabled={busy}
              onClick={() => setConfirm('schedule')}
            />
          ) : (
            <SecondaryButton
              label="Unschedule"
              disabled={busy}
              onClick={() => run(() => unscheduleAnnouncement(a.id), onUpdated)}
            />
          )}
          <PrimaryButton
            destructive
            label="Delete"
            disabled={busy}
            onClick={() => setConfirm('delete')}
          />
        </div>
      ) : null}
      {confirm ? (
        <div
          className="mt-3 rounded-[11px] bg-[var(--field)] p-[13px]"
          role="alertdialog"
          aria-label={`${confirm === 'send' ? 'Send' : confirm === 'schedule' ? 'Schedule' : 'Delete'} announcement: ${a.title}`}
        >
          <strong className="block text-[12px] text-[var(--title)] [overflow-wrap:anywhere]">
            {confirm === 'send'
              ? `Send \u201C${a.title}\u201D now?`
              : confirm === 'schedule'
                ? `Schedule \u201C${a.title}\u201D?`
                : `Delete \u201C${a.title}\u201D?`}
          </strong>
          <p className="mb-0 mt-[3px] text-[10px] text-[var(--muted)]">
            {confirm === 'send'
              ? `Goes to ${AUDIENCE_TEXT[a.audience]} via ${ANNOUNCEMENT_CHANNEL_LABEL[a.channel ?? 'in-app']}. ${channelNote(a.channel ?? 'in-app')} You have 8 seconds to undo.`
              : confirm === 'schedule'
                ? 'Pick when it should go out. You can unschedule it any time before then.'
                : 'Drafts and scheduled announcements can be deleted. Sent ones stay in the record.'}
          </p>
          {confirm === 'schedule' ? (
            <label className={`${FIELD10} mt-3`} htmlFor={`sched-${a.id}`}>
              Send at
              <input
                id={`sched-${a.id}`}
                type="datetime-local"
                value={scheduleAt}
                onChange={(e) => setScheduleAt(e.target.value)}
                className={CONTROL15}
                style={{ colorScheme: 'light dark' }}
              />
            </label>
          ) : null}
          {error ? (
            <p role="alert" className="mb-0 mt-3 text-[11px] font-[700] text-[var(--red)]">
              {error}
            </p>
          ) : null}
          <div className="mt-3 flex flex-wrap gap-[7px]">
            {confirm === 'send' ? (
              <PrimaryButton label="Send now" disabled={busy} onClick={doSend} />
            ) : confirm === 'schedule' ? (
              <PrimaryButton label="Schedule" disabled={busy || !scheduleAt} onClick={doSchedule} />
            ) : (
              <PrimaryButton destructive label="Delete" disabled={busy} onClick={doDelete} />
            )}
            <SecondaryButton
              label="Cancel"
              onClick={() => {
                setConfirm(null);
                setError(null);
              }}
            />
          </div>
        </div>
      ) : null}
      {error && !confirm ? (
        <p role="alert" className="mb-0 mt-3 text-[11px] font-[700] text-[var(--red)]">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export default function AnnouncementsScreen({
  initialItems,
  audienceCounts,
}: {
  initialItems: Announcement[];
  audienceCounts?: { all: number; awaitingPickup: number };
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
  const [channel, setChannel] = useState<AnnouncementChannel>('in-app');
  const [scheduleAt, setScheduleAt] = useState('');
  const [confirmSend, setConfirmSend] = useState(false);
  const [previewed, setPreviewed] = useState(false);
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
    setPreviewed(false);
  }

  function doPreview() {
    if (!title.trim() || !body.trim()) {
      setError('Add a title and message to preview.');
      document
        .getElementById(!title.trim() ? 'an-title' : 'an-body')
        ?.focus();
      return;
    }
    setError(null);
    setPreviewed(true);
    document
      .getElementById('announcement-preview')
      ?.scrollIntoView({ block: 'nearest' });
  }

  async function doCopy() {
    try {
      await navigator.clipboard.writeText(`${title.trim()}\n\n${body.trim()}`);
      setToast({
        message: 'Announcement copied — ready to paste.',
        undo: async () => {},
      });
    } catch {
      setError('Copy failed — select the preview text and copy it manually.');
    }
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
    run(() => saveAnnouncementDraft({ title, body, audience, channel }), (a) => {
      clearForm();
      addItem(a);
    });

  const doComposerSchedule = () =>
    run(async () => {
      const a = await saveAnnouncementDraft({ title, body, audience, channel });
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
      const a = await saveAnnouncementDraft({ title, body, audience, channel });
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
      <div className={HERO}>
        <div>
          <h1 className={HERO_TITLE}>Announcements</h1>
          <p className={HERO_SUB}>Prepare clear clinic updates for customers.</p>
        </div>
        <span className={SNAPSHOT}>Draft and copy</span>
      </div>

      <div className="grid grid-cols-1 items-start gap-[17px] min-[861px]:grid-cols-[minmax(0,1.15fr)_minmax(280px,.85fr)]">
        <article className="rounded-[20px] border border-[var(--line)] bg-[var(--card)] p-[15px] shadow-[var(--glass-sheen),var(--shadow)] [backdrop-filter:var(--glass-blur)] min-[621px]:p-5">
          <div className={SECTION_HEAD}>
            <div>
              <h2 className={SECTION_TITLE}>Compose an announcement</h2>
              <p className={SECTION_SUB}>Start with a template or write your own.</p>
            </div>
          </div>
          <div className="mt-[7px] flex flex-wrap gap-[7px]" aria-label="Announcement templates">
            {TEMPLATES.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => {
                  setTitle(t.title);
                  setBody(t.body);
                  setPreviewed(false);
                  setError(null);
                }}
                className="inline-flex min-h-[44px] items-center rounded-full border border-[var(--line)] bg-[var(--chip-bg)] px-[10px] py-[7px] text-[10px] font-[760] text-[var(--chip-text)] transition-[border-color,transform] duration-150 hover:border-[var(--taupe)] active:scale-[.98]"
              >
                {t.label}
              </button>
            ))}
          </div>
          <div className="mt-[17px] grid grid-cols-1 gap-3 min-[621px]:grid-cols-2">
            <label className={FIELD10} htmlFor="an-audience">
              Audience
              <select
                id="an-audience"
                value={audience}
                onChange={(e) => setAudience(e.target.value as Announcement['audience'])}
                className={CONTROL15}
              >
                <option value="all">All customers</option>
                <option value="app-users">Customers with appointments</option>
                <option value="awaiting-pickup">
                  Customers awaiting pickup
                </option>
              </select>
            </label>
            <label className={FIELD10} htmlFor="an-channel">
              Channel
              <select
                id="an-channel"
                value={channel}
                onChange={(e) => setChannel(e.target.value as AnnouncementChannel)}
                className={CONTROL15}
              >
                <option value="in-app">Customer app banner</option>
                <option value="sms">SMS</option>
                <option value="email">Email</option>
                <option value="push">Push notification</option>
              </select>
            </label>
            <p className="mb-0 text-[10px] text-[var(--muted)] min-[621px]:col-span-2" aria-live="polite">
              {audience === 'awaiting-pickup' && audienceCounts
                ? `${audienceCounts.awaitingPickup} customer${audienceCounts.awaitingPickup === 1 ? '' : 's'} with an order ready for pickup. `
                : audience === 'all' && audienceCounts
                  ? `${audienceCounts.all} registered customers. `
                  : ''}
              {channelNote(channel)}
            </p>
            <label className={`${FIELD10} min-[621px]:col-span-2`} htmlFor="an-title">
              Title
              <input
                id="an-title"
                type="text"
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  setPreviewed(false);
                }}
                maxLength={60}
                placeholder="Short, specific headline"
                className={CONTROL15}
              />
            </label>
            <label className={`${FIELD10} min-[621px]:col-span-2`} htmlFor="an-body">
              Message
              <textarea
                id="an-body"
                value={body}
                onChange={(e) => {
                  setBody(e.target.value);
                  setPreviewed(false);
                }}
                maxLength={280}
                placeholder="Explain what changed and what customers should do."
                className={`${CONTROL15} min-h-[70px] resize-y`}
              />
            </label>
            <label className={`${FIELD10} min-[621px]:col-span-2`} htmlFor="an-at">
              Send at (for scheduling)
              <input
                id="an-at"
                type="datetime-local"
                value={scheduleAt}
                onChange={(e) => setScheduleAt(e.target.value)}
                className={CONTROL15}
                style={{ colorScheme: 'light dark' }}
              />
            </label>
          </div>
          {error ? (
            <p role="alert" className="mb-0 mt-3 text-[11px] font-[700] text-[var(--red)]">
              {error}
            </p>
          ) : null}
          <div className="mt-3 flex flex-wrap gap-[7px]">
            <PrimaryButton label="Preview announcement" disabled={busy} onClick={doPreview} />
            <SecondaryButton
              label="Clear"
              disabled={busy || (!title && !body && !scheduleAt)}
              onClick={() => {
                const snapshot = { title, body, audience, channel, scheduleAt };
                clearForm();
                setToast({
                  message: 'Composer cleared.',
                  undo: async () => {
                    setTitle(snapshot.title);
                    setBody(snapshot.body);
                    setAudience(snapshot.audience);
                    setChannel(snapshot.channel);
                    setScheduleAt(snapshot.scheduleAt);
                  },
                });
              }}
            />
          </div>
          <div className="mt-[7px] flex flex-wrap gap-[7px]">
            <SecondaryButton label="Save draft" disabled={busy} onClick={doSaveDraft} />
            <SecondaryButton
              label="Schedule"
              disabled={busy || !scheduleAt}
              onClick={doComposerSchedule}
            />
            <PrimaryButton label="Send now" disabled={busy} onClick={() => setConfirmSend(true)} />
          </div>
          {confirmSend ? (
            <div
              className="mt-3 rounded-[11px] bg-[var(--field)] p-[13px]"
              role="alertdialog"
              aria-label="Send announcement now?"
            >
              <strong className="block text-[12px] text-[var(--title)]">
                Send this announcement now?
              </strong>
              <p className="mb-0 mt-[3px] text-[10px] text-[var(--muted)]">
                Goes to {AUDIENCE_TEXT[audience]} via{' '}
                {ANNOUNCEMENT_CHANNEL_LABEL[channel]}. {channelNote(channel)}{' '}
                You have 8 seconds to undo.
              </p>
              <div className="mt-3 flex flex-wrap gap-[7px]">
                <PrimaryButton label="Send now" disabled={busy} onClick={doComposerSend} />
                <SecondaryButton label="Cancel" onClick={() => setConfirmSend(false)} />
              </div>
            </div>
          ) : null}
        </article>

        <div className="grid gap-[11px] min-[621px]:gap-[17px]">
          <article
            id="announcement-preview"
            className="rounded-[20px] border border-[var(--line)] bg-[var(--card)] p-[15px] shadow-[var(--glass-sheen),var(--shadow)] [backdrop-filter:var(--glass-blur)] min-[621px]:p-5"
            aria-label="Customer preview"
          >
            <div className={SECTION_HEAD}>
              <div>
                <h2 className={SECTION_TITLE}>Customer preview</h2>
                <p className={SECTION_SUB}>Review the exact message before sharing it.</p>
              </div>
            </div>
            <div
              className="mt-[15px] rounded-[16px] border border-[var(--line)] p-[15px]"
              style={{
                background:
                  'linear-gradient(160deg, var(--field), color-mix(in srgb, var(--brand-soft) 60%, var(--field)))',
              }}
              aria-live="polite"
            >
              <div className="text-[9px] font-[800] uppercase tracking-[.06em] text-[var(--taupe)]">
                {ANNOUNCEMENT_CHANNEL_LABEL[channel]}
              </div>
              <div className="mt-2 break-words text-[15px] font-[820] text-[var(--title)]">
                {title.trim() || 'Your announcement preview will appear here'}
              </div>
              <p className="mb-0 mt-[5px] whitespace-pre-wrap break-words text-[11px] text-[var(--muted)]">
                {body.trim() || 'Choose a template or enter a title and message.'}
              </p>
              <div className="mt-3 flex flex-wrap gap-1.5">
                <span className={`${BADGE} ${BADGE_TONE.blue}`}>
                  <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
                  {AUDIENCE_TEXT[audience]}
                </span>
                <span className={`${BADGE} ${BADGE_TONE.blue}`}>
                  {ANNOUNCEMENT_CHANNEL_LABEL[channel]}
                </span>
                {scheduleAt ? (
                  <span className={`${BADGE} ${BADGE_TONE.blue}`}>
                    {scheduleAt.replace('T', ' ')}
                  </span>
                ) : null}
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-[7px]">
              <PrimaryButton
                label="Copy announcement"
                disabled={!previewed || !title.trim() || !body.trim()}
                onClick={() => void doCopy()}
              />
            </div>
            <p className="mb-0 mt-3 text-[10px] text-[var(--muted)]">
              Copy creates a ready-to-paste message for the customer app.
            </p>
          </article>

          <article className={CARD_PAD}>
            <div className={SECTION_HEAD}>
              <div>
                <h2 className={SECTION_TITLE}>Keep it easy to act on</h2>
                <p className={SECTION_SUB}>One update, one next step.</p>
              </div>
            </div>
            {[
              ['Lead with the change', 'Say what is different before adding context.', 'Clear'],
              [
                'Name the next step',
                'Tell customers whether to wait, call, or keep their appointment.',
                'Useful',
              ],
            ].map(([titleText, bodyText, badge]) => (
              <div
                key={badge}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3 border-b border-[var(--line)] py-[13px] last:border-b-0 last:pb-0"
              >
                <div className="min-w-0">
                  <strong className="block text-[12px] font-[700] text-[var(--title)]">
                    {titleText}
                  </strong>
                  <p className="mb-0 mt-[3px] text-[10px] text-[var(--muted)]">{bodyText}</p>
                </div>
                <span className={`${BADGE} ${BADGE_TONE.green} shrink-0`}>
                  <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
                  {badge}
                </span>
              </div>
            ))}
          </article>
        </div>
      </div>

      <article className={`${CARD_PAD} mt-[17px]`}>
        <div className={SECTION_HEAD}>
          <div>
            <h2 className={SECTION_TITLE}>
              {items.length > 0 ? `All announcements (${items.length})` : 'All announcements'}
            </h2>
            <p className={SECTION_SUB}>Drafts, scheduled, and sent updates.</p>
          </div>
        </div>
        {items.length === 0 ? (
          <p className="m-0 text-[12px] text-[var(--muted)]">
            No announcements yet — compose one above.
          </p>
        ) : (
          <div>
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
          </div>
        )}
      </article>

      {toast ? (
        <UndoToast message={toast.message} onUndo={undoToast} onDone={() => setToast(null)} />
      ) : null}

    </>
  );
}
