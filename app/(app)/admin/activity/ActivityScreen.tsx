'use client';

import { useState } from 'react';
import {
  auditCategory,
  type AuditCategory,
  type AuditEntry,
} from '@/lib/data';
import { FilterPill } from '@/components/ui';
import { Icon } from '@/components/ui/icons';
import {
  CARD_PAD,
  CONTROL,
  EMPTY_STATE,
  HERO,
  HERO_SUB,
  HERO_TITLE,
  SECTION_HEAD,
  SECTION_SUB,
  SECTION_TITLE,
  SEGMENTED,
  SNAPSHOT,
} from '@/components/ui/html';

// /admin/activity — append-only audit log, newest first.
// Filter chips + search by actor/target. Read-only.

const FILTERS = [
  'All',
  'Bookings',
  'Triage',
  'Orders',
  'Team',
  'Settings',
  'Announcements',
] as const;

type Filter = (typeof FILTERS)[number];

const FILTER_CATEGORY: Record<Exclude<Filter, 'All'>, AuditCategory> = {
  Bookings: 'bookings',
  Triage: 'triage',
  Orders: 'orders',
  Team: 'team',
  Settings: 'settings',
  Announcements: 'announcements',
};


const MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

/**
 * Format an Asia/Manila wall-time ISO string ('2026-10-18T12:52:14') as
 * '18 Oct 2026, 12:52 PM'. String surgery only — no Date, no TZ shift.
 */
function formatManila(iso: string): string {
  const [d, t] = iso.split('T');
  if (!d || !t) return iso;
  const [y, mo, da] = d.split('-').map(Number);
  const [h, mi] = t.split(':').map(Number);
  if (!y || !mo || !da || Number.isNaN(h) || Number.isNaN(mi)) return iso;
  const ap = h >= 12 ? 'PM' : 'AM';
  const hh = h % 12 === 0 ? 12 : h % 12;
  return `${da} ${MONTHS[mo - 1]} ${y}, ${hh}:${String(mi).padStart(2, '0')} ${ap}`;
}


export default function ActivityScreen({
  initialEntries,
}: {
  initialEntries: AuditEntry[];
}) {
  const [entries] = useState<AuditEntry[]>(initialEntries);
  const [filter, setFilter] = useState<Filter>('All');
  const [query, setQuery] = useState('');

  const q = query.trim().toLowerCase();
  const visible = entries.filter((e) => {
    if (filter !== 'All' && auditCategory(e) !== FILTER_CATEGORY[filter])
      return false;
    if (
      q &&
      !`${e.actor} ${e.target}`.toLowerCase().includes(q)
    )
      return false;
    return true;
  });

  return (
    <>
      <div className={HERO}>
        <div>
          <h1 className={HERO_TITLE}>Activity log</h1>
          <p className={HERO_SUB}>Recent access and policy changes.</p>
        </div>
        <span className={SNAPSHOT}>{entries.length} entries · most recent first</span>
      </div>

      <div
        className={`${SEGMENTED} mb-4 flex-wrap`} style={{ display: 'inline-flex' }}
        role="group"
        aria-label="Filter activity"
      >
        {FILTERS.map((f) => (
          <FilterPill
            key={f}
            label={f}
            selected={filter === f}
            onSelect={() => setFilter(f)}
          />
        ))}
      </div>

      <div className="mb-[14px] flex items-center gap-[10px]">
        <label className="relative min-w-0 flex-1 min-[621px]:max-w-[340px]">
          <span className="sr-only">Search activity</span>
          <span aria-hidden="true" className="pointer-events-none absolute left-[11px] top-1/2 -translate-y-1/2 text-[var(--taupe)]">
            <Icon name="search" size={16} />
          </span>
          <input
            id="activity-search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by person or target"
            autoComplete="off"
            className={`${CONTROL} pl-[35px]`}
          />
        </label>
      </div>

      <article className={CARD_PAD}>
        <div className={SECTION_HEAD}>
          <div>
            <h2 className={SECTION_TITLE}>Activity log</h2>
            <p className={SECTION_SUB}>
              {visible.length === 1 ? '1 entry' : `${visible.length} entries`} · timestamps are
              Asia/Manila
            </p>
          </div>
        </div>
        {visible.length === 0 ? (
          <div className={EMPTY_STATE}>No activity yet.</div>
        ) : (
          <div>
            {visible.map((e) => (
              <div
                key={e.id}
                className="grid grid-cols-[8px_minmax(0,1fr)] items-start gap-[10px] border-b border-[var(--line)] py-[11px] last:border-b-0 min-[621px]:grid-cols-[8px_minmax(0,1fr)_auto]"
              >
                <i className="mt-[5px] h-2 w-2 rounded-full bg-[var(--brand)]" aria-hidden="true" />
                <div className="min-w-0">
                  <strong className="block text-[10px] font-[700] leading-[1.35] text-[var(--title)] [overflow-wrap:anywhere]">
                    {e.action}
                  </strong>
                  <span className="mt-[2px] block text-[9px] leading-[1.4] text-[var(--muted)] [overflow-wrap:anywhere]">
                    {e.actor} · {e.target}
                    {e.detail ? ` — ${e.detail}` : ''}
                  </span>
                </div>
                <time className="col-start-2 whitespace-nowrap text-[9px] text-[var(--taupe)] min-[621px]:col-start-auto">
                  {formatManila(e.at)}
                </time>
              </div>
            ))}
          </div>
        )}
      </article>
    </>
  );
}
