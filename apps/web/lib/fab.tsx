'use client';

import type { LucideIcon } from 'lucide-react';
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from 'react';

/** A screen's one primary action: the contextual button on phones, the top-bar action (key C) on wide screens. */
export interface FabSpec {
  label: string;
  icon?: LucideIcon;
  run(): void;
}

interface Ctx {
  spec: FabSpec | null;
  set(spec: FabSpec | null): void;
}
const FabCtx = createContext<Ctx>({ spec: null, set: () => undefined });

export function FabProvider({ children }: { children: ReactNode }) {
  const [spec, set] = useState<FabSpec | null>(null);
  return <FabCtx.Provider value={{ spec, set }}>{children}</FabCtx.Provider>;
}

export const useFabSpec = () => useContext(FabCtx).spec;

/**
 * Registers the screen's primary action while it is mounted. `run` may change every render; the latest is used.
 * Pass null (or nothing) on screens without one: Home's menu shows instead.
 */
export function useFab(spec: FabSpec | null) {
  const { set } = useContext(FabCtx);
  const latest = useRef(spec);
  latest.current = spec;
  const label = spec?.label;
  const icon = spec?.icon;
  useEffect(() => {
    if (!label) return;
    set({ label, icon, run: () => latest.current?.run() });
    return () => set(null);
  }, [label, icon, set]);
}
