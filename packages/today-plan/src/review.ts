import { type SkipReason, SKIP_REASONS } from '@orvyn/contracts';

/**
 * Review (spec 0033): how closed tasks ended. A task is on time when it was done any time on its day (or earlier, or
 * had no day), late when it was done after it, skipped when it was closed without doing it. Pure: the server gathers
 * the rows, every device draws the same numbers.
 */
export const OUTCOMES = ['on_time', 'late', 'skipped'] as const;
export type Outcome = (typeof OUTCOMES)[number];

export function outcomeOf(t: { skipped: boolean; closedDay: string; dueDay: string | null }): Outcome {
  if (t.skipped) return 'skipped';
  return t.dueDay !== null && t.closedDay > t.dueDay ? 'late' : 'on_time';
}

export interface Closing {
  taskId: string;
  /** null once the task is deleted: it still counts, but is not named */
  title: string | null;
  projectId: string | null;
  outcome: Outcome;
  reason: SkipReason | null;
  closedDay: string;
  /** minute of the day it was meant for (or closed at, when it had no time) */
  minute: number;
}
export type Tally = Record<Outcome, number>;

export const REVIEW_RANGES = [7, 28, 56] as const;
export type ReviewRange = (typeof REVIEW_RANGES)[number];
/** Morning, midday, evening, after 8 PM. */
export const DAY_PARTS = ['morning', 'midday', 'evening', 'night'] as const;
export type DayPart = (typeof DAY_PARTS)[number];
export const partOf = (minute: number): DayPart =>
  minute < 11 * 60 ? 'morning' : minute < 17 * 60 ? 'midday' : minute < 20 * 60 ? 'evening' : 'night';

export interface RangeReview {
  days: ReviewRange;
  from: string;
  total: number;
  tally: Tally;
  /** whole percentages that always add up to 100 (all 0 when nothing was closed) */
  pct: Tally;
  /** the on-time share of the same number of days before, or null when nothing was closed then */
  previousOnTime: number | null;
  skipsPerWeek: number;
  /** one in this many closed tasks was skipped; null when none was */
  oneIn: number | null;
  /** the most days in a row without a skip, counted from the first day anything was closed */
  longestRun: number;
  /** oldest first, one per day of the range */
  perDay: { day: string; tally: Tally }[];
  reasons: { reason: SkipReason | null; count: number }[];
  projects: { projectId: string | null; tally: Tally }[];
}

export interface TodayReview {
  today: string;
  ranges: RangeReview[];
  /** the last eight weeks, oldest first; each ends on today's weekday */
  weeks: { from: string; to: string; total: number; skipped: number; pct: number }[];
  /** skips over eight weeks by part of the day, Monday first */
  heat: { part: DayPart; days: number[] }[];
  /** the part of the day that loses the most, when it clearly does */
  insight: { part: DayPart; pct: number; restPct: number } | null;
  /** open tasks pushed to a later day at least once, most often first */
  moved: { taskId: string; title: string; moves: number }[];
}

const DAY = 86_400_000;
export const shiftDay = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const between = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
const empty = (): Tally => ({ on_time: 0, late: 0, skipped: 0 });
const tallyOf = (cs: Closing[]) => {
  const t = empty();
  for (const c of cs) t[c.outcome]++;
  return t;
};
const share = (part: number, total: number) => (total ? Math.round((part / total) * 100) : 0);

/** Rounded shares that still add up to 100: the largest remainders get the spare points. */
export function shares(t: Tally): Tally {
  const total = OUTCOMES.reduce((s, o) => s + t[o], 0);
  if (!total) return empty();
  const out = empty();
  const rest = OUTCOMES.map((o) => {
    const exact = (t[o] / total) * 100;
    out[o] = Math.floor(exact);
    return { o, r: exact - out[o] };
  }).sort((a, b) => b.r - a.r);
  let spare = 100 - OUTCOMES.reduce((s, o) => s + out[o], 0);
  for (const { o } of rest) if (spare-- > 0) out[o]++;
  return out;
}

