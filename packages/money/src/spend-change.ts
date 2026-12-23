/**
 * What changed in how I spend (spec 0034 §9): six months, in sentences with figures. The months before compared
 * with the recent ones, by category; charges that come every month are only noted. Rules only, no AI.
 */
import { monthOf, prevMonth, summarise, type Tx } from './insights';
import { merchantKey } from './review';

const formatMoney = (minor: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(
    Math.round(minor / 100),
  );

/** One thing that changed, as a line and the figures under it (the Money redesign). */
export interface SpendFinding {
  kind: 'category' | 'weekend' | 'steady' | 'months';
  /** "Eating out is up a third" */
  title: string;
  /** "₹8,400 a month in Jul–Sep, ₹11,240 now" */
  detail: string;
  /** up: spending more (a warning tone), down: less, flat: only noted */
  tone: 'up' | 'down' | 'flat';
  categoryId?: string | null;
}

export interface SpendChange {
  /** the six months, oldest first, with what was spent */
  months: { month: string; spentMinor: number }[];
  /** one finding each, in order: the months, the biggest moves, the steady charges */
  sentences: string[];
  /** the same, as the Spending page shows them: the biggest moves, the weekend, the steady charges */
  findings: SpendFinding[];
}

/** "up a third", "down a quarter", "twice as much", or a plain percent */
function howMuch(before: number, after: number): string {
  const r = after / before;
  if (r >= 1.9 && r <= 2.1) return 'twice as much';
  if (r >= 2.9 && r <= 3.1) return 'three times as much';
  const pct = Math.round(Math.abs(r - 1) * 100);
  const words: [number, string][] = [
    [25, 'a quarter'],
    [33, 'a third'],
    [50, 'a half'],
    [67, 'two thirds'],
    [75, 'three quarters'],
  ];
  const near = words.find(([n]) => Math.abs(n - pct) <= 2);
  return `${r > 1 ? 'up' : 'down'} ${near ? near[1] : `${pct}%`}`;
}

const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const name = (m: string) => MONTH[Number(m.slice(5, 7)) - 1]!;
const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : 0);
/** a move worth telling: a quarter or more, and ₹1,000 a month or more */
const MIN_PCT = 25;
const MIN_MINOR = 1000_00;

