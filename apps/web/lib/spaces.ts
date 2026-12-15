import type { Me } from '@orvyn/contracts';
import {
  Activity,
  ArrowDownToLine,
  BookOpen,
  CheckCircle2,
  Home,
  KeyRound,
  type LucideIcon,
  Mail,
  MessagesSquare,
  Receipt,
  Settings,
  Shield,
  Sparkles,
  SquareTerminal,
  Sunrise,
  TrendingUp,
  Wallet,
} from 'lucide-react';

/** A module's colour key in the tokens (`--orv-<module>-fill`, `[data-module]`). */
export type ModuleKey =
  | 'core'
  | 'today'
  | 'money'
  | 'ipo'
  | 'mail'
  | 'chat'
  | 'drop'
  | 'library'
  | 'assistant'
  | 'vault'
  | 'split'
  | 'brief'
  | 'day'
  | 'pc';

export interface Space {
  key: string;
  label: string;
  href: string;
  icon: LucideIcon;
  /** whose colour floods the screen */
  module: ModuleKey;
  /** the entitlement that shows it; undefined: everyone; 'owner': the owner only */
  needs?: string;
  /** spaces are the places; more holds settings and admin */
  group: 'spaces' | 'more';
  /** notifications with these modules count on its tile */
  notify?: string[];
}

/** Every place in ORVYN, in the order the sidebar and the Spaces sheet show them. */
export const SPACES: Space[] = [
  { key: 'home', label: 'Home', href: '/', icon: Home, module: 'core', group: 'spaces' },
  {
    key: 'today',
    label: 'Today',
    href: '/today',
    icon: CheckCircle2,
    module: 'today',
    needs: 'today',
    group: 'spaces',
    notify: ['today'],
  },
  {
    key: 'money',
    label: 'Money',
    href: '/money',
    icon: Wallet,
    module: 'money',
    needs: 'money',
    group: 'spaces',
    notify: ['money'],
  },
  {
    key: 'ipo',
    label: 'IPO desk',
    href: '/ipo',
    icon: TrendingUp,
    module: 'ipo',
    needs: 'ipo',
    group: 'spaces',
    notify: ['ipo'],
  },
  {
    key: 'mail',
    label: 'Mail',
    href: '/mail',
    icon: Mail,
    module: 'mail',
    needs: 'today',
    group: 'spaces',
    notify: ['inbox'],
  },
  {
    key: 'chat',
    label: 'Chat',
    href: '/chat',
    icon: MessagesSquare,
    module: 'chat',
    needs: 'chat',
    group: 'spaces',
    notify: ['chat'],
  },
  {
    key: 'assistant',
    label: 'Assistant',
    href: '/assistant',
    icon: Sparkles,
    module: 'assistant',
    needs: 'assistant',
    group: 'spaces',
  },
  {
    key: 'brief',
    label: 'Brief',
    href: '/brief',
    icon: Sunrise,
    module: 'brief',
    needs: 'brief',
    group: 'spaces',
    notify: ['brief'],
  },
  {
    key: 'drop',
    label: 'Drop',
    href: '/drop',
    icon: ArrowDownToLine,
    module: 'drop',
    needs: 'drop',
    group: 'spaces',
  },
  {
    key: 'split',
    label: 'Split',
    href: '/split',
    icon: Receipt,
    module: 'split',
    needs: 'split',
    group: 'spaces',
    notify: ['split'],
  },
  {
    key: 'library',
    label: 'Library',
    href: '/library',
    icon: BookOpen,
    module: 'library',
    needs: 'library',
    group: 'spaces',
    notify: ['library'],
  },
  {
    key: 'vault',
    label: 'Vault',
    href: '/vault',
    icon: KeyRound,
    module: 'vault',
    needs: 'vault',
    group: 'spaces',
  },
  {
    key: 'day',
    label: 'My Day',
    href: '/day',
    icon: Activity,
    module: 'day',
    needs: 'activity',
    group: 'spaces',
  },
  {
    key: 'pc',
    label: 'My PC',
    href: '/pc',
    icon: SquareTerminal,
    module: 'pc',
    needs: 'pc',
    group: 'spaces',
    notify: ['pc'],
  },
  { key: 'settings', label: 'Settings', href: '/settings', icon: Settings, module: 'core', group: 'more' },
  {
    key: 'admin',
    label: 'People',
    href: '/admin',
    icon: Shield,
    module: 'core',
    needs: 'owner',
    group: 'more',
  },
];

/** The places this person may open (the server enforces access too; this only hides what they can't use). */
export function spacesFor(me: Pick<Me, 'role' | 'entitlements'> | null | undefined): Space[] {
  const owner = me?.role === 'owner';
  return SPACES.filter((s) =>
    !s.needs ? true : s.needs === 'owner' ? owner : owner || !!me?.entitlements.includes(s.needs),
  );
}

/** The space a path belongs to (the longest matching href). */
export function spaceOf(pathname: string, list: Space[] = SPACES): Space {
  let best: Space = SPACES[0]!;
  for (const s of list)
    if (
      s.href !== '/' &&
      (pathname === s.href || pathname.startsWith(`${s.href}/`)) &&
      s.href.length > best.href.length
    )
      best = s;
  return best;
}

/** CSS for a module's colours, without needing `data-module` on an ancestor. */
export const fill = (m: ModuleKey) => `var(--orv-${m}-fill)`;
export const onFill = (m: ModuleKey) => `var(--orv-${m}-on)`;
export const accent = (m: ModuleKey) => `var(--orv-${m}-accent)`;

const PINS = 'orvyn.pins';
/** Spaces pinned to the phone bar's fourth slot and the sidebar's Pinned group (this device only). */
export function readPins(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(PINS) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 6) : [];
  } catch {
    return [];
  }
}
export function savePins(keys: string[]): void {
  try {
    localStorage.setItem(PINS, JSON.stringify(keys.slice(0, 6)));
  } catch {
    /* private mode */
  }
}
