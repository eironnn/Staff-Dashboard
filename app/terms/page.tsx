import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Terms of Use · CarePaws Staff Dashboard',
  description: 'Terms for authorized CarePaws Veterinary Clinic staff.',
};

// Publish-checklist terms page. Public route (linked from login).
export default function TermsPage() {
  return (
    <main className="login-panel" style={{ minHeight: '100dvh' }}>
      <article className="login-card" style={{ width: 'min(100%, 720px)' }}>
        <h2>Terms of Use</h2>
        <p className="section-sub">
          CarePaws Veterinary Clinic · Staff Dashboard · Last updated December 27, 2026
        </p>
        <div style={{ display: 'grid', gap: 12, marginTop: 17, fontSize: 13, lineHeight: 1.6 }}>
          <p>
            This dashboard is for authorized CarePaws Veterinary Clinic staff
            only. By signing in you agree to these terms.
          </p>
          <h3>Authorized use</h3>
          <p>
            Use your own account only; never share your password or sign-in
            session. Access client and patient records only as needed for your
            duties. The clinic administrator may suspend or remove access at
            any time.
          </p>
          <h3>Records and decisions</h3>
          <p>
            Enter accurate information. AI-assisted triage suggestions are
            decision support only — the veterinarian&apos;s judgment is the
            authority for every clinical decision. Prices, bookings, and
            payments recorded here must reflect what actually happened at the
            clinic.
          </p>
          <h3>Confidentiality</h3>
          <p>
            Client, patient, and business information in this system is
            confidential. Do not copy, export, or disclose it outside clinic
            operations, consistent with the Data Privacy Act of 2012.
          </p>
          <h3>Availability</h3>
          <p>
            The system is provided as-is for clinic operations. Features may
            change, and the service may be briefly unavailable for maintenance
            or provider outages. Keep critical same-day schedules reachable
            through the clinic&apos;s usual backup process.
          </p>
          <p>
            <Link href="/login">Back to sign in</Link> · <Link href="/privacy">Privacy Policy</Link>
          </p>
        </div>
      </article>
    </main>
  );
}
