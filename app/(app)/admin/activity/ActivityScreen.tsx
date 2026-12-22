'use client';

import { useState } from 'react';
import {
  auditCategory,
  type AuditCategory,
  type AuditEntry,
} from '@/lib/data';
import { DataRow, FilterPill, RowList, SectionHeader, SoftCard } from '@/components/ui';
import { Icon, type IconName } from '@/components/ui/icons';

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

const CATEGORY_ICON: Record<AuditCategory, IconName> = {
  bookings: 'calendar',
  triage: 'alert',
  orders: 'bag',
  team: 'person',
  settings: 'settings',
  announcements: 'send',
  other: 'info',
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

const inputStyle = { background: 'var(--field-bg)', borderRadius: 12 } as const;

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
      <h1 className="t-large-title pb-1 pt-6">Activity log</h1>
      <p className="t-footnote pb-2" style={{ color: 'var(--ink-soft)' }}>
        Who did what, and when. The log is append-only.
      </p>

      <div
        className="flex flex-wrap gap-2 pb-1 pt-2"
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

      <div className="pt-3">
        <label className="t-footnote pb-1 block" htmlFor="activity-search">
          Search activity
        </label>
        <div className="flex items-center gap-2 px-3" style={inputStyle}>
          <span style={{ color: 'var(--taupe)' }} aria-hidden="true">
            <Icon name="search" size={17} />
          </span>
          <input
            id="activity-search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by person or target"
            aria-label="Search activity by person or target"
            className="t-body min-h-[48px] min-w-0 flex-1 bg-transparent outline-none"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="pressable flex min-h-[44px] min-w-[44px] items-center justify-center"
              aria-label="Clear search"
              style={{ color: 'var(--taupe)' }}
            >
              <Icon name="close" size={17} />
            </button>
          ) : null}
        </div>
      </div>

      <SectionHeader
        title={visible.length === 1 ? '1 entry' : `${visible.length} entries`}
        icon="clock"
      />
      {visible.length === 0 ? (
        <SoftCard>
          <p className="t-body" style={{ color: 'var(--ink-soft)' }}>
            No activity yet.
          </p>
        </SoftCard>
      ) : (
        <RowList>
          {visible.map((e) => (
            <DataRow
              key={e.id}
              icon={CATEGORY_ICON[auditCategory(e)]}
              title={e.action}
              subtitle={`${e.actor} · ${e.target}`}
              detail={`${formatManila(e.at)}${e.detail ? ` — ${e.detail}` : ''}`}
              wrapTitle
            />
          ))}
        </RowList>
      )}
      <p className="t-caption pt-4">Timestamps are Asia/Manila.</p>
    </>
  );
}
