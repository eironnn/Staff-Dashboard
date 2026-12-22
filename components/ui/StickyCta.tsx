import type { ReactNode } from 'react';

// StickyCta — floating frosted-glass pill: inset from every edge, radius 24,
// tight padding 8. Content scrolls behind it; the page reserves clearance.
export function StickyCta({ children }: { children: ReactNode }) {
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 px-3.5 pb-3">
      <div className="glass pointer-events-auto mx-auto max-w-3xl p-2" style={{ borderRadius: 24 }}>
        {children}
      </div>
    </div>
  );
}
