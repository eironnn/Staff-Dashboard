import Link from 'next/link';
import type { ReactNode } from 'react';
import { Icon } from './icons';
import { CARD, ICON_TILE } from './html';

// DataRow — exact-HTML .schedule-row language: padding 14, gap 14,
// hairline dividers inside a .card, 12px/800 title, 10px subtitle
// (margin-top 1), 10px muted detail (margin-top 3), tint-gradient
// icon tile (.work-icon, 38px/radius 11). No chevron — HTML rows
// carry none. Rows compose inside RowList.
export function RowList({ children }: { children: ReactNode }) {
  return (
    <div className={`${CARD} divide-y divide-[var(--line)] overflow-hidden`}>
      {children}
    </div>
  );
}

export function DataRow({
  icon,
  leading,
  title,
  subtitle,
  detail,
  trailing,
  href,
  label,
  wrapTitle,
}: {
  icon?: string;
  /** Phase L: custom leading element (e.g. a photo tile) — replaces `icon`. */
  leading?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  detail?: ReactNode;
  trailing?: ReactNode;
  href?: string;
  label?: string;
  /** When true, the title wraps instead of truncating — for essential
      distinguishing text (names) that must never be clamped. */
  wrapTitle?: boolean;
}) {
  const inner = (
    <>
      {leading ? (
        <span className="shrink-0">{leading}</span>
      ) : icon ? (
        <span className={ICON_TILE}>
          <Icon name={icon} size={18} />
        </span>
      ) : null}
      <span className="min-w-0 flex-1">
        <span
          className={`block text-[12px] font-[800] leading-[1.35] text-[var(--title,var(--ink))]${wrapTitle ? ' [overflow-wrap:anywhere]' : ' truncate'}`}
        >
          {title}
        </span>
        {subtitle ? (
          <span className="mt-px block text-[10px] leading-[1.4] text-[var(--muted)] [overflow-wrap:anywhere]">
            {subtitle}
          </span>
        ) : null}
        {detail ? (
          <span className="mt-[3px] block text-[10px] leading-[1.45] text-[var(--muted)] [overflow-wrap:anywhere]">
            {detail}
          </span>
        ) : null}
      </span>
      {trailing ? <span className="min-w-0 shrink">{trailing}</span> : null}
    </>
  );
  const cls =
    'flex min-h-[44px] w-full items-center gap-[14px] p-[14px] text-left';
  if (href) {
    return (
      <Link href={href} aria-label={label} className={cls}>
        {inner}
      </Link>
    );
  }
  return <div className={cls}>{inner}</div>;
}
