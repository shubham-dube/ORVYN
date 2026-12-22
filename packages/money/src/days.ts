/**
 * Every day, kept (spec 0034 §8): one picture of a day — where the money was at its end, what came in and went out,
 * and what payments don't explain — and why In hand changed between any two days, always to the last paisa:
 *
 *   change in In hand = came in − spent − cost of debt − lent + change in stable debt ± not explained
 *
 * Moves between my own accounts, card bills and cash from a card are zero here, because both sides are mine. Pure;
 * the caller says which day a moment falls on (the person's time zone). The phone runs a Dart copy held to
 * `fixtures/days.json`.
 */
import { costKindOf } from './cards';
import {
  type CashGroupIn,
  cashCharged,
  cashTarget,
  type StandingInput,
  type StandingTx,
  standing,
} from './standing';

export interface DayTx extends StandingTx {
  /** lent to someone or paid for them */
  iouId?: string | null;
  merchant?: string | null;
}

export interface DayFigures {
  day: string;
  inHandMinor: number;
  myMoneyMinor: number;
  onCardsMinor: number;
  stableDebtMinor: number;
  expectedMinor: number;
  loansMinor: number;
  accounts: {
    id: string;
    name: string;
    side: string;
    nowMinor: number | null;
    source: string | null;
    at: string | null;
  }[];
  pools: { id: string; name: string; usedMinor: number | null; freeMinor: number | null }[];
  stable: { key: string; name: string; amountMinor: number }[];
  cameInMinor: number;
  spentMinor: number;
  lentMinor: number;
  /** cash charges, interest, late fees (spec 0034 §5; filled from step 5) */
  costMinor: number;
  /** what the day's figures differ from its payments by, all accounts together (+ or −) */
  notExplainedMinor: number;
}

/**
 * What a day's payments were, by what they do to In hand. Cash from a card is neither spent nor come in: only its cost
 * counts, on the day of the charge. Interest, late fees, cash charges and their GST on a card are cost of debt.
 */
export function dayMoves(
  txs: DayTx[],
  day: string,
  dayOf: (iso: string) => string,
  opts: { cash?: CashGroupIn[]; cardIds?: string[] } = {},
) {
  let cameIn = 0;
  let spent = 0;
  let lent = 0;
  let cost = 0;
  const grouped = new Set<string>();
  // a cancelled group is a "no": it only stops the suggestion
  for (const g of (opts.cash ?? []).filter((x) => x.state !== 'cancelled')) {
    for (const id of [...g.chargeIds, ...g.arrivalIds]) grouped.add(id);
    if (dayOf(g.chargedAt) === day) cost += cashCharged(g, txs) - cashTarget(g, txs);
  }
  const cards = new Set(opts.cardIds ?? []);
  for (const t of txs) {
    // money that left for something not counted as spending (spec 0014) still left In hand, so it's spent here
    if (dayOf(t.occurredAt) !== day || !t.accountId || t.toAccountId) continue;
    if (t.id && grouped.has(t.id)) continue;
    if (t.direction === 'credit') cameIn += t.amountMinor;
    else if (t.iouId) lent += t.amountMinor;
    else if (cards.has(t.accountId) && costKindOf(t.merchant ?? '')) cost += t.amountMinor;
    else spent += t.amountMinor;
  }
  return { cameInMinor: cameIn, spentMinor: spent, lentMinor: lent, costMinor: cost };
}

/**
 * The day as it stood at its end (`input.asOf`, the last moment of `day` in the person's time zone): every figure and
 * how it was known, stable debt, and the day's moves.
 */
export function dayFigures(
  input: StandingInput & { txs: DayTx[] },
  day: string,
  dayOf: (iso: string) => string,
): DayFigures {
  const s = standing({ ...input, day });
  return {
    day,
    inHandMinor: s.inHandMinor,
    myMoneyMinor: s.myMoneyMinor,
    onCardsMinor: s.onCardsMinor,
    stableDebtMinor: s.stableDebtMinor,
    expectedMinor: s.expectedMinor,
    loansMinor: s.loansMinor,
    accounts: s.accounts.map((a) => ({
      id: a.id,
      name: a.name,
      side: a.side,
      nowMinor: a.nowMinor,
      source: a.known?.source ?? null,
      at: a.known?.at ?? null,
    })),
    pools: s.pools.map((p) => ({ id: p.id, name: p.name, usedMinor: p.usedMinor, freeMinor: p.freeMinor })),
    stable: s.stable,
    ...dayMoves(input.txs, day, dayOf, {
      cash: input.cash,
      cardIds: input.accounts.filter((a) => a.kind === 'card').map((a) => a.id),
    }),
    notExplainedMinor: s.notExplained
      .filter((n) => dayOf(n.at) === day)
      .reduce((sum, n) => sum + n.amountMinor, 0),
  };
}

