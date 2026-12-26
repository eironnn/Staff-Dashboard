import { AcceptInviteForm } from './accept-invite-form';

// /accept-invite?token=… — public landing for the one-time invite link
// an admin shares manually (no email is sent). The token is read from
// the searchParams prop on the server and handed to the form; accepting
// sets the password, activates the account and signs the member in.
// Outside the (app) group, like /login, so no session is required.
// The token comes from the URL per request, so this route is dynamic
// (same `instant = false` pattern as the other per-request pages).
export const instant = false;

export default async function AcceptInvitePage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const raw = (await searchParams).token;
  const token = typeof raw === 'string' ? raw : '';
  return (
    <main
      className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-4 min-[480px]:px-5 py-10"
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
        {token
          ? 'Set your password to finish joining the team'
          : 'This invite link is incomplete'}
      </p>
      {token ? (
        <AcceptInviteForm token={token} />
      ) : (
        <div className="glass flex flex-col gap-3 p-5" role="alert">
          <p className="t-body text-center">
            The link you opened has no invite token. Ask your admin to
            resend your invite link, then open the full link they share.
          </p>
          <a
            href="/login"
            className="btn btn-primary pressable flex min-h-[52px] w-full items-center justify-center"
          >
            Go to sign in
          </a>
        </div>
      )}
      <p className="t-caption pt-6 text-center" role="note">
        Staff and doctor accounts only. Invite links expire after 7 days
        and work once.
      </p>
    </main>
  );
}
