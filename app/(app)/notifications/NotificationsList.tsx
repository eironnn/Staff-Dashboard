'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  SEED_TODAY,
  formatDateTime,
  type ClinicNotification,
  type NotificationKind,
} from '@/lib/data';
import { markAllNotificationsRead, markNotificationRead, restoreNotificationsUnread, unmarkNotificationRead } from '@/lib/actions';
import { UndoToast } from '@/components/UndoToast';
import { SecondaryButton } from '@/components/ui';
import { Icon, type IconName } from '@/components/ui/icons';
import {
  CARD_PAD,
  HERO,
  HERO_SUB,
  HERO_TITLE,
  ICON_TILE,
  SNAPSHOT,
} from '@/components/ui/html';

// Notifications — exact-HTML view-notifications: hero + role
// snapshot, card with .notice-toolbar (Mark all as read) and
// .notice-item rows (icon tile, copy, time + Open). Unread rows
// carry the tint gradient. Open marks read and navigates.

const KIND_ICON: Record<NotificationKind, IconName> = {
  booking: 'calendar',
  triage: 'alert',
  inbox: 'chat',
  order: 'bag',
  inventory: 'cart',
  reminder: 'bell',
  announcement: 'send',
  team: 'person',
};

function NotificationRow({
  n,
  onOpen,
  onUnmark,
}: {
  n: ClinicNotification;
  onOpen: (n: ClinicNotification) => void;
  onUnmark: (n: ClinicNotification) => void;
}) {
  const time = n.at.slice(0, 10) === SEED_TODAY ? 'Today' : formatDateTime(n.at);
  return (
    <div
      className={`grid grid-cols-[34px_minmax(0,1fr)] items-start gap-[11px] border-b border-[var(--line)] py-[14px] last:border-b-0 min-[621px]:grid-cols-[38px_minmax(0,1fr)_auto] ${
        n.read ? '' : '-mx-[14px] rounded-[12px] px-[14px]'
      }`}
      style={n.read ? undefined : { background: 'var(--grad-tint)' }}
    >
      <span className={ICON_TILE} aria-hidden="true">
        <Icon name={KIND_ICON[n.kind]} size={18} />
      </span>
      <span className="min-w-0">
        <strong className="block text-[11px] font-[700] leading-[1.35] text-[var(--title)] [overflow-wrap:anywhere]">
          {n.title}
          {n.read ? null : <span className="sr-only"> (unread)</span>}
        </strong>
        <span className="mt-[3px] block text-[9px] leading-[1.45] text-[var(--muted)] [overflow-wrap:anywhere]">
          {n.body}
        </span>
      </span>
      <span className="col-start-2 flex items-center gap-1.5 justify-self-start min-[621px]:col-start-auto min-[621px]:justify-self-end">
        <span className="whitespace-nowrap text-[9px] leading-[1.4] text-[var(--taupe)]">{time}</span>
        {n.read ? (
          <button
            type="button"
            onClick={() => onUnmark(n)}
            aria-label={`Mark ${n.title} unread again`}
            className="inline-flex min-h-[44px] items-center px-1 text-[12px] font-[800] text-[var(--accent-text,var(--brand))] underline underline-offset-[3px] transition-transform active:scale-[.98]"
          >
            Mark unread
          </button>
        ) : null}
        <SecondaryButton
          label="Open"
          onClick={() => onOpen(n)}
        />
      </span>
    </div>
  );
}

export default function NotificationsList({
  initialItems,
  roleLabel,
}: {
  initialItems: ClinicNotification[];
  roleLabel?: string;
}) {
  const router = useRouter();
  // Seeded per request from the server (see page.tsx): the role-scoped list
  // reflects notification-preference changes made on /settings. This page's
  // own mutations (mark read) still apply via the actions' return values.
  const [items, setItems] = useState<ClinicNotification[]>(initialItems);
  // Fresh server props on navigation / revalidation replace local state
  // (own mutations already match server truth via return values).
  // Render-phase adjustment (React's documented prop-change pattern):
  // an effect-based sync trips the set-state-in-effect lint rule.
  const [prevItems, setPrevItems] = useState(initialItems);
  if (prevItems !== initialItems) {
    setPrevItems(initialItems);
    setItems(initialItems);
  }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; undo: () => Promise<void> } | null>(null);
  const unread = items.filter((n) => !n.read).length;

  async function open(n: ClinicNotification) {
    setError(null);
    try {
      if (!n.read) {
        const updated = await markNotificationRead(n.id);
        setItems((prev) =>
          prev.map((x) => (x.id === updated.id ? updated : x)),
        );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
      return;
    }
    router.refresh(); // re-render the layout so the TopBar bell count updates
    router.push(n.href);
  }

  async function markAll() {
    const wasUnread = items.filter((n) => !n.read).map((n) => n.id);
    setBusy(true);
    setError(null);
    try {
      const list = await markAllNotificationsRead();
      setItems(list);
      setToast({
        message: 'All notifications marked read.',
        undo: async () => {
          const back = await restoreNotificationsUnread(wasUnread);
          setItems(back);
        },
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
    router.refresh();
  }

  async function unmark(n: ClinicNotification) {
    setError(null);
    try {
      const updated = await unmarkNotificationRead(n.id);
      setItems((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
      setToast({
        message: `${n.title} marked unread again.`,
        undo: async () => {
          const back = await markNotificationRead(n.id);
          setItems((prev) => prev.map((x) => (x.id === back.id ? back : x)));
        },
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    }
    router.refresh();
  }

  return (
    <>
      <div className={HERO}>
        <div>
          <h1 className={HERO_TITLE}>Notifications</h1>
          <p className={HERO_SUB}>
            Alerts only — tapping Open takes you to the page where the work happens. Your personal
            to-do list is My work.
          </p>
        </div>
        {roleLabel ? <span className={SNAPSHOT}>{roleLabel} alerts</span> : null}
      </div>

      <article className={CARD_PAD}>
        <div className="mb-3 flex justify-end">
          <SecondaryButton
            label="Mark all as read"
            disabled={busy || unread === 0}
            onClick={markAll}
          />
        </div>
        {error ? (
          <p role="alert" className="mb-2 mt-0 text-[10px] font-[700] text-[var(--red)]">
            {error}
          </p>
        ) : null}
        {items.length === 0 ? (
          <div className="p-7 text-center text-[11px] text-[var(--muted)]">You’re all caught up.</div>
        ) : (
          <div>
            {items.map((n) => (
              <NotificationRow key={n.id} n={n} onOpen={(x) => void open(x)} onUnmark={(x) => void unmark(x)} />
            ))}
          </div>
        )}
      </article>
      <p className="mb-0 mt-3 text-[10px] leading-[1.45] text-[var(--muted)]">
        Types you&apos;ve switched off in Settings are hidden here.
      </p>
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
