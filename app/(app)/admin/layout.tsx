import Link from 'next/link';
import { Icon } from '@/components/ui/icons';
import { requireAdmin } from '@/lib/access';
import { getCurrentDemoUser } from '@/lib/session';
import { CARD_PAD } from '@/components/ui/html';

// Gate for /admin/*: clinical-role deep-links render an "Admin only" notice
// card with a back-to-Overview button — never a redirect loop. Admin and
// Super Admin render the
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
        <div className={`${CARD_PAD} flex flex-col items-start gap-3`}>
          <span
            className="flex h-[38px] w-[38px] items-center justify-center rounded-[11px]"
            style={{ background: 'var(--grad-tint)', color: 'var(--brand)' }}
          >
            <Icon name="lock" size={18} />
          </span>
          <h1 className="m-0 font-[family-name:var(--font-display)] text-[19px] font-[700] leading-[1.2] tracking-[-.018em] text-[var(--title)]">Admin only</h1>
          <p className="m-0 text-[12px] leading-[1.45] text-[var(--muted)]">
            This section is for the clinic Admin and Super Admin. Your account
            does not have access.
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
