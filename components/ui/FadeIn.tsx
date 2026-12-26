'use client';

import { useEffect, useState, type ReactNode } from 'react';

// FadeIn — one-shot fade (nothing translates), base 240ms on the house
// curve, stagger = min(index * 38ms, 170ms). Self-contained transition
// so it does not depend on a globals helper class.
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
  return (
    <div
      className={`transition-opacity duration-[240ms] ease-out motion-reduce:transition-none ${on ? 'opacity-100' : 'opacity-0'} ${className}`.trim()}
    >
      {children}
    </div>
  );
}
