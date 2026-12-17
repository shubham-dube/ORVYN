'use client';

import { type Mode } from '@orvyn/design-tokens';
import { createContext, type ReactNode, useContext, useEffect, useState } from 'react';
import { applyMode, readPreference, resolveMode, savePreference, type ThemePreference } from '@/lib/theme';

const Ctx = createContext<{
  preference: ThemePreference;
  mode: Mode;
  setPreference(p: ThemePreference): void;
} | null>(null);

/** Light, dark, the system's choice, or the clock (re-checked every minute). */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPref] = useState<ThemePreference>('system');
  const [mode, setMode] = useState<Mode>('light');

  useEffect(() => setPref(readPreference()), []);
  useEffect(() => {
    const tick = () => {
      const m = resolveMode(preference);
      setMode(m);
      applyMode(m);
    };
    tick();
    const t = setInterval(tick, 60_000);
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', tick);
    return () => {
      clearInterval(t);
      mq.removeEventListener('change', tick);
    };
  }, [preference]);

  const setPreference = (p: ThemePreference) => {
    savePreference(p);
    setPref(p);
  };
  return <Ctx.Provider value={{ preference, mode, setPreference }}>{children}</Ctx.Provider>;
}

export function useTheme() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useTheme outside ThemeProvider');
  return c;
}
