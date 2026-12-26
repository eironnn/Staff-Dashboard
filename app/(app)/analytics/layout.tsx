import Link from 'next/link';
import { Icon } from '@/components/ui/icons';
import { can } from '@/lib/access';
import { getCurrentDemoUser } from '@/lib/session';
import { CARD_PAD } from '@/components/ui/html';

// Gate for /analytics: Staff & Groomer deep-links render a "not permitted"
// notice card with a back-to-Overview button — never a redirect loop. The
// route is also hidden from nav (lib/access.ts visibleNav). Request-time
// gate (role cookie): allowed to block on the server, like the (app) layout.
// Mirrors app/(app)/billing/layout.tsx.
export const instant = false;

export default async function AnalyticsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getCurrentDemoUser();
  if (!can(user.role, 'analytics')) {
    return (
      <div className="pt-6">
        <div className={`${CARD_PAD} flex flex-col items-start gap-3`}>
          <span
            className="flex h-[38px] w-[38px] items-center justify-center rounded-[11px]"
            style={{ background: 'var(--grad-tint)', color: 'var(--brand-strong)' }}
          >
            <Icon name="lock" size={22} />
          </span>
          <h1 className="t-title2">Not permitted</h1>
          <p className="t-body" style={{ color: 'var(--muted)' }}>
            Analytics is for the clinic admin (Joanne) and the doctor. Your
            account does not have access.
          </p>
          <Link href="/" className="btn btn-primary pressable mt-1" aria-label="Back to Overview">
            <Icon name="home" size={19} />
            <span>Back to Overview</span>
          </Link>
        </div>
      </div>
    );
  }
  return <>{children}</>;
}
