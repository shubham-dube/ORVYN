import type { AttentionItem, DashGroup, DashIcon, DashNeed, DashTone, HomeAct } from '@orvyn/contracts';
import { addDays } from '@orvyn/today-parse';

/** The dashboard's sums and words (spec 0038): pure, in the person's own days and minutes. */

const DAY = 86_400_000;
export const pad = (n: number) => String(n).padStart(2, '0');
export const hhmm = (min: number) => `${pad(Math.floor(min / 60) % 24)}:${pad(min % 60)}`;
export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);
const fmt = (day: string, o: Intl.DateTimeFormatOptions) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { ...o, timeZone: 'UTC' }).replace('Sept', 'Sep');
export const dayMonth = (day: string) => fmt(day, { day: 'numeric', month: 'short' });
export const weekday = (day: string, long = false) => fmt(day, { weekday: long ? 'long' : 'short' });
export const dateLine = (day: string) => `${weekday(day)}, ${dayMonth(day)}`;
export const monthName = (day: string) => fmt(day, { month: 'long' });

/** "Today", "Tomorrow", "Tue", "2 Jan", and for what has passed "Yesterday", "Mon", "3 Dec". */
export function nearDay(day: string, today: string): string {
  const n = daysBetween(today, day);
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  if (n === -1) return 'Yesterday';
  return Math.abs(n) < 7 ? weekday(day) : dayMonth(day);
}

/** "5 m", "2 h", "3 d": how long ago. */
export function ago(at: string, now: number): string {
  const m = Math.max(0, Math.round((now - Date.parse(at)) / 60_000));
  return m < 60
    ? `${Math.max(1, m)} m`
    : m < 48 * 60
      ? `${Math.round(m / 60)} h`
      : `${Math.round(m / 1440)} d`;
}

/** 16 → "4 pm" */
export const hourWord = (h: number) =>
  h === 0 ? 'midnight' : h < 12 ? `${h} am` : h === 12 ? 'noon' : `${h - 12} pm`;

export const daysInMonth = (day: string) => {
  const [y, m] = day.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};

/** The three months before this one, latest first: "2026-11", "2026-10", "2026-09". */
export function monthsBefore(day: string, n = 3): string[] {
  const [y, m] = day.split('-').map(Number) as [number, number];
  return Array.from({ length: n }, (_, i) => new Date(Date.UTC(y, m - 2 - i, 1)).toISOString().slice(0, 7));
}

/**
 * This month against the usual one. The usual is the average of the months before that had any spending, day by day,
 * running; a shorter month keeps its last figure for the days it doesn't have.
 */
export function monthCurves(perDay: Map<string, number>, today: string) {
  const days = daysInMonth(today);
  const d = Number(today.slice(8, 10));
  const run = (month: string, upTo: number, len: number) => {
    let sum = 0;
    return Array.from({ length: upTo }, (_, i) => {
      if (i < len) sum += perDay.get(`${month}-${pad(i + 1)}`) ?? 0;
      return sum;
    });
  };
  const month = today.slice(0, 7);
  const curve = run(month, d, days);
  const before = monthsBefore(today)
    .map((m) => run(m, days, daysInMonth(`${m}-01`)))
    .filter((r) => r.at(-1)! > 0);
  const usual = before.length
    ? Array.from({ length: days }, (_, i) =>
        Math.round(before.reduce((s, r) => s + r[i]!, 0) / before.length),
      )
    : [];
  return { days, curve, usual, underMinor: usual.length ? usual[d - 1]! - curve[d - 1]! : null };
}

/**
 * What today can take: what is left of the month's budget (or of the usual month) before today, over the days left.
 * Whole tens of rupees, so it reads as a plan and not as a sum.
 */
export function safeToday(o: {
  budgetMinor: number | null;
  usual: number[];
  spentMonthMinor: number;
  spentTodayMinor: number;
  today: string;
}) {
  const month = o.budgetMinor ?? (o.usual.length ? o.usual.at(-1)! : null);
  if (!month) return { allowMinor: null, tomorrowMinor: null };
  const left = daysInMonth(o.today) - Number(o.today.slice(8, 10)) + 1;
  const tens = (m: number) => Math.max(0, Math.floor(m / 1000) * 1000);
  const before = o.spentMonthMinor - o.spentTodayMinor;
  return {
    allowMinor: tens((month - before) / left),
    // the last day of the month: tomorrow starts a new one
    tomorrowMinor:
      left > 1
        ? tens((month - o.spentMonthMinor) / (left - 1))
        : tens(month / daysInMonth(addDays(o.today, 1))),
  };
}

/** The four largest categories and the rest as one. */
export function topCategories(rows: { name: string | null; minor: number }[], n = 4) {
  const by = new Map<string, number>();
  for (const r of rows) by.set(r.name ?? 'Other', (by.get(r.name ?? 'Other') ?? 0) + r.minor);
  const other = by.get('Other') ?? 0;
  by.delete('Other');
  const sorted = [...by].filter(([, m]) => m > 0).sort((a, b) => b[1] - a[1]);
  const rest = other + sorted.slice(n).reduce((s, [, m]) => s + m, 0);
  return [
    ...sorted.slice(0, n).map(([name, minor]) => ({ name, minor })),
    ...(rest > 0 ? [{ name: 'Other', minor: rest }] : []),
  ];
}

export function weekNote(days: { date: string; load: number }[], today: string): string {
  const top = [...days].sort((a, b) => b.load - a.load)[0];
  if (!top || !top.load) return 'Quiet week';
  return `${top.date === today ? 'Today' : weekday(top.date)} busiest`;
}

export const dayNote = (events: number, tasks: number) =>
  events + tasks <= 2
    ? 'light day'
    : events >= 4 || events + tasks >= 7
      ? 'full day'
      : `${events + tasks} planned`;

const LOOK: Record<AttentionItem['kind'], { group: DashGroup; icon: DashIcon }> = {
  mail: { group: 'mail', icon: 'mail' },
  payments: { group: 'money', icon: 'money' },
  due: { group: 'money', icon: 'bill' },
  drop: { group: 'docs', icon: 'drop' },
  ipo: { group: 'ipo', icon: 'ipo' },
  expiring: { group: 'docs', icon: 'shield' },
  review: { group: 'work', icon: 'code' },
  overdue: { group: 'work', icon: 'spark' },
};

/** A Needs-you item as one row: title, a short line, when, one action. */
export function row(
  i: Pick<AttentionItem, 'id' | 'kind' | 'href'> & { url?: string | null },
  o: { title: string; meta: string; when?: string | null; tone?: DashTone; act?: HomeAct | null },
): DashNeed {
  return {
    id: i.id,
    ...LOOK[i.kind],
    title: o.title,
    meta: o.meta,
    when: o.when ?? null,
    tone: o.tone ?? 'plain',
    href: i.href,
    url: i.url ?? null,
    act: o.act ?? null,
  };
}

/** How pressing a date is: past or today, tomorrow, later. */
export const toneOf = (day: string, today: string): DashTone => {
  const n = daysBetween(today, day);
  return n <= 0 ? 'bad' : n === 1 ? 'warn' : 'plain';
};
