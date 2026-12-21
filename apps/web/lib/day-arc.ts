/** The day as a half circle (spec 0033 §2): geometry and what comes next. Pure; the same in day_arc.dart. */

export interface ArcItem {
  key: string;
  title: string;
  start: number;
  /** equal to start for a moment without a length */
  end: number;
  colour: string;
  /** finished: a done task */
  closed?: boolean;
}

/** The hours the arc covers: 7 AM to 11 PM, wider when something lies outside. */
export function arcHours(
  items: Pick<ArcItem, 'start' | 'end'>[],
  dayStart: number,
): { from: number; to: number } {
  let from = 7;
  let to = 23;
  for (const i of items) {
    from = Math.min(from, Math.floor((i.start - dayStart) / 3_600_000));
    to = Math.max(to, Math.ceil((i.end - dayStart) / 3_600_000));
  }
  return { from: Math.max(0, from), to: Math.min(24, to) };
}

export interface Arc {
  cx: number;
  cy: number;
  r: number;
}
const f1 = (v: number) => v.toFixed(1);

/** A point at `f` (0 left, 1 right) of the half circle. */
export function arcPoint(a: Arc, f: number, r = a.r): [number, number] {
  const t = Math.PI * (1 - f);
  return [a.cx + r * Math.cos(t), a.cy - r * Math.sin(t)];
}

/** An SVG path between two fractions, pulled in by the round cap so neighbours keep a gap. */
export function arcPath(a: Arc, from: number, to: number, cap = 0): string {
  const inset = cap ? (cap + 1) / (Math.PI * a.r) : 0;
  let x = from + inset;
  let y = to - inset;
  if (y - x < 0.0008) {
    const m = (from + to) / 2;
    x = m - 0.0004;
    y = m + 0.0004;
  }
  const [px, py] = arcPoint(a, x);
  const [qx, qy] = arcPoint(a, y);
  return `M${f1(px)} ${f1(py)} A${a.r} ${a.r} 0 0 1 ${f1(qx)} ${f1(qy)}`;
}

/** What is on now, else what is next. */
export function upNext<T extends ArcItem>(items: T[], now: number): T | null {
  const open = items.filter((i) => !i.closed).sort((a, b) => a.start - b.start);
  return open.find((i) => i.start <= now && i.end > now) ?? open.find((i) => i.start > now) ?? null;
}

/** "in 36 min", "in 2h 5m", "Now", "Earlier", "Done" */
export function bigWords(i: ArcItem, now: number): string {
  if (i.closed) return 'Done';
  if (i.start > now) {
    const m = Math.max(1, Math.round((i.start - now) / 60_000));
    if (m < 60) return `in ${m} min`;
    return m % 60 ? `in ${Math.floor(m / 60)}h ${m % 60}m` : `in ${m / 60}h`;
  }
  return i.end > now ? 'Now' : 'Earlier';
}
