import type { Metadata, Viewport } from 'next';
import { ThemeProvider } from '@/components/theme';
import './globals.css';

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export const metadata: Metadata = {
  title: 'CarePaws Staff Dashboard',
  description: 'Clinic schedule, patient records, triage queue, inbox and orders.',
};

// Sets data-theme before first paint so the stored/OS theme applies with no flash.
const THEME_SCRIPT = `(function(){try{var t=localStorage.getItem('cp-appearance');var dark=t==='dark'||(!t||t==='system')&&window.matchMedia('(prefers-color-scheme: dark)').matches;document.documentElement.dataset.theme=dark?'dark':'light';}catch(e){}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
