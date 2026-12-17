import type { Task, TimeRange } from '@orvyn/contracts';

/**
 * Today v2's day maths (spec 0026), pure and unit-tested: which tasks belong to a picked day, the merged
 * timeline of events and timed tasks with free gaps and the now line, the summary line, the week strip's load dots.
 * Everything is in the browser's local time; a day is `YYYY-MM-DD`.
 */

const pad = (n: number) => String(n).padStart(2, '0');
export const dayOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const at = (day: string, minutes: number) => {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d, Math.floor(minutes / 60), minutes % 60).getTime();
};
const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** The day a task is planned for: its time block, else its due moment, else its due date; null = Inbox. */
export function planDayOf(t: Pick<Task, 'scheduledStart' | 'dueAt' | 'dueDate'>): string | null {
  if (t.scheduledStart) return dayOf(new Date(t.scheduledStart));
  if (t.dueAt) return dayOf(new Date(t.dueAt));
  return t.dueDate ?? null;
}

/** When a task happens on its day (ms), if it has a time. */
export const taskStart = (t: Pick<Task, 'scheduledStart' | 'dueAt'>): number | null => {
  const s = t.scheduledStart ?? t.dueAt;
  return s ? Date.parse(s) : null;
};

/** How long a timed task holds the day: its length, else 30 min for a time block, else a moment (0). */
export const taskLength = (t: Pick<Task, 'scheduledStart' | 'durationMin'>) =>
  t.durationMin ?? (t.scheduledStart ? 30 : 0);

export interface DayTasks {
  /** open tasks planned for the day (a deadline on the day counts when there's no plan day) */
  open: Task[];
  /** finished on that day */
  done: Task[];
}

/**
 * Tasks for a picked day. On today, `open` matches the List's Today group (overdue stays separate); on other days
 * it is what's planned for that day.
 */
export function tasksForDay(tasks: Task[], day: string): DayTasks {
  const open: Task[] = [];
  const done: Task[] = [];
  for (const t of tasks) {
    if (t.completedAt) {
      if (dayOf(new Date(t.completedAt)) === day) done.push(t);
      continue;
    }
    const d = planDayOf(t) ?? (t.deadline && t.deadline === day ? t.deadline : null);
    if (d === day) open.push(t);
  }
  done.sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? ''));
  return { open, done };
}

/** Untimed tasks for the Anytime section: priority first, then by title (tasks carry no manual order). */
export function anytimeOrder(a: Task, b: Task): number {
  return b.priority - a.priority || a.title.localeCompare(b.title);
}

export interface TimelineEventIn {
  key: string;
  start: number;
  end: number;
}

export type TimelineRow<E extends TimelineEventIn = TimelineEventIn> =
  | { kind: 'event'; key: string; start: number; end: number; event: E }
  | { kind: 'task'; key: string; start: number; end: number; task: Task }
  | { kind: 'gap'; key: string; start: number; end: number; minutes: number }
  | { kind: 'now'; key: 'now'; at: number };

/**
 * One list for the day: events and timed tasks sorted by start, free gaps of at least `minGap` minutes between
 * them (and, when working hours are given, from the start of work to the first row and from the last row to the
 * end of work), and on today the now line placed by time. Gaps never lie in the past: on today they start at now.
 */
export function buildTimeline<E extends TimelineEventIn>(input: {
  day: string;
  events: E[];
  /** open timed tasks of the day */
  tasks: Task[];
  now: number;
  working?: TimeRange[];
  minGap?: number;
}): TimelineRow<E>[] {
  const { day, now } = input;
  const minGap = (input.minGap ?? 30) * 60_000;
  const isToday = dayOf(new Date(now)) === day;
  type Item = Exclude<TimelineRow<E>, { kind: 'now' } | { kind: 'gap' }>;
  const items: Item[] = [
    ...input.events.map((e) => ({ kind: 'event' as const, key: `e-${e.key}`, start: e.start, end: e.end, event: e })),
    ...input.tasks.flatMap((t) => {
      const s = taskStart(t);
      return s === null
        ? []
        : [{ kind: 'task' as const, key: `t-${t.id}`, start: s, end: s + taskLength(t) * 60_000, task: t }];
    }),
  ].sort((a, b) => a.start - b.start || (a.kind === b.kind ? 0 : a.kind === 'event' ? -1 : 1));

  const work = (input.working ?? []).map((r) => ({ start: at(day, toMin(r.start)), end: at(day, toMin(r.end)) }));
  const workStart = work.length ? Math.min(...work.map((w) => w.start)) : null;
  const workEnd = work.length ? Math.max(...work.map((w) => w.end)) : null;
  const floor = isToday ? now : -Infinity;

  const rows: TimelineRow<E>[] = [];
  const gap = (from: number, to: number) => {
    const s = Math.max(from, floor);
    if (to - s >= minGap)
      rows.push({ kind: 'gap', key: `g-${s}`, start: s, end: to, minutes: Math.round((to - s) / 60_000) });
  };
  let cursor = workStart;
  for (const it of items) {
    if (cursor !== null) gap(cursor, it.start);
    rows.push(it);
    cursor = Math.max(cursor ?? it.end, it.end);
  }
  if (workEnd !== null && cursor !== null) gap(cursor, workEnd);
  else if (workEnd !== null && workStart !== null && !items.length) gap(workStart, workEnd);

  if (isToday) {
    const i = rows.findIndex(
      (r) => r.kind !== 'now' && (r.start > now || (r.kind === 'gap' && r.start >= now)),
    );
    const mark = { kind: 'now' as const, key: 'now' as const, at: now };
    if (i === -1) rows.push(mark);
    else rows.splice(i, 0, mark);
  }
  return rows;
}

