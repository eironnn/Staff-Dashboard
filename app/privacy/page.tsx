import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Privacy Policy · CarePaws Staff Dashboard',
  description: 'How CarePaws Veterinary Clinic handles staff and client data.',
};

// Publish-checklist privacy page, written for the PH Data Privacy Act
// (RA 10173) context. Public route (linked from login); contains no
// personal data itself.
export default function PrivacyPage() {
  return (
    <main className="login-panel" style={{ minHeight: '100dvh' }}>
      <article className="login-card" style={{ width: 'min(100%, 720px)' }}>
        <h2>Privacy Policy</h2>
        <p className="section-sub">
          CarePaws Veterinary Clinic · Staff Dashboard · Last updated December 27, 2026
        </p>
        <div style={{ display: 'grid', gap: 12, marginTop: 17, fontSize: 13, lineHeight: 1.6 }}>
          <p>
            This dashboard is an internal system for authorized clinic staff.
            It is not a public website, and accounts are created by invitation
            from the clinic administrator only.
          </p>
          <h3>What data we collect</h3>
          <p>
            Staff account details (name, email, role, availability), client and
            pet records (owner contact details, pet medical history, visit
            notes, vaccinations, prescriptions), appointments, orders, invoices,
            messages between clients and the clinic, and an audit log of staff
            actions for accountability.
          </p>
          <h3>Why we collect it</h3>
          <p>
            To schedule and deliver veterinary care, manage grooming and orders,
            send appointment and care reminders, process billing, and keep
            patients safe. We do not sell personal data, and we do not use it
            for advertising.
          </p>
          <h3>How it is protected</h3>
          <p>
            Access requires a staff login with role-based permissions; passwords
            are stored only as strong hashes. Traffic is encrypted over HTTPS,
            sign-in is protected by a bot check and rate limiting, and every
            important action is recorded in the audit log. Data is stored with
            our cloud database provider and retained while the client
            relationship is active, or as required by law and veterinary record
            rules, after which it is deleted or anonymized.
          </p>
          <h3>Cookies</h3>
          <p>
            We use only essential cookies: two httpOnly sign-in cookies that keep
            staff signed in securely, plus a theme preference stored on the
            device. There are no analytics, advertising, or tracking cookies,
            which is why no cookie banner is shown.
          </p>
          <h3>Your rights</h3>
          <p>
            Under the Data Privacy Act of 2012 (RA 10173), clients may request
            access to, correction of, or deletion of their personal data, and may
            object to its processing, subject to legal and medical-record
            obligations. Contact the clinic through its front desk or official
            channels and ask for the data privacy contact; we will respond
            within a reasonable period.
          </p>
          <p>
            <Link href="/login">Back to sign in</Link> · <Link href="/terms">Terms of Use</Link>
          </p>
        </div>
      </article>
    </main>
  );
}
