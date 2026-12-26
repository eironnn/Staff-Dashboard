import { LoginForm } from './login-form';

// /login — real credential sign-in (Module 7). The signIn server action
// exchanges email+password with the CarePaws API and sets httpOnly
// access/refresh cookies; unauthenticated app routes redirect here.
export default function LoginPage() {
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
        Sign in to continue
      </p>
      <LoginForm />
      <p className="t-caption pt-6 text-center" role="note">
        Staff and doctor accounts only.
      </p>
    </main>
  );
}
