'use client';

import Link from 'next/link';
import { ACCESS_ROLE_LABEL, type AccessRole } from '@/lib/access';
import { FadeIn, Icon } from '@/components/ui';
import {
  BADGE,
  BADGE_TONE,
  CARD_PAD,
  EMPTY_STATE,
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
// "Assigned today" (.work-item rows + open-count badge) and a
// "Queue summary" aside (.queue-link counts). Queue counts are the
// same live tasks grouped by destination — nothing invented.
const QUEUE_LABEL: Record<string, { label: string; sub: string }> = {
  '/bookings': { label: 'Booking requests', sub: 'Waiting for a decision' },
  '/triage': { label: 'Triage queue', sub: 'Awaiting a verdict' },
  '/orders': { label: 'Orders', sub: 'Awaiting pickup' },
  '/admin/team': { label: 'Team invites', sub: 'Invite pending' },
  '/announcements': { label: 'Announcements', sub: 'Scheduled to go out' },
};

function queueGroup(href: string): string {
  if (href.startsWith('/inbox')) return '/inbox';
  return href;
}

export default function MyWorkList({ role, tasks }: { role: AccessRole; tasks: Task[] }) {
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
            Tasks for {ACCESS_ROLE_LABEL[role]} — pulled from bookings, triage, orders, and inbox.
          </p>
        </div>
        <span className={SNAPSHOT}>{ACCESS_ROLE_LABEL[role]} priorities</span>
      </div>

      <div className="grid grid-cols-1 items-start gap-[11px] min-[901px]:grid-cols-[minmax(0,1.25fr)_minmax(280px,.75fr)] min-[901px]:gap-[17px]">
        <FadeIn index={0}>
          <article className={CARD_PAD}>
            <div className={SECTION_HEAD}>
              <div>
                <h2 className={SECTION_TITLE}>Assigned today</h2>
                <p className={SECTION_SUB}>Complete an item or open the workspace where it belongs.</p>
              </div>
              <span className={`${BADGE} ${BADGE_TONE.amber} shrink-0`}>
                <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
                {tasks.length} open
              </span>
            </div>
            {tasks.length === 0 ? (
              <div className={EMPTY_STATE}>
                <strong className="text-[var(--title,var(--ink))]">Your assigned work is complete.</strong>
                <br />
                You&apos;re all caught up — nothing needs your attention.
              </div>
            ) : (
              <div>
                {tasks.map((t) => (
                  <div
                    key={t.id}
                    className="grid grid-cols-[34px_minmax(0,1fr)] items-start gap-[11px] border-b border-[var(--line)] py-[14px] last:border-b-0 min-[621px]:grid-cols-[38px_minmax(0,1fr)_auto]"
                  >
                    <span className={ICON_TILE}>
                      <Icon name={t.icon} size={18} />
                    </span>
                    <span className="min-w-0">
                      <strong className="block text-[11px] font-[800] text-[var(--title,var(--ink))] [overflow-wrap:anywhere]">
                        {t.title}
                      </strong>
                      <span className="mt-[3px] block text-[10px] text-[var(--muted)] [overflow-wrap:anywhere]">
                        {t.subtitle}
                      </span>
                    </span>
                    <span className="col-start-2 flex items-center gap-2 justify-self-start min-[621px]:col-start-auto min-[621px]:justify-self-end">
                      <span
                        className="text-[10px] font-[850]"
                        style={{ color: t.statusColor }}
                      >
                        {t.statusLabel}
                      </span>
                      <Link
                        href={t.href}
                        aria-label={`${t.title}. ${t.statusLabel}. Open.`}
                        className="inline-flex min-h-[44px] items-center rounded-[11px] border border-[var(--line)] bg-[var(--card,var(--surface))] px-[13px] text-[12px] font-[800] text-[var(--text,var(--ink))] transition-[border-color,transform] duration-150 hover:border-[var(--taupe)] active:scale-[.98]"
                      >
                        Open
                      </Link>
                    </span>
                  </div>
                ))}
              </div>
            )}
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
              <p className="m-0 text-[12px] text-[var(--muted)]">Every queue is clear.</p>
            ) : (
              <div className="mt-[14px] grid gap-2">
                {[...queues.entries()].map(([href, count]) => {
                  const meta =
                    href === '/inbox'
                      ? { label: 'Inbox', sub: 'Unread messages' }
                      : (QUEUE_LABEL[href] ?? { label: href, sub: 'Waiting' });
                  return (
                    <Link
                      key={href}
                      href={href}
                      aria-label={`${meta.label}: ${count} waiting`}
                      className="grid min-h-[44px] w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-[10px] rounded-[12px] border border-[var(--line)] bg-[var(--raised,var(--surface-2))] p-3 text-left transition-[border-color,transform] duration-150 hover:border-[var(--taupe)] active:scale-[.99]"
                    >
                      <span className="min-w-0">
                        <strong className="block text-[10px] font-[800] text-[var(--title,var(--ink))]">
                          {meta.label}
                        </strong>
                        <span className="mt-[2px] block text-[9px] text-[var(--muted)]">{meta.sub}</span>
                      </span>
                      <output className="grid h-[27px] min-w-[27px] place-items-center rounded-full bg-[image:var(--grad-tint,linear-gradient(135deg,var(--brand-soft),var(--brand-soft)))] px-1.5 text-[10px] font-[850] text-[var(--brand-strong)]">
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
    </>
  );
}
