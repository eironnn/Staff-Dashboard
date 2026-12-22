'use client';

import { ACCESS_ROLE_LABEL, type AccessRole } from '@/lib/access';
import { DataRow, FadeIn, RowList, SectionHeader } from '@/components/ui';
import type { Task } from './tasks';

export default function MyWorkList({ role, tasks }: { role: AccessRole; tasks: Task[] }) {
  return (
    <>
      <h1 className="t-large-title pb-2 pt-6">My Work</h1>
      <p className="t-footnote pb-2" style={{ color: 'var(--ink-soft)' }}>
        Tasks for {ACCESS_ROLE_LABEL[role]} — pulled from bookings, triage, orders, and inbox.
      </p>
      <SectionHeader
        title={tasks.length > 0 ? `${tasks.length} open` : 'Queue'}
      />
      {tasks.length === 0 ? (
        <p className="t-body pt-2" style={{ color: 'var(--ink-soft)' }}>
          You&apos;re all caught up — nothing needs your attention.
        </p>
      ) : (
        <FadeIn index={0}>
          <RowList>
            {tasks.map((t) => (
              <DataRow
                key={t.id}
                icon={t.icon}
                title={t.title}
                wrapTitle
                subtitle={t.subtitle}
                href={t.href}
                label={`${t.title}. ${t.statusLabel}.`}
                trailing={
                  <span
                    className="t-caption shrink-0 font-semibold"
                    style={{ color: t.statusColor }}
                  >
                    {t.statusLabel}
                  </span>
                }
              />
            ))}
          </RowList>
        </FadeIn>
      )}
    </>
  );
}
