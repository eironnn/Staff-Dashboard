import Link from 'next/link';
import { LoginForm } from './login-form';

// /login — real credential sign-in (Module 7) in the HTML .login-screen
// shell: gradient intro panel + glass login card. The HTML demo account
// chooser is NOT restored; the signIn server action exchanges
// email+password with the CarePaws API and sets httpOnly access/refresh
// cookies; unauthenticated app routes redirect here.
export default function LoginPage() {
  return (
    <main className="login-screen" aria-labelledby="loginTitle">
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
          <h2 id="loginTitle">Choose your workspace</h2>
          <p className="section-sub">
            Each account opens the tools assigned to that clinic role.
          </p>
          <LoginForm />
          <p className="login-hint">
            Sign in with your staff account. Your workspace shows only the
            tools assigned to your role.
          </p>
          <p className="login-hint">
            <Link href="/privacy">Privacy Policy</Link> · <Link href="/terms">Terms of Use</Link>
          </p>
        </div>
      </section>
    </main>
  );
}
