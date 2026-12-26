import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Page not found · CarePaws Staff Dashboard',
};

// Custom 404 in the exact-HTML login design language (glass card on the
// warm radial panel), one clear main button back to the workspace.
export default function NotFound() {
  return (
    <main className="login-panel" style={{ minHeight: '100dvh' }}>
      <section className="login-card" aria-labelledby="notFoundTitle">
        <h2 id="notFoundTitle">This page wandered off.</h2>
        <p className="section-sub">
          The page you are looking for does not exist, or it moved. Check the
          link, or head back to your workspace.
        </p>
        <p style={{ marginTop: 17 }}>
          <Link className="btn-primary" href="/" style={{ display: 'inline-flex', padding: '0 18px', minHeight: 45, alignItems: 'center', borderRadius: 12, textDecoration: 'none', fontWeight: 800 }}>
            Open workspace
          </Link>
        </p>
        <p className="login-hint">
          <Link href="/privacy">Privacy Policy</Link> · <Link href="/terms">Terms of Use</Link>
        </p>
      </section>
    </main>
  );
}
