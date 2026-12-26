'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  formatDateTime,
  type ClinicNotification,
  type NotificationKind,
} from '@/lib/data';
import { markAllNotificationsRead, markNotificationRead, restoreNotificationsUnread, unmarkNotificationRead } from '@/lib/actions';
import { UndoToast } from '@/components/UndoToast';
import { FadeIn, RowList, SecondaryButton, SectionHeader } from '@/components/ui';
import { Icon, type IconName } from '@/components/ui/icons';
import { HERO_TITLE } from '@/components/ui/html';

// Notification center (Phase H) — role-scoped list with read controls.
// Tapping a notification marks it read and opens its page.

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
  return (
    <button
      type="button"
      onClick={() => onOpen(n)}
      aria-label={`${n.title}. ${n.read ? 'Read' : 'Unread'}. Opens ${n.href}.`}
      className={`pressable grid min-h-[48px] w-full grid-cols-[38px_minmax(0,1fr)_auto_auto] max-[480px]:grid-cols-[38px_minmax(0,1fr)_auto] items-start gap-[11px] px-4 py-[14px] text-left ${n.read ? '' : 'rounded-[12px]'}`}
      style={n.read ? undefined : { background: 'var(--grad-tint)' }}
    >
      <span
        className="grid h-[38px] w-[38px] shrink-0 place-items-center rounded-[11px]"
        style={{ background: 'var(--grad-tint)', color: 'var(--brand)' }}
        aria-hidden="true"
      >
        <Icon name={KIND_ICON[n.kind]} size={18} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[12px] font-[800] text-[var(--title)]">{n.title}</span>
        <span className="mt-[3px] block text-[11px] leading-[1.45] text-[var(--muted)] [overflow-wrap:anywhere]">{n.body}</span>
        <span className="mt-[3px] block text-[10px] text-[var(--taupe)]">
          {formatDateTime(n.at)}
        </span>
      </span>
      {n.read ? (
        // A <button> inside the row <button> is invalid HTML: the parser
        // splits the row, so SSR HTML and the hydrated DOM disagree
        // (React #418 on /notifications). A span with button behaviour
        // keeps the DOM the parser produces identical to React's.
        <span
          role="button"
          tabIndex={0}
          onClick={(e) => {
            e.stopPropagation();
            onUnmark(n);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              e.stopPropagation();
              onUnmark(n);
            }
          }}
          aria-label={`Mark ${n.title} unread again`}
          className="pressable t-caption inline-flex min-h-[44px] shrink-0 items-center px-1 font-semibold underline"
          style={{ color: 'var(--brand-strong)' }}
        >
          Mark unread
        </span>
      ) : (
        <span
          className="t-caption shrink-0 font-semibold"
          style={{ color: 'var(--brand-strong)' }}
        >
          Unread
        </span>
      )}
      <span className="flex items-center justify-self-end max-[480px]:hidden" aria-hidden="true">
        <span style={{ color: 'var(--taupe)' }}>
          <Icon name="chevronRight" size={18} strokeWidth={2.2} />
        </span>
      </span>
    </button>
  );
}

export default function NotificationsList({
  initialItems,
}: {
  initialItems: ClinicNotification[];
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
      <h1 className={`${HERO_TITLE} pt-6`}>Notifications</h1>
      <p className="mb-6 mt-[9px] text-[15px] leading-[1.45] text-[var(--muted)]">
        What needs your attention — scoped to your role. Notifications are
        alerts only; your task list lives in My Work.
      </p>

      <div className="flex items-center justify-between gap-2">
        <SectionHeader title={unread > 0 ? `${unread} unread` : 'All caught up'} />
        <SecondaryButton
          compact
          label="Mark all read"
          disabled={busy || unread === 0}
          onClick={markAll}
        />
      </div>

      {error ? (
        <p role="alert" className="t-footnote pb-2 font-semibold" style={{ color: 'var(--red)' }}>
          {error}
        </p>
      ) : null}

      {items.length === 0 ? (
        <p className="t-body pt-2" style={{ color: 'var(--muted)' }}>
          No notifications for your role.
        </p>
      ) : (
        <FadeIn index={0}>
          <RowList>
            {items.map((n) => (
              <NotificationRow key={n.id} n={n} onOpen={(x) => void open(x)} onUnmark={(x) => void unmark(x)} />
            ))}
          </RowList>
        </FadeIn>
      )}
      <p className="t-footnote pt-3" style={{ color: 'var(--muted)' }}>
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
