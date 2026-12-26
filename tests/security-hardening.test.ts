import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import robots from '../app/robots';
import { csvCell, rowsToCsv } from '../lib/data';

// Hacker-checklist + publish-checklist regressions (2026-12-27).

describe('#11 CSV formula injection', () => {
  it('neutralizes formula-leading string cells', () => {
    expect(csvCell('=2+5')).toBe("'=2+5");
    expect(csvCell('+2+5')).toBe("'+2+5");
    expect(csvCell('-2+5')).toBe("'-2+5");
    expect(csvCell('@SUM(A1:A9)')).toBe("'@SUM(A1:A9)");
    expect(csvCell('\t=2+5')).toBe("'\t=2+5");
  });

  it('keeps real numbers and normal text untouched', () => {
    expect(csvCell(-5)).toBe('-5');
    expect(csvCell(1200)).toBe('1200');
    expect(csvCell('Biscuit')).toBe('Biscuit');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(rowsToCsv(['name'], [['=cmd']])).toBe("name\n'=cmd");
  });
});

describe('publish checklist: internal app stays unindexed', () => {
  it('robots.txt disallows all crawlers, no sitemap', () => {
    const r = robots();
    expect(r.rules).toEqual({ userAgent: '*', disallow: '/' });
    expect(r.sitemap).toBeUndefined();
  });

  it('layout metadata sets noindex + OpenGraph preview', () => {
    const layout = readFileSync('app/layout.tsx', 'utf8');
    expect(layout).toContain('index: false');
    expect(layout).toContain('openGraph');
    expect(layout).toContain('/img/login-photo.webp');
  });

  it('security headers configured for every route', () => {
    const config = readFileSync('next.config.ts', 'utf8');
    for (const header of [
      'Content-Security-Policy',
      'Strict-Transport-Security',
      'X-Frame-Options',
      'X-Content-Type-Options',
      'Referrer-Policy',
      'X-Robots-Tag',
      "frame-ancestors 'none'",
      'https://challenges.cloudflare.com',
    ]) {
      expect(config).toContain(header);
    }
    expect(config).toContain('poweredByHeader: false');
  });

  it('privacy + terms pages exist and login links to them', () => {
    expect(readFileSync('app/privacy/page.tsx', 'utf8')).toContain(
      'Data Privacy Act',
    );
    expect(readFileSync('app/terms/page.tsx', 'utf8')).toContain(
      'Authorized use',
    );
    const login = readFileSync('app/login/page.tsx', 'utf8');
    expect(login).toContain('href="/privacy"');
    expect(login).toContain('href="/terms"');
  });

  it('custom 404 exists with one clear main button', () => {
    const notFound = readFileSync('app/not-found.tsx', 'utf8');
    expect(notFound).toContain('Open workspace');
    expect(notFound).toContain('login-card');
  });

  it('no secret env vars are exposed to the browser bundle', () => {
    // Only the Turnstile SITE key may be NEXT_PUBLIC_*.
    const files = [
      'app/login/login-form.tsx',
      'app/login/turnstile-widget.tsx',
      'app/layout.tsx',
    ];
    for (const f of files) {
      const src = readFileSync(f, 'utf8');
      const publicVars = src.match(/NEXT_PUBLIC_[A-Z_]+/g) ?? [];
      for (const v of publicVars) {
        expect(v).toBe('NEXT_PUBLIC_TURNSTILE_SITE_KEY');
      }
      expect(src).not.toContain('DATABASE_URL');
      expect(src).not.toContain('JWT_SECRET');
    }
  });
});
