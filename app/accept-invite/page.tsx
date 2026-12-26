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
    <main className="auth-screen">
      <div className="auth-shell">
        <section className="auth-intro" aria-hidden="true">
          <div>
            <div className="auth-lock">C</div>
            <h1>CarePaws Staff</h1>
            <p>Clinic schedule, patient records, triage queue, inbox and orders for Pet Care Veterinary Clinic.</p>
          </div>
          <p>Staff and doctor accounts only. Invite links expire after 7 days and work once.</p>
        </section>
        <section className="auth-panel">
          <h2>{token ? 'Join the team' : 'Invite link incomplete'}</h2>
          <p>
            {token
              ? 'Set your password to finish joining the team'
              : 'This invite link is incomplete'}
          </p>
          {token ? (
            <AcceptInviteForm token={token} />
          ) : (
            <div className="flex flex-col gap-4" role="alert">
              <p className="t-body">
                The link you opened has no invite token. Ask your admin to
                resend your invite link, then open the full link they share.
              </p>
              <a href="/login" className="btn btn-primary pressable flex w-full items-center justify-center">
                Go to sign in
              </a>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
