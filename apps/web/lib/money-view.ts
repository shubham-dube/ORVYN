/**
 * Pure helpers for the Money screen (spec 0027 §E): the remembered view, source marks, day groups, the month
 * summary's figures and the Activity chips. No React here, so they are unit-tested (test/money-view.test.ts).
 */

/** The tabs (spec 0034 §12): Now · Spending · Accounts · Cards · History. */
export const MONEY_VIEWS = ['now', 'spending', 'accounts', 'cards', 'history'] as const;
export type MoneyViewKey = (typeof MONEY_VIEWS)[number];
export const MONEY_VIEW_KEY = 'orvyn.money.view';

/** A saved or asked-for view; nothing saved opens Spending; the old names (overview, activity, plans) open where their things went. */
const OLD_VIEWS: Record<string, MoneyViewKey> = { overview: 'now', activity: 'spending', plans: 'spending' };
export const readMoneyView = (v: string | null | undefined): MoneyViewKey =>
  (MONEY_VIEWS as readonly string[]).includes(v ?? '')
    ? (v as MoneyViewKey)
    : (OLD_VIEWS[v ?? ''] ?? 'spending');

// ------------------------------------------------------------------ where a payment was seen (§B)

/** The order marks are shown in: the bank's own words first. */
const SOURCE_ORDER = [
  'sms',
  'notification',
  'email',
  'statement',
  'recurring',
  'manual',
  'drop',
  'receipt',
  'voice',
];
const MARK: Record<string, string> = {
  sms: 'SMS',
  notification: 'App',
  email: 'Mail',
  statement: 'Statement',
  recurring: 'Repeating',
  manual: 'Typed',
  drop: 'Drop',
  receipt: 'Receipt',
  voice: 'Voice',
};
const WORD: Record<string, string> = {
  sms: 'SMS',
  notification: 'an app notification',
  email: 'mail',
  statement: 'a statement',
  recurring: 'a repeating entry',
  manual: 'what you typed',
  drop: 'a drop',
  receipt: 'a receipt',
  voice: 'voice',
};

interface Seen {
  source: string;
  seenIn?: string[] | null;
}

/** Every source a payment was seen in, in a steady order; rows from before 0027 read as `[source]`. */
export function sightings(t: Seen): string[] {
  const all = new Set([...(t.seenIn?.length ? t.seenIn : []), t.source].filter(Boolean));
  const rank = (s: string) => {
    const i = SOURCE_ORDER.indexOf(s);
    return i < 0 ? SOURCE_ORDER.length : i;
  };
  return [...all].sort((a, b) => rank(a) - rank(b));
}

/** The small marks on a row: `SMS · Mail`. */
export const sourceMarks = (t: Seen): string[] => sightings(t).map((s) => MARK[s] ?? s);

/** The payment sheet's line when one payment was seen more than once: "Seen in SMS and mail, counted once". */
export function seenLine(t: Seen): string | null {
  const s = sightings(t);
  if (s.length < 2) return null;
  const words = s.map((x) => WORD[x] ?? x);
  const list = `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
  return `Seen in ${list}, counted once`;
}

// ------------------------------------------------------------------ days

const localDay = (iso: string, tz: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(iso));

export const shiftDay = (day: string, n: number) =>
  new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** `Today`, `Yesterday`, else `Mon 14 Dec` (a year only when it isn't this one). */
export function dayWords(day: string, today: string): string {
  if (day === today) return 'Today';
  if (day === shiftDay(today, -1)) return 'Yesterday';
  if (day === shiftDay(today, 1)) return 'Tomorrow';
  const d = new Date(`${day}T12:00:00Z`);
  return d.toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...(day.slice(0, 4) !== today.slice(0, 4) ? { year: 'numeric' } : {}),
    timeZone: 'UTC',
  });
}

/** When something is due: `Overdue`, `Today`, `Tomorrow`, `In 3 days`, else `28 Dec`. */
export function dueWords(day: string, today: string): string {
  if (day < today) return 'Overdue';
  if (day === today) return 'Today';
  if (day === shiftDay(today, 1)) return 'Tomorrow';
  const n = Math.round((Date.parse(`${day}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000);
  if (n <= 6) return `In ${n} days`;
  return new Date(`${day}T12:00:00Z`).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}

interface DayTx {
  occurredAt: string;
  amountMinor: number;
  direction: 'debit' | 'credit';
  transfer?: boolean;
  counted?: boolean;
}

export interface DayGroup<T> {
  day: string;
  /** counted money out and in that day (transfers and uncounted rows left out) */
  outMinor: number;
  inMinor: number;
  items: T[];
}

