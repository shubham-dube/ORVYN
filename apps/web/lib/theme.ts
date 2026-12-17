import { modeOf, type Mode, type Phase } from '@orvyn/design-tokens';

/**
 * Ink & Paper has two looks, light and dark (ADR-0020). A person picks one, follows the system, or follows the clock
 * (light from 06:00, dark from 19:00). The token sheet still keys palettes by phase, so light paints as `day` and
 * dark as `night`.
 */
export type ThemePreference = 'light' | 'dark' | 'system' | 'clock';
export const THEME_KEY = 'orvyn.theme';
export const THEME_OPTIONS: { value: ThemePreference; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'System' },
  { value: 'clock', label: 'Follow the clock' },
];

const LIGHT_FROM = 6 * 60;
const DARK_FROM = 19 * 60;

export function modeByClock(now = new Date()): Mode {
  const m = now.getHours() * 60 + now.getMinutes();
  return m >= LIGHT_FROM && m < DARK_FROM ? 'light' : 'dark';
}

function systemMode(): Mode {
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function resolveMode(pref: ThemePreference, now = new Date()): Mode {
  if (pref === 'light' || pref === 'dark') return pref;
  if (pref === 'clock') return modeByClock(now);
  return systemMode();
}

export const phaseOf = (mode: Mode): Phase => (mode === 'dark' ? 'night' : 'day');

export function applyMode(mode: Mode): void {
  const el = document.documentElement;
  el.dataset.phase = phaseOf(mode);
  el.dataset.mode = mode;
  el.style.colorScheme = modeOf(phaseOf(mode));
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', getComputedStyle(el).getPropertyValue('--orv-bg').trim());
}

/** Older builds stored phases; they map onto the two looks (auto meant "follow the day", now the clock). */
export function readPreference(): ThemePreference {
  try {
    const v = localStorage.getItem(THEME_KEY);
    if (v === 'light' || v === 'dark' || v === 'system' || v === 'clock') return v;
    if (v === 'dawn' || v === 'day') return 'light';
    if (v === 'dusk' || v === 'night') return 'dark';
    if (v === 'auto') return 'clock';
  } catch {
    /* private mode */
  }
  return 'system';
}

export function savePreference(p: ThemePreference): void {
  try {
    localStorage.setItem(THEME_KEY, p);
  } catch {
    /* private mode */
  }
}

/** Runs before first paint (inline, with the CSP nonce) so the page never flashes the wrong look. Mirrors resolveMode. */
export const themeBootScript = `(function(){try{var p=localStorage.getItem('${THEME_KEY}')||'system';var d;if(p==='light'||p==='day'||p==='dawn')d=false;else if(p==='dark'||p==='night'||p==='dusk')d=true;else if(p==='clock'||p==='auto'){var n=new Date(),m=n.getHours()*60+n.getMinutes();d=!(m>=${LIGHT_FROM}&&m<${DARK_FROM});}else d=window.matchMedia('(prefers-color-scheme: dark)').matches;var e=document.documentElement;e.dataset.phase=d?'night':'day';e.dataset.mode=d?'dark':'light';e.style.colorScheme=d?'dark':'light';}catch(x){}})();`;
