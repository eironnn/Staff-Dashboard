import type { ReactNode } from 'react';

// StickyCta — floating frosted-glass pill: inset from every edge, radius 24,
// tight padding 8. Content scrolls behind it; the page reserves clearance.
export function StickyCta({ children }: { children: ReactNode }) {
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(64px+env(safe-area-inset-bottom))] z-40 px-3.5 pb-3 lg:bottom-0 lg:pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <div className="glass pointer-events-auto mx-auto w-full max-w-3xl p-2 lg:max-w-4xl xl:max-w-5xl" style={{ borderRadius: 18 }}>
        {children}
      </div>
    </div>
  );
}
