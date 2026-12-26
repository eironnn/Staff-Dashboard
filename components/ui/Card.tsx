import type { ReactNode } from 'react';
import { CARD } from './html';

// SoftCard / GlassCard — exact-HTML .card: glass surface, radius 20,
// line border, sheen + shadow, backdrop blur. Padding follows .pad
// (20px, 15px small screens).
const PAD = 'p-[15px] min-[621px]:p-5';

export function SoftCard({
  children,
  className = '',
  onClick,
  label,
}: {
  children: ReactNode;
  className?: string;
  onClick?: () => void;
  label?: string;
}) {
  const cls = `${CARD} ${PAD} ${onClick ? 'cursor-pointer text-left transition-[border-color,transform] duration-150 hover:border-[var(--taupe)] active:scale-[.99]' : ''} ${className}`;
  if (onClick) {
    return (
      <button type="button" aria-label={label} onClick={onClick} className={cls} style={{ width: '100%' }}>
        {children}
      </button>
    );
  }
  return <div className={cls}>{children}</div>;
}

export function GlassCard({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`${CARD} ${PAD} bg-[var(--panel,var(--surface))] ${className}`}>{children}</div>
  );
}
