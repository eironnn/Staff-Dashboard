import Link from 'next/link';
import { SoftCard } from '@/components/ui';
import { Icon } from '@/components/ui/icons';
import { can, type Capability } from './access';
import { getCurrentDemoUser } from './session';

// Server-side page gate (2026-12-22 audit item 4): every capability
// route checks can() — roles-editor overrides included — before
// rendering, following the billing/analytics/admin layout pattern:
// a "Not permitted" card with a way back, never a redirect loop.
// Returns null when the account may proceed.
//
// Usage in a page wrapper:
//   const denied = await pageGate('triageConfirm', 'Triage is for…');
//   if (denied) return denied;
export async function pageGate(
  cap: Capability | readonly Capability[],
  what: string,
) {
  const user = await getCurrentDemoUser();
  const caps = Array.isArray(cap) ? cap : [cap];
  if (caps.some((c) => can(user.role, c))) return null;
  return (
    <div className="pt-6">
      <SoftCard className="flex flex-col items-start gap-3">
        <span
          className="flex h-11 w-11 items-center justify-center rounded-2xl"
          style={{ background: 'var(--chip-bg)', color: 'var(--terracotta-deep)' }}
        >
          <Icon name="lock" size={22} />
        </span>
        <h1 className="t-title2">Not permitted</h1>
        <p className="t-body" style={{ color: 'var(--ink-soft)' }}>
          {what} Your account does not have access.
        </p>
        <Link href="/" className="btn btn-primary pressable mt-1" aria-label="Back to Today">
          <Icon name="home" size={19} />
          <span>Back to Today</span>
        </Link>
      </SoftCard>
    </div>
  );
}
