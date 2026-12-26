import Link from 'next/link';
import type { ReactNode } from 'react';
import { Icon } from './icons';

// DataRow — list row (RowTile equivalent): 48px min target, hairline
// dividers, chevron for linked rows. Rows compose inside RowList.
export function RowList({ children }: { children: ReactNode }) {
  return (
    <div className="card divide-y divide-[var(--line)] overflow-hidden">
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
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px]" style={{ background: 'var(--brand-soft)', color: 'var(--brand-strong)' }}>
          <Icon name={icon} size={18} />
        </span>
      ) : null}
      <span className="min-w-0 flex-1">
        <span className={`t-headline block${wrapTitle ? '' : ' truncate'}`}>{title}</span>
        {subtitle ? <span className="t-footnote mt-0.5 block [overflow-wrap:anywhere]">{subtitle}</span> : null}
        {detail ? <span className="t-body mt-1 block [overflow-wrap:anywhere]">{detail}</span> : null}
      </span>
      {trailing ? <span className="min-w-0 shrink">{trailing}</span> : null}
      {href ? (
        <span style={{ color: 'var(--taupe)' }} aria-hidden="true">
          <Icon name="chevronRight" size={18} strokeWidth={2.2} />
        </span>
      ) : null}
    </>
  );
  const cls = 'pressable flex min-h-[56px] w-full items-center gap-3 px-4 py-3 text-left hover:bg-[var(--brand-softer)] min-[480px]:px-5';
  if (href) {
    return (
      <Link href={href} aria-label={label} className={cls}>
        {inner}
      </Link>
    );
  }
  return <div className={cls}>{inner}</div>;
}
