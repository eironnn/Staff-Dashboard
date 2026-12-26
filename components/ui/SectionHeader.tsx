import Link from 'next/link';
import type { ReactNode } from 'react';
import { Icon, type IconName } from './icons';
import { ICON_TILE, LINK_BTN, SECTION_SUB, SECTION_TITLE } from './html';

// SectionHeader — exact-HTML .section-head: 19px display title,
// 12px muted sub, .link-btn trailing action (12px/800 accent).
export function SectionHeader({
  title,
  sub,
  icon,
  actionLabel,
  actionHref,
  trailing,
  id,
}: {
  title: string;
  /** Optional .section-sub line under the title. */
  sub?: string;
  icon?: IconName | string;
  actionLabel?: string;
  actionHref?: string;
  /** Optional trailing node (e.g. a count badge) instead of the link. */
  trailing?: ReactNode;
  /** Anchor id (Phase A settings jump bar); applied to the heading. */
  id?: string;
}) {
  return (
    <div className="mb-[15px] mt-[17px] flex items-start justify-between gap-[14px]">
      <div className="flex min-w-0 items-start gap-[11px]">
        {icon ? (
          <span className={ICON_TILE}>
            <Icon name={icon} size={18} />
          </span>
        ) : null}
        <div className="min-w-0">
          <h2
            className={`${SECTION_TITLE}${id ? ' scroll-mt-40 lg:scroll-mt-[72px]' : ''}`}
            id={id}
          >
            {title}
          </h2>
          {sub ? <p className={SECTION_SUB}>{sub}</p> : null}
        </div>
      </div>
      {trailing ??
        (actionLabel && actionHref ? (
          <Link href={actionHref} className={LINK_BTN} aria-label={actionLabel}>
            <span className="text-right">{actionLabel}</span>
            <Icon name="chevronRight" size={14} strokeWidth={2.2} />
          </Link>
        ) : null)}
    </div>
  );
}
