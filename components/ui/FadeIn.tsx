'use client';

import { useEffect, useState, type ReactNode } from 'react';

// FadeIn — ported from motion.dart. One-shot fade (nothing translates),
// base 240ms on the house curve (easeOutQuart), stagger = min(index * 38ms,
// 170ms). Reduced motion renders the final state immediately (CSS).
export function FadeIn({
  children,
  index = 0,
  className = '',
}: {
  children: ReactNode;
  index?: number;
  className?: string;
}) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setOn(true), Math.min(index * 38, 170));
    return () => window.clearTimeout(t);
  }, [index]);
  return <div className={`cp-fade-in ${on ? '' : 'opacity-0'} ${className}`.trim()}>{children}</div>;
}