function rangeReview(all: Closing[], today: string, days: ReviewRange): RangeReview {
  const from = shiftDay(today, 1 - days);
  const cs = all.filter((c) => c.closedDay >= from && c.closedDay <= today);
  const before = all.filter((c) => c.closedDay < from && c.closedDay >= shiftDay(from, -days));
  const tally = tallyOf(cs);
  const byDay = new Map<string, Closing[]>();
  for (const c of cs) byDay.set(c.closedDay, [...(byDay.get(c.closedDay) ?? []), c]);
  const perDay = Array.from({ length: days }, (_, i) => {
    const day = shiftDay(from, i);
    return { day, tally: tallyOf(byDay.get(day) ?? []) };
  });
  let run = 0;
  let longestRun = 0;
  let started = false;
  for (const d of perDay) {
    started ||= byDay.has(d.day);
    if (!started) continue;
    run = d.tally.skipped ? 0 : run + 1;
    longestRun = Math.max(longestRun, run);
  }
  const reasons = new Map<SkipReason | null, number>();
  for (const c of cs) if (c.outcome === 'skipped') reasons.set(c.reason, (reasons.get(c.reason) ?? 0) + 1);
  const projects = new Map<string | null, Closing[]>();
  for (const c of cs) projects.set(c.projectId, [...(projects.get(c.projectId) ?? []), c]);
  // a person who started last week skipped "a week", not "an eighth of a time a week"
  const first = all.reduce((m, c) => (c.closedDay < m ? c.closedDay : m), today);
  const span = Math.max(7, Math.min(days, between(first > from ? first : from, today) + 1));
  const order = (r: SkipReason | null) => (r === null ? SKIP_REASONS.length : SKIP_REASONS.indexOf(r));
  return {
    days,
    from,
    total: cs.length,
    tally,
    pct: shares(tally),
    previousOnTime: before.length ? shares(tallyOf(before)).on_time : null,
    skipsPerWeek: Math.round((tally.skipped / span) * 70) / 10,
    oneIn: tally.skipped ? Math.round(cs.length / tally.skipped) : null,
    longestRun,
    perDay,
    reasons: [...reasons]
      .map(([reason, count]) => ({ reason, count }))
      .sort((a, b) => b.count - a.count || order(a.reason) - order(b.reason)),
    projects: [...projects]
      .map(([projectId, list]) => ({ projectId, tally: tallyOf(list), n: list.length }))
      .sort((a, b) => b.n - a.n || String(a.projectId).localeCompare(String(b.projectId)))
      .map(({ projectId, tally: t }) => ({ projectId, tally: t })),
  };
}

/** Enough closed tasks in a part of the day before saying anything about it. */
const INSIGHT_MIN = 5;

export function buildReview(input: {
  today: string;
  /** closings of the last 112 days (the 56-day range is compared with the 56 before it) */
  closings: Closing[];
  moved: { taskId: string; title: string; moves: number }[];
}): TodayReview {
  const { today, closings } = input;
  const from = shiftDay(today, -55);
  const recent = closings.filter((c) => c.closedDay >= from && c.closedDay <= today);
  const weeks = Array.from({ length: 8 }, (_, i) => {
    const f = shiftDay(from, i * 7);
    const to = shiftDay(f, 6);
    const cs = recent.filter((c) => c.closedDay >= f && c.closedDay <= to);
    const skipped = cs.filter((c) => c.outcome === 'skipped').length;
    return { from: f, to, total: cs.length, skipped, pct: share(skipped, cs.length) };
  });
  const heat = DAY_PARTS.map((part) => ({ part, days: [0, 0, 0, 0, 0, 0, 0] }));
  for (const c of recent) {
    if (c.outcome !== 'skipped') continue;
    const wd = (new Date(`${c.closedDay}T00:00:00Z`).getUTCDay() + 6) % 7;
    heat[DAY_PARTS.indexOf(partOf(c.minute))]!.days[wd]!++;
  }
  let insight: TodayReview['insight'] = null;
  for (const part of DAY_PARTS) {
    const mine = recent.filter((c) => partOf(c.minute) === part);
    const rest = recent.filter((c) => partOf(c.minute) !== part);
    if (mine.length < INSIGHT_MIN || rest.length < INSIGHT_MIN) continue;
    const pct = share(mine.filter((c) => c.outcome === 'skipped').length, mine.length);
    const restPct = share(rest.filter((c) => c.outcome === 'skipped').length, rest.length);
    if (pct >= 10 && pct >= restPct * 1.5 && pct > (insight?.pct ?? 0)) insight = { part, pct, restPct };
  }
  return {
    today,
    ranges: REVIEW_RANGES.map((d) => rangeReview(closings, today, d)),
    weeks,
    heat,
    insight,
    moved: [...input.moved]
      .filter((m) => m.moves > 0)
      .sort((a, b) => b.moves - a.moves || a.title.localeCompare(b.title))
      .slice(0, 5),
  };
}
