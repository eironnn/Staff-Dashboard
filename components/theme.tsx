'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Icon } from './ui/icons';
import type { Appearance } from '@/lib/data';

const STORAGE_KEY = 'cp-appearance';

interface ThemeCtx {
  appearance: Appearance;
  resolved: 'light' | 'dark';
  setAppearance: (a: Appearance) => void;
}

const Ctx = createContext<ThemeCtx>({
  appearance: 'system',
  resolved: 'light',
  setAppearance: () => {},
});

export function useTheme(): ThemeCtx {
  return useContext(Ctx);
}

function resolveTheme(appearance: Appearance): 'light' | 'dark' {
  if (appearance !== 'system') return appearance;
  if (typeof window === 'undefined') return 'light';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function storedAppearance(): Appearance {
  if (typeof window === 'undefined') return 'system';
  const stored = localStorage.getItem(STORAGE_KEY);
  return stored === 'light' || stored === 'dark' || stored === 'system' ? stored : 'system';
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [appearance, setAppearanceState] = useState<Appearance>(storedAppearance);
  const [resolved, setResolved] = useState<'light' | 'dark'>('light');

  // Apply the theme whenever the preference changes; follow the OS in system mode.
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const r = resolveTheme(appearance);
      setResolved(r);
      document.documentElement.dataset.theme = r;
    };
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [appearance]);

  function setAppearance(a: Appearance) {
    localStorage.setItem(STORAGE_KEY, a);
    setAppearanceState(a);
  }

  return <Ctx.Provider value={{ appearance, resolved, setAppearance }}>{children}</Ctx.Provider>;
}

/** Sun/moon quick toggle: flips between light and dark. */
export function ThemeToggle() {
  const { resolved, setAppearance } = useTheme();
  const dark = resolved === 'dark';
  return (
    <button
      type="button"
      onClick={() => setAppearance(dark ? 'light' : 'dark')}
      aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
      aria-pressed={dark}
      className="pressable flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full"
      style={{ color: 'var(--terracotta-text)' }}
    >
      <Icon name={dark ? 'sun' : 'moon'} size={20} />
    </button>
  );
}