/** Free minutes inside working hours, after `from`, outside busy spans, counting only gaps ≥ `min` minutes. */
export function freeMinutes(
  day: string,
  working: TimeRange[],
  busy: { start: number; end: number }[],
  from: number,
  min = 15,
): number {
  let free = working
    .map((r) => ({ start: Math.max(at(day, toMin(r.start)), from), end: at(day, toMin(r.end)) }))
    .filter((r) => r.end > r.start);
  for (const b of busy) {
    free = free.flatMap((f) =>
      b.end <= f.start || b.start >= f.end
        ? [f]
        : [
            { start: f.start, end: b.start },
            { start: b.end, end: f.end },
          ].filter((x) => x.end > x.start),
    );
  }
  return Math.round(
    free.filter((f) => f.end - f.start >= min * 60_000).reduce((s, f) => s + (f.end - f.start), 0) / 60_000,
  );
}

/** "3 h 10 m", "45 m", "6 h" */
export function spanWords(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? (m ? `${h} h ${m} m` : `${h} h`) : `${m} m`;
}

/**
 * The summary line under the title (spec 0026 §1). Today: `4 tasks · 2 events left · 3 h 10 m free`;
 * another day: `5 tasks · 1 event · 6 h free`. Parts with nothing to say are left out.
 */
export function summaryLine(input: {
  isToday: boolean;
  openTasks: number;
  events: number;
  freeMin: number;
}): string {
  const { isToday, openTasks, events, freeMin } = input;
  const parts: string[] = [];
  if (openTasks) parts.push(`${openTasks} ${openTasks === 1 ? 'task' : 'tasks'}`);
  if (events) parts.push(`${events} ${events === 1 ? 'event' : 'events'}${isToday ? ' left' : ''}`);
  if (freeMin >= 15) parts.push(`${spanWords(freeMin)} free`);
  if (!parts.length) return isToday ? 'Nothing left on the clock' : 'Nothing planned';
  return parts.join(' · ');
}

/** Up to three load dots for a day in the week strip: one per ~3 planned tasks and events. */
export const loadDots = (items: number) => (items <= 0 ? 0 : Math.min(3, Math.ceil(items / 3)));

/** Monday-first week that holds the day. */
export function weekDays(day: string): string[] {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const back = (new Date(y, m - 1, d).getDay() + 6) % 7;
  return Array.from({ length: 7 }, (_, i) => dayOf(new Date(y, m - 1, d - back + i)));
}

export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return dayOf(new Date(y, m - 1, d + n));
}

/** The words quick add gets when a free gap's + is pressed: `at 3pm`, `at 3:30pm`. */
export function atWords(ms: number): string {
  const d = new Date(ms);
  const h = d.getHours();
  const m = d.getMinutes();
  const h12 = h % 12 || 12;
  return `at ${h12}${m ? `:${pad(m)}` : ''}${h < 12 ? 'am' : 'pm'}`;
}

/** The views of Today, in the order of their shortcuts 1–4. */
export const TODAY_VIEWS = ['day', 'list', 'board', 'calendar'] as const;
export type TodayViewKey = (typeof TODAY_VIEWS)[number];
export const VIEW_KEY = 'orvyn.today.mode';
/** A stored view, or Day (the new default) for anything else. */
export const readView = (v: string | null | undefined): TodayViewKey =>
  (TODAY_VIEWS as readonly string[]).includes(v ?? '') ? (v as TodayViewKey) : 'day';
