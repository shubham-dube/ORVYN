'use client';

import { createContext, useContext } from 'react';

export interface ShellPlace {
  href: string;
  label: string;
}

/** What a page may ask of the frame around it: the notifications, and the places a person has. */
export interface ShellCtx {
  openBell(): void;
  unread: number;
  /** the person's own places, for the account menu on a phone */
  more: ShellPlace[];
  has(href: string): boolean;
}

export const Shell = createContext<ShellCtx | null>(null);
export function useShell(): ShellCtx {
  const c = useContext(Shell);
  if (!c) throw new Error('useShell outside the app frame');
  return c;
}
