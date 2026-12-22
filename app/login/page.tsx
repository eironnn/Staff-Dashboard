import { demoUserForRole, getStaffMember } from '@/lib/data';
import { ACCESS_ROLE_LABEL, type AccessRole } from '@/lib/access';
import { AccountCards, type AccountOption } from './account-cards';

// /login — demo account chooser. No real auth: picking a card runs the demo
// sign-in server action (sets the cp-demo-role cookie) and lands on /.
const ROLE_DETAIL: Record<AccessRole, string> = {
  admin: 'Clinic owner · full access',
  vet: 'Clinical + staff tools',
  staffGroomer: 'Front desk + grooming',
};

// Initials-fallback tiles share the brand gradient so the paired
// --on-brand text color stays AA in both themes (per-role light gradients
// put white initials at 1.91–3.78:1).
const GRADIENT: Record<AccessRole, string> = {
  admin: 'var(--brand-gradient)',
  vet: 'var(--brand-gradient)',
  staffGroomer: 'var(--brand-gradient)',
};

const ROLES: AccessRole[] = ['admin', 'vet', 'staffGroomer'];

function initialsFor(role: AccessRole): string {
  const u = demoUserForRole(role);
  if (!u.staffId) return 'J';
  return getStaffMember(u.staffId).initials;
}

export default function LoginPage() {
  const accounts: AccountOption[] = ROLES.map((role) => {
    const u = demoUserForRole(role);
    return {
      role,
      name: u.name,
      detail: `${ACCESS_ROLE_LABEL[role]} · ${ROLE_DETAIL[role]}`,
      initials: initialsFor(role),
      gradient: GRADIENT[role],
      photoUrl: u.photoUrl,
    };
  });

  return (
    <main
      className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-5 py-10"
      style={{ background: 'var(--wash-vertical)' }}
    >
      <div
        aria-hidden="true"
        className="brand-fill mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-[20px] text-[26px] font-bold"
      >
        C
      </div>
      <h1 className="t-large-title pb-1 text-center">CarePaws Staff</h1>
      <p className="t-body pb-6 text-center" style={{ color: 'var(--ink-soft)' }}>
        Choose an account to continue
      </p>
      <AccountCards accounts={accounts} />
      <p className="t-caption pt-6 text-center" role="note">
        Pick your account above to continue.
      </p>
    </main>
  );
}
