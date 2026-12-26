import type { ReactNode } from 'react';
import { CARD } from './html';

// StickyCta — floating glass pill (.card surface, radius 20):
// inset from every edge, tight padding 8. Content scrolls behind
// it; the page reserves clearance.
export function StickyCta({ children }: { children: ReactNode }) {
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(64px+env(safe-area-inset-bottom))] z-40 px-3.5 pb-3 md:bottom-0 md:pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <div className={`${CARD} pointer-events-auto mx-auto w-full max-w-3xl p-2 lg:max-w-4xl xl:max-w-5xl`}>
        {children}
      </div>
    </div>
  );
}