export function spendChange(input: {
  txs: Tx[];
  /** the last month of the six (usually the last full month) */
  month: string;
  timeZone: string;
  categories: { id: string; name: string; slug?: string | null }[];
  cardIds?: ReadonlySet<string>;
}): SpendChange {
  const { txs, timeZone: tz, cardIds } = input;
  const ms: string[] = [input.month];
  while (ms.length < 6) ms.unshift(prevMonth(ms[0]!));
  const sums = ms.map((m) => summarise(txs, m, tz, cardIds));
  const months = sums.map((s) => ({ month: s.month, spentMinor: s.spentMinor }));
  const sentences: string[] = [];
  const findings: SpendFinding[] = [];
  const any = months.filter((m) => m.spentMinor > 0);
  if (any.length < 2) return { months, sentences, findings };

  // the months
  const hi = [...any].sort((a, b) => b.spentMinor - a.spentMinor)[0]!;
  const lo = [...any].sort((a, b) => a.spentMinor - b.spentMinor)[0]!;
  sentences.push(
    `Over ${any.length} months you spent ${formatMoney(avg(any.map((m) => m.spentMinor)))} a month on average: ` +
      `the most in ${name(hi.month)} (${formatMoney(hi.spentMinor)}), the least in ${name(lo.month)} ` +
      `(${formatMoney(lo.spentMinor)}).`,
  );

  // the biggest moves by category: the three recent months against the three before
  const label = new Map(input.categories.map((c) => [c.id, c.name]));
  const perCat = (s: (typeof sums)[number], id: string | null) =>
    s.byCategory.find((c) => c.categoryId === id)?.spentMinor ?? 0;
  const ids = new Set(sums.flatMap((s) => s.byCategory.map((c) => c.categoryId)));
  const moves = [...ids]
    .map((id) => {
      const before = avg(sums.slice(0, 3).map((s) => perCat(s, id)));
      const after = avg(sums.slice(3).map((s) => perCat(s, id)));
      return { id, before, after, diff: after - before };
    })
    .filter(
      (m) =>
        Math.abs(m.diff) >= MIN_MINOR && (m.before === 0 || (Math.abs(m.diff) * 100) / m.before >= MIN_PCT),
    )
    .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff))
    .slice(0, 3);
  const span = `${name(ms[0]!)}–${name(ms[2]!)}`;
  for (const m of moves) {
    const what = m.id ? (label.get(m.id) ?? 'A category') : 'Uncategorised';
    findings.push({
      kind: 'category',
      categoryId: m.id,
      tone: m.diff > 0 ? 'up' : 'down',
      title: m.before === 0 ? `${what} is new` : `${what} is ${howMuch(m.before, m.after)}`,
      detail:
        m.before === 0
          ? `${formatMoney(m.after)} a month lately, nothing in ${span}`
          : `${formatMoney(m.before)} a month in ${span}, ${formatMoney(m.after)} now`,
    });
    if (m.before === 0)
      sentences.push(`${what} is new: ${formatMoney(m.after)} a month lately, nothing in ${span}.`);
    else
      sentences.push(
        `${what} went ${m.diff > 0 ? 'up' : 'down'} from ${formatMoney(m.before)} to ${formatMoney(m.after)} a month ` +
          `(${m.diff > 0 ? '+' : '−'}${Math.round((Math.abs(m.diff) * 100) / m.before)} %).`,
      );
  }
  if (!moves.length) sentences.push('No category moved by a quarter or more between the two halves.');

  // the weekend: Fridays and Saturdays, when they take far more than their two days in seven
  const rent = new Set(input.categories.filter((c) => c.slug === 'rent').map((c) => c.id));
  let all = 0;
  let weekend = 0;
  for (const t of txs) {
    if (
      t.direction !== 'debit' ||
      t.transfer ||
      t.counted === false ||
      (t.categoryId && rent.has(t.categoryId))
    )
      continue;
    if (!ms.includes(monthOf(t.occurredAt, tz))) continue;
    all += t.amountMinor;
    const wd = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: tz }).format(
      new Date(t.occurredAt),
    );
    if (wd === 'Fri' || wd === 'Sat') weekend += t.amountMinor;
  }
  const share = all ? Math.round((weekend * 100) / all) : 0;
  if (all >= MIN_MINOR * 3 && share >= 38)
    findings.push({
      kind: 'weekend',
      tone: 'flat',
      title: `Fridays and Saturdays are ${share}%`,
      detail: rent.size ? 'of everything except rent' : 'of everything you spend',
    });

  // charges that come every month: noted, nothing to do
  const seen = new Map<string, { merchant: string; months: Set<string>; last: number }>();
  for (const t of txs) {
    if (t.direction !== 'debit' || t.transfer || t.counted === false || !t.merchant) continue;
    const m = monthOf(t.occurredAt, tz);
    if (!ms.includes(m)) continue;
    const k = merchantKey(t.merchant);
    if (!k) continue;
    const e = seen.get(k) ?? { merchant: t.merchant, months: new Set<string>(), last: 0 };
    e.months.add(m);
    e.last = t.amountMinor;
    seen.set(k, e);
  }
  const steady = [...seen.values()].filter((e) => e.months.size >= 4).sort((a, b) => b.last - a.last);
  if (steady.length) {
    const shown = steady.slice(0, 4);
    findings.push({
      kind: 'steady',
      tone: 'flat',
      title: `${steady.length === 1 ? 'One charge comes' : `${steady.length} charges come`} every month`,
      detail:
        `${shown.map((e) => e.merchant).join(', ')}${steady.length > shown.length ? ` and ${steady.length - shown.length} more` : ''}: ` +
        formatMoney(steady.reduce((a, e) => a + e.last, 0)),
    });
    sentences.push(
      `Charges that come every month: ${shown.map((e) => `${e.merchant} ${formatMoney(e.last)}`).join(', ')}` +
        `${steady.length > shown.length ? ` and ${steady.length - shown.length} more` : ''}, ` +
        `${formatMoney(steady.reduce((a, e) => a + e.last, 0))} a month.`,
    );
  }
  if (!findings.length)
    findings.push({
      kind: 'months',
      tone: 'flat',
      title: `${formatMoney(avg(any.map((m) => m.spentMinor)))} a month on average`,
      detail: `The most in ${name(hi.month)}, ${formatMoney(hi.spentMinor)}; the least in ${name(lo.month)}, ${formatMoney(lo.spentMinor)}`,
    });
  return { months, sentences, findings };
}
