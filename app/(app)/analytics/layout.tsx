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
            style={{ background: 'var(--grad-tint)', color: 'var(--brand)' }}
          >
            <Icon name="lock" size={18} />
          </span>
          <h1 className="m-0 font-[family-name:var(--font-display)] text-[19px] font-[700] leading-[1.2] tracking-[-.018em] text-[var(--title)]">Not permitted</h1>
          <p className="m-0 text-[12px] leading-[1.45] text-[var(--muted)]">
            Analytics is for the Super Admin, clinic Admin, and doctor. Your
            account does not have access.
          </p>
          <Link href="/" className="btn btn-primary mt-1" aria-label="Back to Overview">
            <span>Back to Overview</span>
          </Link>
        </div>
      </div>
    );
  }
  return <>{children}</>;
}
