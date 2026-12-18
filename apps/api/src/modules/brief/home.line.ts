import { formatMoney } from '@orvyn/contracts';

/** The facts the living line is made from, all already in the person's zone. */
export interface LineFacts {
  evening: boolean;
  /** Needs-you items still showing (after snooze and dismiss) */
  needs: number;
  /** the meeting happening now: its title and when it ends (HH:MM) */
  current: { title: string; until: string } | null;
  /** the next timed event today: its title and start (HH:MM) */
  next: { title: string; at: string } | null;
  tasksLeft: number;
  freeMin: number;
  tomorrow: {
    first: { title: string; at: string } | null;
    tasksPlanned: number;
    billsMinor: number;
    bills: number;
  } | null;
}

const plural = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;

/** "5 h", "2 h 30 min", "45 min" */
export function freeWords(min: number): string {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m >= 15 ? `${h} h ${m - (m % 15)} min` : `${h} h`;
}

const short = (s: string, n = 40) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * Home's one line (spec 0029 §A), worked out at request time from current facts — no AI (D-0029-1):
 * `3 things need you · next: Design review at 11:00`, `Clear day — 5 h free`, and in the evening
 * `Tomorrow starts with Standup at 10:00`.
 */
export function livingLine(f: LineFacts): string {
  if (f.evening && f.tomorrow) {
    const t = f.tomorrow;
    const parts: string[] = [];
    if (t.first) parts.push(`Tomorrow starts with ${short(t.first.title)} at ${t.first.at}`);
    else if (t.tasksPlanned) parts.push(`Tomorrow: ${plural(t.tasksPlanned, 'task')} planned`);
    else parts.push('Nothing planned for tomorrow yet');
    if (t.first && t.tasksPlanned) parts.push(plural(t.tasksPlanned, 'task'));
    if (t.bills) parts.push(`${formatMoney(t.billsMinor)} due`);
    if (f.needs) parts.push(`${f.needs} still ${f.needs === 1 ? 'needs' : 'need'} you`);
    return parts.join(' · ');
  }
  const parts: string[] = [];
  if (f.current) parts.push(`In ${short(f.current.title)} till ${f.current.until}`);
  if (f.needs) parts.push(`${plural(f.needs, 'thing')} ${f.needs === 1 ? 'needs' : 'need'} you`);
  if (f.next) parts.push(`next: ${short(f.next.title)} at ${f.next.at}`);
  if (parts.length) {
    // "next: …" opens the line with a capital when it comes first
    const line = parts.join(' · ');
    return line[0]!.toUpperCase() + line.slice(1);
  }
  if (f.tasksLeft)
    return f.freeMin >= 30
      ? `${plural(f.tasksLeft, 'task')} left — ${freeWords(f.freeMin)} free`
      : `${plural(f.tasksLeft, 'task')} left today`;
  return f.freeMin >= 30 ? `Clear day — ${freeWords(f.freeMin)} free` : 'All clear for today';
}
