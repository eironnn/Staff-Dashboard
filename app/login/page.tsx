import { LoginForm } from './login-form';

// /login — real credential sign-in (Module 7). First-design auth shell:
// slate intro panel + cream sign-in panel. The signIn server action
// exchanges email+password with the CarePaws API and sets httpOnly
// access/refresh cookies; unauthenticated app routes redirect here.
export default function LoginPage() {
  return (
    <main className="auth-screen">
      <div className="auth-shell">
        <section className="auth-intro" aria-hidden="true">
          <div>
            <div className="auth-lock">C</div>
            <h1>CarePaws Staff</h1>
            <p>Clinic schedule, patient records, triage queue, inbox and orders for Pet Care Veterinary Clinic.</p>
          </div>
          <p>Staff and doctor accounts only.</p>
        </section>
        <section className="auth-panel">
          <h2>Sign in</h2>
          <p>Sign in to continue</p>
          <LoginForm />
        </section>
      </div>
    </main>
  );
}
