import Link from 'next/link';
import { Icon, type IconName } from './icons';

// SectionHeader — title (title2) + optional trailing action (13 semibold,
// terracottaText + chevron, 48x44 target). 16pt above / 8pt below.
export function SectionHeader({
  title,
  icon,
  actionLabel,
  actionHref,
  id,
}: {
  title: string;
  icon?: IconName | string;
  actionLabel?: string;
  actionHref?: string;
  /** Anchor id (Phase A settings jump bar); applied to the heading. */
  id?: string;
}) {
  return (
    <div className="flex items-center gap-2 pb-2 pt-4">
      {icon ? (
        <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[9px]" style={{ background: 'var(--brand-soft)', color: 'var(--brand-strong)' }}>
          <Icon name={icon} size={18} />
        </span>
      ) : null}
      <h2
        className={id ? 't-title2 min-w-0 flex-1 scroll-mt-40 lg:scroll-mt-[72px]' : 't-title2 min-w-0 flex-1'}
        id={id}
      >
        {title}
      </h2>
      {actionLabel && actionHref ? (
        <Link
          href={actionHref}
          className="pressable inline-flex min-h-[44px] min-w-[48px] shrink-0 items-center justify-end gap-[3px] px-1.5"
          aria-label={actionLabel}
        >
          <span className="t-footnote text-right font-semibold" style={{ color: 'var(--terracotta-text)' }}>
            {actionLabel}
          </span>
          <span style={{ color: 'var(--terracotta-text)' }}>
            <Icon name="chevronRight" size={14} strokeWidth={2.2} />
          </span>
        </Link>
      ) : null}
    </div>
  );
}
