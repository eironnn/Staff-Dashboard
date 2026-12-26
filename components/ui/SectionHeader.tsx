import Link from 'next/link';
import type { ReactNode } from 'react';
import type { IconName } from './icons';
import { LINK_BTN, SECTION_HEAD, SECTION_SUB, SECTION_TITLE } from './html';

// SectionHeader — exact-HTML .section-head: flex start, gap 14,
// margin-bottom 15 (no top margin, no icon tile); 19px display
// title, 12px muted .section-sub, .link-btn trailing action
// (12px/800 accent, padding 8/4; 44px target kept for tablet).
export function SectionHeader({
  title,
  sub,
  actionLabel,
  actionHref,
  trailing,
  id,
}: {
  title: string;
  /** Optional .section-sub line under the title. */
  sub?: string;
  /** Kept for call-site compatibility; HTML .section-head has no icon. */
  icon?: IconName | string;
  actionLabel?: string;
  actionHref?: string;
  /** Optional trailing node (e.g. a count badge) instead of the link. */
  trailing?: ReactNode;
  /** Anchor id (Phase A settings jump bar); applied to the heading. */
  id?: string;
}) {
  return (
    <div className={SECTION_HEAD}>
      <div className="min-w-0">
        <h2
          className={`${SECTION_TITLE}${id ? ' scroll-mt-40 md:scroll-mt-[72px]' : ''}`}
          id={id}
        >
          {title}
        </h2>
        {sub ? <p className={SECTION_SUB}>{sub}</p> : null}
      </div>
      {trailing ??
        (actionLabel && actionHref ? (
          <Link href={actionHref} className={LINK_BTN} aria-label={actionLabel}>
            <span className="text-right">{actionLabel}</span>
          </Link>
        ) : null)}
    </div>
  );
}
