import type { ReactNode } from 'react';

// SoftCard / GlassCard — ported from common.dart.
// One elevation language: 18px blur, 6px dy, 6% espresso. Radius 22, pad 16.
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
  const cls = `card p-4 ${onClick ? 'pressable cursor-pointer' : ''} ${className}`;
  if (onClick) {
    return (
      <button type="button" aria-label={label} onClick={onClick} className={cls} style={{ textAlign: 'left', width: '100%' }}>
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
  return <div className={`glass p-4 ${className}`}>{children}</div>;
}
