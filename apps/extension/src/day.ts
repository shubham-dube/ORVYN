import type { TodayGlance } from './core';

/**
 * The extension's Today tab (spec 0026 §7): the glance turned into one short timeline for today. Pure, so it is
 * tested without Chrome.
 */
export type GlanceTask = TodayGlance['tasks'][number];
export type GlanceEvent = TodayGlance['events'][number];

export type Row =
  | { kind: 'task'; id: string; title: string; at: Date | null; priority: number; task: GlanceTask }
  | {
      kind: 'event';
      id: string;
      title: string;
      at: Date | null;
      end: Date | null;
      location: string;
      /** ended before now */
      past: boolean;
      /** under way now */
      live: boolean;
    };

export interface DayPlan {
  /** `4 tasks · 2 events left` */
  summary: string;
  overdue: GlanceTask[];
  /** all-day events first, then events and timed tasks by start */
  timeline: Row[];
  /** where the now line goes in `timeline` (before this index); null when there is nothing timed */
  nowAt: number | null;
  /** today's tasks without a time, by priority */
  anytime: GlanceTask[];
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export function summaryLine(tasks: number, events: number): string {
  if (!tasks && !events) return 'Nothing left today';
  return `${[tasks ? plural(tasks, 'task') : '', events ? plural(events, 'event') : ''].filter(Boolean).join(' · ')} left`;
}

export function dayPlan(g: TodayGlance, now: Date, hidden: readonly string[] = []): DayPlan {
  const t = now.getTime();
  const tasks = g.tasks.filter((x) => !hidden.includes(x.id));
  const overdue = tasks.filter((x) => x.overdue);
  const open = tasks.filter((x) => !x.overdue);
  const events: Row[] = g.events.map((e) => {
    const at = e.start ? new Date(e.start) : null;
    const end = e.end ? new Date(e.end) : null;
    const past = !!at && (end ? end.getTime() <= t : at.getTime() <= t);
    return {
      kind: 'event',
      id: e.id,
      title: e.title,
      at,
      end,
      location: e.location,
      past,
      live: !!at && !!end && at.getTime() <= t && end.getTime() > t,
    };
  });
  const timed: Row[] = open
    .filter((x) => x.dueAt)
    .map((x) => ({
      kind: 'task',
      id: x.id,
      title: x.title,
      at: new Date(x.dueAt!),
      priority: x.priority,
      task: x,
    }));
  const timeline = [...events, ...timed].sort(
    (a, b) => (a.at?.getTime() ?? -Infinity) - (b.at?.getTime() ?? -Infinity),
  );
  const firstTimed = timeline.findIndex((r) => r.at);
  let nowAt: number | null = null;
  if (firstTimed >= 0) {
    const next = timeline.findIndex((r) => r.at && (r.kind === 'event' ? !r.past : r.at.getTime() > t));
    nowAt = next === -1 ? timeline.length : Math.max(next, firstTimed);
  }
  const anytime = open.filter((x) => !x.dueAt).sort((a, b) => b.priority - a.priority);
  const eventsLeft = events.filter((e) => e.kind === 'event' && !e.past).length;
  return { summary: summaryLine(tasks.length, eventsLeft), overdue, timeline, nowAt, anytime };
}

export const clock = (d: Date) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** `30 min`, `1 h 15 min` */
export function span(from: Date, to: Date): string {
  const m = Math.round((to.getTime() - from.getTime()) / 60_000);
  if (m <= 0) return '';
  return m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`;
}
