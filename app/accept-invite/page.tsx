import { AcceptInviteForm } from './accept-invite-form';

// /accept-invite?token=… — public landing for the one-time invite link
// an admin shares manually (no email is sent). The token is read from
// the searchParams prop on the server and handed to the form; accepting
// sets the password, activates the account and signs the member in.
// Outside the (app) group, like /login, so no session is required.
// The token comes from the URL per request, so this route is dynamic
// (same `instant = false` pattern as the other per-request pages).
// Same HTML .login-screen shell as /login.
export const instant = false;

export default async function AcceptInvitePage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const raw = (await searchParams).token;
  const token = typeof raw === 'string' ? raw : '';
  return (
    <main className="login-screen" aria-labelledby="inviteTitle">
      <section className="login-intro">
        <div className="login-clinic">CarePaws Veterinary Clinic</div>
        <div className="login-copy">
          <h1>Care starts with a clear day.</h1>
          <p>
            Sign in to review appointments, triage, customer messages, orders,
            and clinic operations from one focused workspace.
          </p>
          {/* eslint-disable-next-line @next/next/no-img-element -- exact HTML .login-photo (extracted embedded WebP) */}
          <img
            className="login-photo"
            src="/img/login-photo.webp"
            alt="A veterinarian smiling while holding a happy border collie during a checkup"
            width={900}
            height={600}
          />
        </div>
        <div className="login-foot">Staff access · CarePaws Veterinary Clinic</div>
      </section>
      <section className="login-panel">
        <div className="login-card">
          <h2 id="inviteTitle">{token ? 'Join the team' : 'Invite link incomplete'}</h2>
          <p className="section-sub">
            {token
              ? 'Set your password to finish joining the team'
              : 'This invite link is incomplete'}
          </p>
          {token ? (
            <AcceptInviteForm token={token} />
          ) : (
            <div className="login-form" role="alert">
              <p className="t-body">
                The link you opened has no invite token. Ask your admin to
                resend your invite link, then open the full link they share.
              </p>
              <a href="/login" className="primary pressable w-full">
                Go to sign in
              </a>
            </div>
          )}
          <p className="login-hint">
            Staff and doctor accounts only. Invite links expire after 7 days
            and work once.
          </p>
        </div>
      </section>
    </main>
  );
}
