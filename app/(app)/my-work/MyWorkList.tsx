'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ACCESS_ROLE_LABEL, type AccessRole } from '@/lib/access';
import { FadeIn, Icon } from '@/components/ui';
import {
  BADGE,
  BADGE_TONE,
  BTN_PRIMARY,
  BTN_SECONDARY,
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

export default function MyWorkList({
  role,
  name,
  tasks,
}: {
  role: AccessRole;
  name?: string;
  tasks: Task[];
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
            {role === 'admin'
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
    </>
  );
}