/** Payments (newest first) grouped by their day in the person's zone, with the day's totals. */
export function groupByDay<T extends DayTx>(txs: T[], timeZone: string): DayGroup<T>[] {
  const out: DayGroup<T>[] = [];
  for (const t of txs) {
    const day = localDay(t.occurredAt, timeZone);
    let g: DayGroup<T> | undefined = out[out.length - 1];
    if (!g || g.day !== day) g = out.find((x) => x.day === day);
    if (!g) out.push((g = { day, outMinor: 0, inMinor: 0, items: [] }));
    g.items.push(t);
    if (t.transfer || t.counted === false) continue;
    if (t.direction === 'debit') g.outMinor += t.amountMinor;
    else g.inMinor += t.amountMinor;
  }
  return out;
}

// ------------------------------------------------------------------ the month summary (§E Overview 1)

export interface PaceIn {
  day: number;
  daysInMonth: number;
  spentMinor: number;
  lastMonthSameDayMinor: number;
  lastMonthMinor: number;
  projectedMinor: number;
  budgetMinor: number | null;
  safePerDayMinor: number | null;
}

/** The change against last month by the same day: `{ pct: 12, dir: 'down' }`; null when last month had nothing. */
export function monthDelta(p: Pick<PaceIn, 'spentMinor' | 'lastMonthSameDayMinor'>): {
  pct: number;
  dir: 'up' | 'down' | 'same';
} | null {
  if (p.lastMonthSameDayMinor <= 0) return null;
  const pct = Math.round(((p.spentMinor - p.lastMonthSameDayMinor) / p.lastMonthSameDayMinor) * 100);
  return { pct: Math.abs(pct), dir: pct > 0 ? 'up' : pct < 0 ? 'down' : 'same' };
}

/**
 * The pace bar: how much of the budget (or, without one, of last month) is spent, and a tick where today's pace
 * would be. Null when there is nothing to measure against.
 */
export function paceBar(
  p: PaceIn,
): { of: 'budget' | 'last'; baseMinor: number; fill: number; tick: number; over: boolean } | null {
  const of = p.budgetMinor !== null ? 'budget' : p.lastMonthMinor > 0 ? 'last' : null;
  if (!of) return null;
  const base = of === 'budget' ? p.budgetMinor! : p.lastMonthMinor;
  if (base <= 0) return null;
  return {
    of,
    baseMinor: base,
    fill: Math.min(1, p.spentMinor / base),
    tick: p.daysInMonth ? Math.min(1, p.day / p.daysInMonth) : 0,
    over: p.spentMinor > base,
  };
}

/** Paise down to whole rupees (a safe amount a day doesn't need paise). */
export const wholeRupees = (minor: number) => Math.floor(minor / 100) * 100;

/** One line under the bar: what is safe a day, or where the month is heading. `fmt` formats paise. */
export function safeLine(p: PaceIn, current: boolean, fmt: (minor: number) => string): string {
  const left = Math.max(0, p.daysInMonth - p.day);
  if (!current) {
    return p.budgetMinor !== null
      ? `${fmt(p.spentMinor)} of a ${fmt(p.budgetMinor)} budget`
      : `${fmt(p.spentMinor)} spent that month`;
  }
  if (p.safePerDayMinor !== null) {
    if (p.safePerDayMinor === 0) return `The budget is used up · ${left} ${left === 1 ? 'day' : 'days'} left`;
    return `${fmt(wholeRupees(p.safePerDayMinor))} a day is safe · ${left} ${left === 1 ? 'day' : 'days'} left`;
  }
  return `On pace for ${fmt(p.projectedMinor)}`;
}

// ------------------------------------------------------------------ Activity chips (§E Activity)

export type ActivityChip = 'all' | 'out' | 'in' | 'check' | 'mail' | `acct:${string}`;

interface ChipTx extends Seen {
  direction: 'debit' | 'credit';
  reviewed: boolean;
  accountId: string | null;
}

export function chipMatches(t: ChipTx, chip: ActivityChip): boolean {
  if (chip === 'all') return true;
  if (chip === 'out') return t.direction === 'debit';
  if (chip === 'in') return t.direction === 'credit';
  if (chip === 'check') return !t.reviewed;
  if (chip === 'mail') return sightings(t).includes('email');
  return t.accountId === chip.slice(5);
}

/** Chips that look past the picked month (what waits for a look, or came from mail, is wanted whenever it was). */
export const chipIsAllTime = (chip: ActivityChip) => chip === 'check';
