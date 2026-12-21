import type { Task } from '@orvyn/contracts';
import { addDays, dayOf } from './day-timeline';

/**
 * Where a task can go (spec 0033 §4), pure and unit-tested. The same rules in Dart: apps/mobile/lib/app/task_moves.dart.
 * Everything is in the browser's local time.
 */
export type Where = Pick<Task, 'dueDate' | 'dueAt' | 'scheduledStart'>;

const at = (day: string, minutes: number) => {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d, Math.floor(minutes / 60), minutes % 60);
};
const minutesOf = (iso: string) => {
  const d = new Date(iso);
  return d.getHours() * 60 + d.getMinutes();
};

/** On another day, at the same time of day if it has one. Today, a time already gone is dropped: any time today. */
export function onDay(t: Where, day: string, now: Date): Where {
  const moved = (iso: string | null) => {
    if (!iso) return null;
    const to = at(day, minutesOf(iso));
    return day === dayOf(now) && to <= now ? null : to.toISOString();
  };
  const dueAt = moved(t.dueAt);
  const scheduledStart = moved(t.scheduledStart);
  return { dueAt, scheduledStart, dueDate: dueAt || scheduledStart ? null : day };
}

export const atTime = (ms: number): Where => ({
  dueAt: new Date(ms).toISOString(),
  dueDate: null,
  scheduledStart: null,
});

/**
 * At a moment on the calendar. A task that was only due at a time is due at the new one; anything else is planned
 * there, and a due day that no longer fits goes along.
 */
export function placeAt(t: Where, ms: number): Partial<Where> {
  const start = new Date(ms).toISOString();
  if (t.dueAt && !t.scheduledStart) return { dueAt: start, dueDate: null };
  const day = dayOf(new Date(ms));
  if (t.dueAt)
    return dayOf(new Date(t.dueAt)) >= day
      ? { scheduledStart: start }
      : { scheduledStart: start, dueAt: null };
  return { scheduledStart: start, ...(t.dueDate ? { dueDate: day } : {}) };
}

export const SOMEDAY: Where = { dueDate: null, dueAt: null, scheduledStart: null };

/** The first free half hour this evening: 8 PM if it can be, then later, then earlier. Null when the evening is gone or full. */
export function tonightSlot(now: Date, busy: { start: number; end: number }[], minutes = 30): number | null {
  const day = dayOf(now);
  const later = [20, 20.5, 21, 21.5, 22, 22.5];
  const sooner = [19.5, 19, 18.5, 18];
  for (const h of [...later, ...sooner]) {
    const s = at(day, h * 60).getTime();
    if (s > now.getTime() && !busy.some((b) => b.start < s + minutes * 60_000 && b.end > s)) return s;
  }
  return null;
}

export interface Place {
  key: 'tonight' | 'tomorrow' | 'weekend' | 'week' | 'pick' | 'someday';
  label: string;
  day: string | null;
}

/** The six tiles. Saturday is the coming one, unless that is today or tomorrow; next week is its Monday. */
export function places(now: Date, repeats: boolean): Place[] {
  const today = dayOf(now);
  const wd = (now.getDay() + 6) % 7; // Monday 0
  const toSat = 5 - wd;
  const toMon = 7 - wd;
  return [
    { key: 'tonight', label: 'Tonight', day: today },
    { key: 'tomorrow', label: 'Tomorrow', day: addDays(today, 1) },
    {
      key: 'weekend',
      label: toSat > 1 ? 'Saturday' : 'Next Saturday',
      day: addDays(today, toSat > 1 ? toSat : toSat + 7),
    },
    { key: 'week', label: 'Next week', day: addDays(today, toMon > 1 ? toMon : toMon + 7) },
    { key: 'pick', label: 'Pick a day', day: null },
    // a repeating task needs a day to repeat from
    ...(repeats ? [] : [{ key: 'someday' as const, label: 'Someday', day: null }]),
  ];
}