export interface WhyChanged {
  fromMinor: number;
  toMinor: number;
  changeMinor: number;
  cameInMinor: number;
  spentMinor: number;
  costMinor: number;
  lentMinor: number;
  stableChangeMinor: number;
  /** the rest, so the sum is always exact */
  notExplainedMinor: number;
}

/** Why In hand changed from the end of `from` to the end of `to`; `between` are the days after `from` up to `to`. */
export function whyChanged(from: DayFigures, to: DayFigures, between: DayFigures[]): WhyChanged {
  const sum = (k: 'cameInMinor' | 'spentMinor' | 'costMinor' | 'lentMinor') =>
    between.reduce((s, d) => s + d[k], 0);
  const change = to.inHandMinor - from.inHandMinor;
  const cameIn = sum('cameInMinor');
  const spent = sum('spentMinor');
  const cost = sum('costMinor');
  const lent = sum('lentMinor');
  const stableChange = to.stableDebtMinor - from.stableDebtMinor;
  return {
    fromMinor: from.inHandMinor,
    toMinor: to.inHandMinor,
    changeMinor: change,
    cameInMinor: cameIn,
    spentMinor: spent,
    costMinor: cost,
    lentMinor: lent,
    stableChangeMinor: stableChange,
    notExplainedMinor: change - (cameIn - spent - cost - lent + stableChange),
  };
}

export interface Unusual {
  kind: 'not-explained' | 'big-payment' | 'twice';
  /** said plainly, with its reason */
  text: string;
  /** the payment it's about, if one */
  txId?: string;
}

const rupees = (m: number) => `₹${Math.round(Math.abs(m) / 100).toLocaleString('en-IN')}`;
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

/**
 * What was unusual about a day (spec 0034 §8), by rules, each with its reason: more than ₹500 not explained; a payment
 * three times the usual at that payee (at least 3 earlier ones); the same amount at the same payee twice in 10 minutes.
 */
export function unusual(
  figures: DayFigures,
  txs: (DayTx & { id: string })[],
  dayOf: (iso: string) => string,
): Unusual[] {
  const out: Unusual[] = [];
  if (Math.abs(figures.notExplainedMinor) > 50_000)
    out.push({
      kind: 'not-explained',
      text: `${rupees(figures.notExplainedMinor)} ${figures.notExplainedMinor > 0 ? 'more' : 'less'} than the payments explain`,
    });
  const key = (t: DayTx) => (t.merchant ?? '').trim().toLowerCase();
  const day = txs
    .filter((t) => dayOf(t.occurredAt) === figures.day && t.direction !== 'credit' && key(t))
    .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
  for (const t of day) {
    const before = txs
      .filter(
        (x) =>
          x.direction !== 'credit' &&
          key(x) === key(t) &&
          dayOf(x.occurredAt) < figures.day &&
          x.amountMinor > 0,
      )
      .map((x) => x.amountMinor);
    if (before.length >= 3 && t.amountMinor >= 3 * median(before))
      out.push({
        kind: 'big-payment',
        txId: t.id,
        text: `${rupees(t.amountMinor)} at ${t.merchant}, about ${Math.round(t.amountMinor / median(before))} times the usual ${rupees(median(before))}`,
      });
  }
  for (let i = 1; i < day.length; i++) {
    const a = day[i - 1]!;
    const b = day[i]!;
    if (
      key(a) === key(b) &&
      a.amountMinor === b.amountMinor &&
      Date.parse(b.occurredAt) - Date.parse(a.occurredAt) <= 10 * 60_000
    )
      out.push({
        kind: 'twice',
        txId: b.id,
        text: `${rupees(b.amountMinor)} at ${b.merchant} twice within 10 minutes`,
      });
  }
  return out;
}
