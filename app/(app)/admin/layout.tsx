import Link from 'next/link';
import { SoftCard } from '@/components/ui';
import { Icon } from '@/components/ui/icons';
import { requireAdmin } from '@/lib/access';
import { getCurrentDemoUser } from '@/lib/session';

// Gate for /admin/*: non-admin deep-links render an "Admin only" notice card
// with a back-to-Overview button — never a redirect loop. Admin renders the
// workspace pages (Phase G builds them out).
// Request-time gate (role cookie): allowed to block on the server, like the
// parent (app) layout.
export const instant = false;

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentDemoUser();
  try {
    requireAdmin(user);
  } catch {
    return (
      <div className="pt-6">
        <SoftCard className="flex flex-col items-start gap-3">
          <span
            className="flex h-11 w-11 items-center justify-center rounded-[12px]"
            style={{ background: 'var(--chip-bg)', color: 'var(--terracotta-deep)' }}
          >
            <Icon name="lock" size={22} />
          </span>
          <h1 className="t-title2">Admin only</h1>
          <p className="t-body" style={{ color: 'var(--ink-soft)' }}>
            This section is for the clinic admin (Joanne). Your account does not
            have access.
          </p>
          <Link href="/" className="btn btn-primary pressable mt-1" aria-label="Back to Overview">
            <Icon name="home" size={19} />
            <span>Back to Overview</span>
          </Link>
        </SoftCard>
      </div>
    );
  }
  return <>{children}</>;
}
