import type { DashNeed, HomeDash, HomeView } from '@orvyn/contracts';

/** The dashboard's small words and sums that change by the minute (spec 0038). The same in Dart: features/home/words.dart. */

/** Minutes of the person's day now: the server's, plus what has gone by since. */
export const minuteNow = (
  v: Pick<HomeView, 'generatedAt'> & { dash: Pick<HomeDash, 'nowMin'> },
  now: number,
) => v.dash.nowMin + Math.max(0, Math.floor((now - Date.parse(v.generatedAt)) / 60_000));

export const hhmm = (min: number) => {
  const m = ((min % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

/** "20 m", "6h 20m", "2d 4h": time still to go */
export function left(min: number): string {
  const m = Math.max(0, Math.round(min));
  if (m < 60) return `${m} m`;
  if (m < 1440) return m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${Math.floor(m / 60)}h`;
  const h = Math.floor((m % 1440) / 60);
  return h ? `${Math.floor(m / 1440)}d ${h}h` : `${Math.floor(m / 1440)}d`;
}

/** "5 h 20 m": a length of time in a line of text */
export const span = (min: number) => {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h && m ? `${h} h ${m} m` : h ? `${h} h` : `${m} m`;
};

export const inr = (minor: number, plus = false) =>
  `${minor < 0 ? '−' : plus && minor > 0 ? '+' : ''}₹${Math.abs(Math.round(minor / 100)).toLocaleString('en-IN')}`;

/** "₹640", "₹4.1k", "₹18k", "₹1.2L", "₹3Cr" */
export function short(minor: number, plus = false): string {
  const n = Math.abs(minor) / 100;
  const one = (x: number) => x.toFixed(1).replace(/\.0$/, '');
  const t =
    n < 1000
      ? String(Math.round(n))
      : n < 99_950
        ? `${one(n / 1000)}k`
        : n < 9_995_000
          ? `${one(n / 100_000)}L`
          : `${one(n / 10_000_000)}Cr`;
  return `${minor < 0 ? '−' : plus && minor > 0 ? '+' : ''}₹${t}`;
}

/** What a narrow row says under its title: when it is due, if that is what matters. */
export function phoneMeta(n: DashNeed): string {
  if (!n.when || n.group === 'mail') return n.meta;
  if (/^\d\d:/.test(n.when)) return `By ${n.when}`;
  if (/^Was /.test(n.when)) return `Due ${n.when.toLowerCase()}`;
  if (/^\d+ days?$/.test(n.when)) return `In ${n.when}`;
  if (n.icon === 'bill' || n.group === 'docs' || n.group === 'money')
    return `Due ${/^(Today|Tomorrow)$/.test(n.when) ? n.when.toLowerCase() : n.when}`;
  return n.meta;
}

/** "Do first: approve Meera's mandate": a verb goes on in small letters, a name keeps its own. */
export const doFirst = (title: string) =>
  `Do first: ${/^(Approve|Pay|Send|Reply|Renew|Review) /.test(title) ? title[0]!.toLowerCase() + title.slice(1) : title}`;

/** A point on the month's chart: 0 at the start, then the end of each day. */
export function chart(
  m: Pick<NonNullable<HomeDash['money']>, 'curve' | 'usual' | 'days'>,
  w: number,
  h: number,
) {
  const top = Math.max(1, ...m.curve, ...m.usual) * 1.02;
  const pts = (xs: number[]) =>
    [0, ...xs].map((v, i) => [(i / m.days) * w, h - 2 - (v / top) * (h - 4)] as const);
  const d = (xs: number[]) =>
    pts(xs)
      .map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`)
      .join(' ');
  const spent = d(m.curve);
  const end = ((m.curve.length / m.days) * w).toFixed(1);
  return { spent, area: `${spent} L${end} ${h} L0 ${h} Z`, usual: m.usual.length ? d(m.usual) : '' };
}
