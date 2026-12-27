'use client';

import { createContext, useContext } from 'react';

export interface ShellPlace {
  href: string;
  label: string;
}

/** What a page may ask of the frame around it: Capture, the notifications, and the places a person has. */
export interface ShellCtx {
  openCommand(): void;
  openBell(): void;
  unread: number;
  /** the places the rail doesn't show, for the account menu */
  more: ShellPlace[];
  has(href: string): boolean;
  /** places with something new, as Home reads them */
  setDots(hrefs: string[]): void;
}

export const Shell = createContext<ShellCtx | null>(null);
export function useShell(): ShellCtx {
  const c = useContext(Shell);
  if (!c) throw new Error('useShell outside the app frame');
  return c;
}
