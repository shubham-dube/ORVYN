/** The dashboard's own line icons, as drawn on its canvas (spec 0038): one 24-unit grid, one path each. */
const PATHS = {
  home: 'M3 11l9-7 9 7v9H3z',
  today: 'M4 5h16v16H4z M4 10h16 M9 3v4 M15 3v4',
  mail: 'M4 6h16v12H4z M4 7l8 6 8-6',
  chat: 'M4 5h16v11H9l-5 4z',
  spark: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z',
  money: 'M3 7h18v12H3z M16 13h2 M3 7l3-3h12',
  split: 'M16 3h5v5 M21 3l-7 7 M8 21H3v-5 M3 21l7-7',
  ipo: 'M3 17l6-6 4 4 8-8 M15 7h6v6',
  library: 'M4 4h6a2 2 0 0 1 2 2v14a2 2 0 0 0-2-2H4z M20 4h-6a2 2 0 0 0-2 2v14a2 2 0 0 1 2-2h6z',
  vault: 'M15 7a4 4 0 1 1-3.9 5H9v2H7v2H4v-3l6.1-6.1A4 4 0 0 1 15 7z',
  pc: 'M3 4h18v12H3z M8 20h8 M12 16v4',
  bill: 'M6 3h12v18l-3-2-3 2-3-2-3 2z M9 8h6 M9 12h6',
  people: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M2 21c0-4 3-6 7-6s7 2 7 6 M17 11a3 3 0 0 0 0-6',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
  drop: 'M12 3v12 M7 10l5 5 5-5 M4 19h16',
  code: 'M8 7l-5 5 5 5 M16 7l5 5-5 5 M14 4l-4 16',
  clock: 'M12 7v5l3 2 M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z',
  check: 'M5 12l5 5 9-10',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z M21 21l-5-5',
  moon: 'M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z M12 2v2 M12 20v2 M2 12h2 M20 12h2 M5 5l1.4 1.4 M17.6 17.6L19 19 M5 19l1.4-1.4 M17.6 6.4L19 5',
  // the sky
  clear:
    'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z M12 2v2 M12 20v2 M2 12h2 M20 12h2 M5 5l1.4 1.4 M17.6 17.6L19 19 M5 19l1.4-1.4 M17.6 6.4L19 5',
  cloud: 'M7 18a4 4 0 1 1 .8-7.9A5 5 0 0 1 17.5 12 3.5 3.5 0 0 1 17 18H7',
  rain: 'M7 15a4 4 0 1 1 .8-7.9A5 5 0 0 1 17.5 9 3.5 3.5 0 0 1 17 16H7 M8 19l-1 2 M12 19l-1 2 M16 19l-1 2',
  storm: 'M7 15a4 4 0 1 1 .8-7.9A5 5 0 0 1 17.5 9 3.5 3.5 0 0 1 17 16 M12 12l-2 4h3l-2 5',
} as const;
export type IconName = keyof typeof PATHS;

export function Ic({ name, size = 16, width = 2 }: { name: IconName; size?: number; width?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={width}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      style={{ flex: 'none' }}
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

/** A weather code as one of four skies; at night a clear one is the moon. */
export const skyIcon = (code: number | null, night: boolean): IconName =>
  code === null || (code >= 2 && code <= 48)
    ? 'cloud'
    : code < 2
      ? night
        ? 'moon'
        : 'clear'
      : code >= 95
        ? 'storm'
        : 'rain';
