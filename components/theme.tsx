'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Icon } from './ui/icons';
import type { Appearance } from '@/lib/data';

const STORAGE_KEY = 'cp-appearance';

interface ThemeCtx {
  appearance: Appearance;
  resolved: 'light' | 'dark';
  setAppearance: (a: Appearance) => void;
  /** Apply the account-synced preference (login/navigation). Updates
   *  state + localStorage cache only; never writes back to the API. */
  applyServerAppearance: (a: Appearance) => void;
}

const Ctx = createContext<ThemeCtx>({
  appearance: 'system',
  resolved: 'light',
  setAppearance: () => {},
  applyServerAppearance: () => {},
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
    // localStorage is only the pre-paint cache; the account profile is
    // the synced source of truth (Settings writes it via the API).
    localStorage.setItem(STORAGE_KEY, a);
    setAppearanceState(a);
  }

  return (
    <Ctx.Provider
      value={{ appearance, resolved, setAppearance, applyServerAppearance: setAppearance }}
    >
      {children}
    </Ctx.Provider>
  );
}

/**
 * Applies the signed-in user's saved appearance when the shell mounts
 * or the server value changes (e.g. changed on another device, then
 * this device navigates). Keyed on the prop value, so a local change
 * in Settings is never reverted by a stale prop.
 */
export function AppearanceSync({ appearance }: { appearance: Appearance }) {
  const { applyServerAppearance } = useTheme();
  useEffect(() => {
    applyServerAppearance(appearance);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appearance]);
  return null;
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
      className="cp-icon-btn pressable"
    >
      <Icon name={dark ? 'sun' : 'moon'} size={20} />
    </button>
  );
}
