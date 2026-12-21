import type { Task, TimeRange } from '@orvyn/contracts';

/**
 * Today's day maths (spec 0026, 0033), pure and unit-tested: which tasks belong to a picked day, how much of it is
 * free, and the views.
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

export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return dayOf(new Date(y, m - 1, d + n));
}

/** The views of Today, in the order of their shortcuts 1–4. */
export const TODAY_VIEWS = ['list', 'board', 'calendar', 'review'] as const;
export type TodayViewKey = (typeof TODAY_VIEWS)[number];
export const VIEW_KEY = 'orvyn.today.mode';
/** A stored view, or the List for anything else (also the Day view some browsers still remember). */
export const readView = (v: string | null | undefined): TodayViewKey =>
  (TODAY_VIEWS as readonly string[]).includes(v ?? '') ? (v as TodayViewKey) : 'list';
